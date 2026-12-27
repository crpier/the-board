import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

import { compareRuntime, exportD1 } from "./d1.mjs";
import { convert, rehearseCutover } from "./rehearse.mjs";

await test("D1 transfer preserves runtime rows without private archive or sessions", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "board-test-"));
  const path = join(dir, "new.sql");
  const source = new DatabaseSync(":memory:");
  const target = new DatabaseSync(":memory:");
  t.after(() => {
    source.close();
    target.close();
    rmSync(dir, { recursive: true });
  });

  const fixture = {
    users: [{ _id: "a", displayName: "Example", isAdmin: true }],
    memes: [
      {
        _id: "post",
        authorId: "a",
        visibility: "private",
        tags: ["sun"],
        mediaType: "image",
        mediaKey: "example",
        title: "It's; -- ☀\n😀",
        status: "ready",
        _creationTime: 123.5,
      },
    ],
    reports: [{ _id: "report", reporterId: "a", memeId: "post", reason: "other", status: "open" }],
  };

  convert(source, (table) => fixture[table] ?? []);
  assert.throws(() => exportD1(source, path), /unmapped/);
  source.exec(
    `UPDATE users SET google_sub='subject'; INSERT INTO sessions VALUES('session','a',123); CREATE TABLE corpus_source(path TEXT);`,
  );
  exportD1(source, path);
  assert.throws(() => exportD1(source, path), /EEXIST/);
  target.exec(readFileSync(path, "utf8"));

  for (const table of ["users", "registry", "memes", "reports"]) {
    const query = `SELECT * FROM ${table}`;
    assert.deepEqual(target.prepare(query).all(), source.prepare(query).all());
  }

  assert.equal(target.prepare("SELECT * FROM sessions").get(), undefined);
  assert.equal(
    target
      .prepare("SELECT 1 FROM sqlite_schema WHERE name IN ('source_content','corpus_source')")
      .get(),
    undefined,
  );
  source.prepare("UPDATE memes SET title=?").run("x".repeat(51000));
  const oversized = join(dir, "oversized.sql");
  assert.throws(() => exportD1(source, oversized), /limit/);
  assert.equal(existsSync(oversized), false);
});

await test("cutover requires a mapped admin, reconciled source, complete bytes and exact replay", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "board-cutover-"));
  const path = join(dir, "ready.sql");
  const db = new DatabaseSync(":memory:");
  const target = new DatabaseSync(":memory:");
  t.after(() => {
    db.close();
    target.close();
    rmSync(dir, { recursive: true });
  });
  const key = "pwa-192.png";
  const bytes = readFileSync(new URL(`../public/${key}`, import.meta.url));

  const inventory = [
    { key, size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") },
  ];

  const fixture = {
    users: [{ _id: "a", displayName: "Example" }],
    authAccounts: [{ provider: "google", userId: "a", providerAccountId: "subject" }],
    memes: [
      {
        _id: "p",
        authorId: "a",
        mediaType: "image",
        mediaKey: key,
        visibility: "hidden",
        tags: ["sun"],
        status: "processing",
        _creationTime: 123,
      },
    ],
    retiredMediaKeys: [{ _id: "retired", mediaKey: "old.png" }],
  };

  convert(db, (table) => fixture[table] ?? []);

  const check = (entries = inventory) =>
    rehearseCutover(db, entries, join(import.meta.dirname, "../public"), path);

  await assert.rejects(check(), /administrator/);
  db.exec("UPDATE users SET admin=1");
  await assert.rejects(check(), /unfinished uploads/);
  db.exec("UPDATE memes SET status='ready'");
  await assert.rejects(check([...inventory, { ...inventory[0], key: "old.png" }]), /retirements/);
  db.exec(`UPDATE source_content SET document='{}' WHERE collection='retiredMediaKeys'`);
  await assert.rejects(check(), /retirements/);
  db.exec("UPDATE source_content SET collection='reports' WHERE collection='retiredMediaKeys'");
  await assert.rejects(check(), /count mismatch/);
  db.exec(
    `UPDATE source_content SET collection='retiredMediaKeys', document='{"mediaKey":"pwa-192.png"}' WHERE collection='reports'`,
  );
  await assert.rejects(check(), /retirements/);
  db.exec(
    `UPDATE source_content SET document='{"mediaKey":"old.png"}' WHERE collection='retiredMediaKeys'`,
  );
  await assert.rejects(check([]), /Missing 1/);
  await assert.rejects(check([{ ...inventory[0], sha256: "0".repeat(64) }]), /mismatch/);
  assert.equal(existsSync(path), false);
  // Inserting the post recreates its registry entry. Catch this extra row on replay.
  db.exec("DELETE FROM registry");
  await assert.rejects(check(), /Extra rows in registry/);
  assert.equal(existsSync(path), false);
  db.exec("UPDATE memes SET status='ready'");
  const result = await check();
  assert.equal(result.objects, 1);
  assert.equal(result.rows.memes, 1);
  target.exec(readFileSync(path, "utf8"));
  assert.deepEqual(compareRuntime(db, target), result.rows);
  target.exec("UPDATE memes SET visibility='public'");
  assert.throws(() => compareRuntime(db, target), /Transfer mismatch in memes/);
});

await test("offline conversion compares current fingerprints across page boundaries before launch", () => {
  const db = new DatabaseSync(":memory:");

  const memes = Array.from({ length: 67 }, (_, i) => ({
    _id: `p${String(i).padStart(2, "0")}`,
    authorId: "a",
    mediaType: "image",
    mediaKey: `images/${i}`,
    visibility: "public",
    status: i === 66 ? "deleted" : "ready",
    tags: [],
    _creationTime: i,
  }));

  const mediaFingerprints = memes.map(({ _id, mediaKey }, i) => ({
    _id,
    memeId: _id,
    mediaKey: i === 1 ? "old-key" : mediaKey,
    fingerprint: {
      algorithm: "phash-dct63-v1",
      durationMs: null,
      hashes: [i >= 2 && i < 65 ? null : "0000000000000000"],
    },
  }));

  const fixture = { users: [{ _id: "a" }], memes, mediaFingerprints };
  convert(db, (table) => fixture[table] ?? []);
  assert.deepEqual(
    db
      .prepare("SELECT first,second FROM similar")
      .all()
      .map((row) => Object.values(row)),
    [["p00", "p65"]],
  );
  assert.equal(
    db
      .prepare("SELECT count(*) n FROM comparisons JOIN memes ON post=id WHERE status='ready'")
      .get().n,
    0,
  );
  db.exec(`UPDATE memes SET fingerprint=NULL WHERE id='p65'`);
  assert.equal(db.prepare("SELECT count(*) n FROM similar").get().n, 0);
  db.close();
});
