import { createHash } from "node:crypto";
import { createReadStream, readFileSync } from "node:fs";
import { copyFile, mkdir, readdir, rename, rm } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

import { fileTypeFromFile } from "file-type";

import { bridge } from "./web/bridge.mjs";

const convert = bridge(
  new WebAssembly.Module(readFileSync(new URL("offline/convert.wasm", import.meta.url))),
);

const sql = (operation) => convert("corpus", operation);

async function stage(library, source, db, output) {
  const owner = db.prepare(sql("owner")).get()?.id;

  if (!owner) throw Error("No administrator in the destination snapshot");
  const paths = new Map();

  for (const entry of await readdir(library, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const hash = basename(entry.name, extname(entry.name)).toLowerCase();

    if (!entry.isFile() || convert("digest", hash) !== "ok" || paths.has(hash))
      throw Error("Invalid or duplicate corpus filename");
    paths.set(hash, join(library, entry.name));
  }

  db.exec(sql("setup"));
  const existing = db.prepare(sql("existing"));
  const post = db.prepare(sql("post"));
  const archive = db.prepare(sql("archive"));
  const temp = join(output, "pending");
  let added = 0;
  const now = Date.now();

  for (const row of source.prepare(sql("rows")).iterate()) {
    const { hash } = row;
    const path = paths.get(hash);

    if (!path) throw Error("Missing file or duplicate corpus row");
    paths.delete(hash);
    // Hash and identify the staged copy so later library changes cannot
    // change the bytes behind an already verified database record.
    await copyFile(path, temp);
    const digest = createHash("sha256");
    let size = 0;

    for await (const chunk of createReadStream(temp)) {
      digest.update(chunk);
      size += chunk.length;
    }

    const detected = await fileTypeFromFile(temp);

    const plan = convert(
      "corpus-file",
      hash,
      digest.digest("hex"),
      detected?.mime ?? "",
      String(size),
      row.media_type,
      row.tags,
    );

    if (plan === "invalid") throw Error("Invalid corpus media or tags");

    if (existing.get(hash)) {
      await rm(temp);
      continue;
    }

    const file = JSON.parse(plan);
    const document = JSON.stringify(row);

    if (!post.run({ ...file, hash, owner, now, document }).changes)
      throw Error("Invalid corpus metadata or existing media conflict");
    archive.run({ hash, document });
    const destination = join(output, "media", file.key);
    await mkdir(dirname(destination), { recursive: true });
    await rename(temp, destination);
    added++;
  }

  if (paths.size) throw Error("Unmatched corpus files");

  if (added) db.exec(sql("vocabulary"));

  return added;
}

// Work on a private copy. The output contains only newly added objects;
// previously referenced media stays with the input snapshot.
export async function importCorpus(snapshot, index, library, output) {
  await mkdir(output, { mode: 0o700 });

  try {
    const target = join(output, "board.sqlite");
    const original = new DatabaseSync(snapshot, { readOnly: true });

    try {
      await backup(original, target);
    } finally {
      original.close();
    }

    const source = new DatabaseSync(index, { readOnly: true });

    try {
      const db = new DatabaseSync(target);

      try {
        db.exec("BEGIN");
        const added = await stage(library, source, db, output);
        db.exec("COMMIT");

        return added;
      } finally {
        db.close();
      }
    } finally {
      source.close();
    }
  } catch (error) {
    await rm(output, { recursive: true, force: true });
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 6)
    throw Error("Usage: node corpus.mjs SNAPSHOT.sqlite INDEX.sqlite LIBRARY NEW_DIRECTORY");
  const count = await importCorpus(...process.argv.slice(2));
  console.log(`Staged ${count} new posts locally.`);
}
