import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { importCorpus } from "./corpus.mjs";

await test("offline corpus verifies staged bytes, preserves provenance and never replays over edits", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "board-corpus-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const library = join(root, "library");
  mkdirSync(library);
  const bytes = readFileSync(new URL("../public/pwa-192.png", import.meta.url));
  const hash = createHash("sha256").update(bytes).digest("hex");
  const path = join(library, `${hash}.jpg`);
  const snapshot = join(root, "snapshot.sqlite");
  const index = join(root, "index.sqlite");
  const out = join(root, "result");
  const db = new DatabaseSync(snapshot);
  db.exec(readFileSync(new URL("schema.sql", import.meta.url), "utf8"));
  db.exec(
    `INSERT INTO users(id,name,joined,admin) VALUES('later','Later',30,1),('first','First',20,1),('other','Other',10,0)`,
  );
  db.close();
  const source = new DatabaseSync(index);
  source.exec(`CREATE TABLE memes(id,hash,original_path,media_type,width,height,duration_seconds,
    ocr_text,description,tags,transcript,transcript_source,provider,model_version,
    needs_review,review_reason,seconds,processed_at,tags_version,tagged_at,ingest_run_id)`);
  source
    .prepare(`INSERT INTO memes VALUES(1,?,'sample.png','image',192,192,NULL,
    'letters','sample','["offensive","one, two"]',NULL,NULL,'fixture','test',
    1,'check',1.5,'2025-01-01',2,NULL,7)`)
    .run(hash);
  source.close();
  writeFileSync(path, Buffer.concat([bytes, Buffer.from("changed")]));
  await assert.rejects(importCorpus(snapshot, index, library, out), /Invalid corpus media/);
  assert.equal(existsSync(out), false);
  writeFileSync(path, bytes);
  assert.equal(await importCorpus(snapshot, index, library, out), 1);
  await assert.rejects(importCorpus(snapshot, index, library, out), { code: "EEXIST" });
  const copy = join(out, "board.sqlite");
  const board = new DatabaseSync(copy);
  const post = board.prepare("SELECT * FROM memes").get();
  assert.deepEqual(readFileSync(join(out, "media", post.media_key)), bytes);
  assert.equal(post.author, "first");
  assert.equal(post.visibility, "public");
  assert.equal(post.status, "ready");
  assert.equal(post.indexed, 1);
  assert.equal(post.safety, "offensive");
  assert.equal(post.mime, "image/png");
  assert.equal(post.ai_tags, '"one, two"');
  assert.deepEqual(JSON.parse(post.ai_values), ["one, two"]);
  const record = board.prepare("SELECT document FROM corpus_source").get();
  assert.equal(JSON.parse(record.document).ingest_run_id, 7);
  board.exec("UPDATE memes SET description='edited',visibility='hidden'");
  board.close();
  const replay = join(root, "replay");
  assert.equal(await importCorpus(copy, index, library, replay), 0);
  const result = new DatabaseSync(join(replay, "board.sqlite"), { readOnly: true });
  assert.equal(
    result
      .prepare("SELECT count(*) AS n FROM memes WHERE description='edited' AND visibility='hidden'")
      .get().n,
    1,
  );
  result.close();
  const original = new DatabaseSync(snapshot, { readOnly: true });
  assert.equal(original.prepare("SELECT count(*) AS n FROM memes").get().n, 0);
  original.close();
});
