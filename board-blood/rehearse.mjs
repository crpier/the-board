// Offline conversion of an unpacked snapshot. No network, credentials or remote writes.
import { createHash } from "node:crypto";
import { readFileSync, openSync, closeSync, createReadStream, realpathSync } from "node:fs";
import { join, relative, isAbsolute, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

import { exportD1 } from "./d1.mjs";
import { bridge } from "./web/bridge.mjs";

const convertField = bridge(
  new WebAssembly.Module(readFileSync(new URL("offline/convert.wasm", import.meta.url))),
);

function projection(operation) {
  return convertField("projection", operation);
}

function registerConversions(db) {
  db.function("board_valid", (kind, value) => Number(convertField(kind, value ?? "") === "ok"));
  db.function("board_csv", (tags) => {
    const result = convertField("tags", tags ?? "");

    if (result === "invalid") throw Error("Invalid tag array");

    return JSON.parse(result);
  });
  db.function("board_attempts", (status, attempts) => {
    const count = convertField("index", status, attempts);

    if (count === "invalid") throw Error("Invalid indexing attempts");

    return Number(count);
  });
  db.function("board_retire", (status, scheduled, deleted) => {
    const deadline = convertField("retire", status, String(Boolean(scheduled)), String(deleted));

    if (deadline === "skip") return null;

    if (deadline === "invalid") throw Error("Invalid deletion timestamp");

    return Number(deadline);
  });
}

// Do the initial sweep inside the conversion transaction. The live scheduler
// processes one page per minute; reserve that budget for subsequent changes.
function compareSnapshot(db) {
  const insert = db.prepare(projection("pair"));
  const groups = Map.groupBy(db.prepare(projection("samples")).iterate(), (row) => row.still);

  for (const samples of groups.values()) {
    for (const [index, left] of samples.entries()) {
      for (let start = index + 1; start < samples.length; start += 64) {
        const peers = samples.slice(start, start + 64);

        const { matches } = JSON.parse(
          convertField(
            "compare-page",
            left.fingerprint,
            left.kind,
            ...peers.flatMap((row) => [row.fingerprint, row.kind]),
          ),
        );

        for (const match of matches) insert.run(left.id, peers[match].id);
      }
    }
  }

  db.exec(projection("compared"));
}

export function convert(db, rows) {
  db.exec("BEGIN");

  try {
    db.exec(readFileSync(new URL("schema.sql", import.meta.url), "utf8"));
    registerConversions(db);
    db.exec(projection("setup"));
    const account = db.prepare(projection("account"));

    for (const row of rows("authAccounts"))
      account.run(row.userId ?? null, row.providerAccountId ?? null, row.provider ?? null);
    const user = db.prepare(projection("user"));

    for (const row of rows("users")) user.run(JSON.stringify(row));
    const archive = db.prepare(projection("archive"));

    for (const table of JSON.parse(projection("collections")))
      for (const row of rows(table)) archive.run(table, row._id, JSON.stringify(row));
    const { error } = db.prepare(projection("validate")).get();

    if (error) throw Error(error);
    db.exec(projection("apply"));
    compareSnapshot(db);

    if (db.prepare("PRAGMA foreign_key_check").get()) throw Error("Orphaned content");
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function referenced(db) {
  return db.prepare(projection("references")).iterate();
}

export function verifyMedia(db, keys) {
  let missing = 0;

  for (const { media_key } of referenced(db)) {
    if (!keys.has(media_key)) missing++;
  }

  if (missing) throw Error(`Missing ${missing} referenced R2 keys`);
}

// Delivery and original objects can have different encodings. Compare each
// object with its own inventory entry, never the post's pre-optimization hash.
export async function verifyBytes(db, entries, directory) {
  const root = realpathSync(directory);
  const inventory = new Map();

  for (const entry of entries) {
    if (
      convertField("inventory", JSON.stringify(entry ?? null)) !== "ok" ||
      inventory.has(entry.key)
    )
      throw Error("Invalid or duplicate inventory entry");
    inventory.set(entry.key, entry);
  }

  verifyMedia(db, inventory);

  const originals = db.prepare(projection("originals"));

  for (const row of originals.iterate()) {
    if (inventory.get(row.original_key).sha256 !== row.digest)
      throw Error("Verified original digest mismatch");
  }

  let count = 0;

  for (const { media_key: key } of referenced(db)) {
    const expected = inventory.get(key);

    if (isAbsolute(key) || key.split(sep).includes("..")) throw Error("Invalid inventory path");
    const path = realpathSync(join(root, key));
    const local = relative(root, path);

    if (!local || local === ".." || local.startsWith(`..${sep}`) || isAbsolute(local))
      throw Error("Invalid inventory path");
    const hash = createHash("sha256");
    let size = 0;

    for await (const chunk of createReadStream(path)) {
      size += chunk.length;
      hash.update(chunk);
    }

    const state = convertField(
      "stored-bytes",
      expected.sha256,
      String(expected.size),
      String(size),
      hash.digest("hex"),
    );

    if (state !== "verified") throw Error("Media inventory mismatch");
    count++;
  }

  return count;
}

// Only for a newly converted, closed snapshot. No network or hosted bindings.
export async function rehearseCutover(db, entries, media, destination) {
  const keys = entries.map((entry) => entry?.key);
  const { error } = db.prepare(projection("cutover")).get(JSON.stringify(keys));

  if (error) throw Error(error);
  const objects = await verifyBytes(db, entries, media);
  const rows = exportD1(db, destination);

  return { objects, rows };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , directory, output, manifest, media, sql] = process.argv;

  if (directory === "--cutover") {
    if (!output || !manifest || !media || !sql || process.argv.length !== 7)
      throw Error(
        "Usage: node rehearse.mjs --cutover SNAPSHOT.sqlite INVENTORY.json MEDIA_DIR NEW.sql",
      );
    const db = new DatabaseSync(output, { readOnly: true });

    try {
      const entries = JSON.parse(readFileSync(manifest, "utf8"));
      const counts = await rehearseCutover(db, entries, media, sql);
      console.log("Local rehearsal only:", JSON.stringify(counts));
    } finally {
      db.close();
    }
  } else {
    if (!directory || !output) throw Error("Usage: node rehearse.mjs SNAPSHOT NEW_SQLITE_FILE");
    closeSync(openSync(output, "wx", 0o600));
    const db = new DatabaseSync(output);

    try {
      convert(db, (table) =>
        readFileSync(join(directory, table, "documents.jsonl"), "utf8")
          .split(/\r?\n/)
          .filter(Boolean)
          .map((line) => JSON.parse(line)),
      );

      if (manifest) {
        const entries = JSON.parse(readFileSync(manifest, "utf8"));

        if (media) {
          const count = await verifyBytes(db, entries, media);
          console.log(`Verified ${count} distinct local objects against the supplied inventory.`);
        } else {
          verifyMedia(db, new Set(entries));
          console.log("Referenced keys present in supplied inventory.");
        }
      }

      if (!media)
        console.log("Core records converted locally. Media bytes have not been verified.");
    } finally {
      db.close();
    }
  }
}
