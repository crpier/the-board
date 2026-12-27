CREATE TABLE users (
  id TEXT PRIMARY KEY NOT NULL CHECK(id <> ''),
  google_sub TEXT UNIQUE,
  name TEXT NOT NULL,
  joined INTEGER NOT NULL DEFAULT (unixepoch()*1000),
  avatar TEXT NOT NULL DEFAULT '',
  admin INTEGER NOT NULL DEFAULT 0 CHECK(admin IN (0,1))
);
CREATE TABLE sessions (
  digest TEXT PRIMARY KEY NOT NULL,
  viewer TEXT NOT NULL REFERENCES users(id),
  expires INTEGER NOT NULL
);
CREATE TABLE memes (
  id TEXT PRIMARY KEY NOT NULL,
  author TEXT NOT NULL REFERENCES users(id),
  title TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '',
  tag_values TEXT CHECK(json_valid(tag_values)),
  created REAL NOT NULL,
  visibility TEXT NOT NULL CHECK(visibility IN ('public','hidden')),
  status TEXT NOT NULL CHECK(status IN ('draft','processing','ready','failed','deleted')),
  kind TEXT NOT NULL CHECK(kind IN ('image','gif','video')),
  media_key TEXT NOT NULL,
  digest TEXT,
  submission TEXT,
  submission_digest TEXT,
  revision INTEGER NOT NULL DEFAULT 0,
  safety TEXT,
  provider TEXT,
  model TEXT,
  mime TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  retry_at INTEGER NOT NULL DEFAULT 0,
  lease TEXT,
  original_key TEXT,
  fingerprint TEXT,
  deleted REAL,
  deletion_kind TEXT CHECK(deletion_kind IN ('owner','moderator')),
  description TEXT NOT NULL DEFAULT '',
  transcript TEXT NOT NULL DEFAULT '',
  ocr TEXT NOT NULL DEFAULT '',
  ai_tags TEXT NOT NULL DEFAULT '',
  ai_values TEXT CHECK(json_valid(ai_values)),
  corrected_at REAL,
  indexed INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX latest ON memes(status,created DESC,id DESC);
CREATE INDEX latest_by_format ON memes(status,kind,created DESC,id DESC);
CREATE INDEX by_author ON memes(author,status,created DESC,id DESC);
CREATE INDEX media_claim ON memes(media_key,status);
CREATE INDEX original_claim ON memes(original_key,status);
CREATE INDEX exact_members ON memes(digest,status,created,id);
CREATE INDEX indexing_queue ON memes(status,indexed,retry_at);
CREATE UNIQUE INDEX one_submission ON memes(author,submission);
CREATE TABLE registry(name TEXT PRIMARY KEY NOT NULL,origin TEXT NOT NULL);
CREATE TRIGGER register_correction AFTER UPDATE OF ai_values ON memes
WHEN NEW.corrected_at IS NOT NULL AND NEW.status='ready' BEGIN
  INSERT INTO registry SELECT value,'user' FROM json_each(NEW.ai_values) WHERE true
    ON CONFLICT(name) DO UPDATE SET origin='user';
END;
CREATE TABLE comparisons(
  post TEXT PRIMARY KEY REFERENCES memes(id),
  cursor TEXT NOT NULL DEFAULT ''
);
CREATE TABLE similar(
  first TEXT REFERENCES memes(id),
  second TEXT REFERENCES memes(id),
  PRIMARY KEY(first,second)
);
CREATE INDEX similar_reverse ON similar(second,first);
CREATE TRIGGER compare_changed AFTER UPDATE OF fingerprint ON memes BEGIN
  DELETE FROM similar WHERE first=NEW.id OR second=NEW.id;
  DELETE FROM comparisons WHERE post=NEW.id;
  INSERT INTO comparisons(post) SELECT NEW.id WHERE NEW.fingerprint IS NOT NULL;
END;
CREATE TRIGGER register_new AFTER INSERT ON memes WHEN NEW.status='ready' BEGIN
  INSERT OR IGNORE INTO registry SELECT value,'user' FROM json_each(NEW.tag_values);
END;
CREATE TRIGGER register_edit AFTER UPDATE OF tag_values,status ON memes WHEN NEW.status='ready' BEGIN
  INSERT OR IGNORE INTO registry SELECT value,'user' FROM json_each(NEW.tag_values);
END;
CREATE TABLE retired (
  media_key TEXT PRIMARY KEY NOT NULL,
  after_ms INTEGER NOT NULL
);
CREATE TABLE reclaim_retry (
  media_key TEXT PRIMARY KEY REFERENCES retired(media_key) ON DELETE CASCADE,
  due INTEGER NOT NULL
);
CREATE TABLE media_scan (
  id INTEGER PRIMARY KEY CHECK(id=1),
  cursor TEXT NOT NULL,
  due INTEGER NOT NULL
);
INSERT INTO media_scan VALUES(1,'',0);
CREATE TABLE crop_uploads (
  token TEXT PRIMARY KEY NOT NULL,
  post TEXT NOT NULL REFERENCES memes(id),
  author TEXT NOT NULL REFERENCES users(id),
  revision INTEGER NOT NULL,
  media_key TEXT NOT NULL UNIQUE,
  digest TEXT NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX crop_expiry ON crop_uploads(expires);
CREATE TABLE creator_uploads (
  author TEXT NOT NULL REFERENCES users(id),
  operation TEXT NOT NULL CHECK(operation IN ('publish','template')),
  submission TEXT NOT NULL,
  -- Keep the owner's frozen metadata when damaged bytes need replacement.
  media_key TEXT UNIQUE,
  digest TEXT NOT NULL,
  mime TEXT NOT NULL,
  title TEXT NOT NULL,
  tags TEXT NOT NULL,
  visibility TEXT NOT NULL,
  name TEXT NOT NULL,
  expires INTEGER NOT NULL,
  PRIMARY KEY(author,operation,submission)
);
CREATE INDEX creator_expiry ON creator_uploads(expires);
CREATE TRIGGER replaced_file AFTER UPDATE OF media_key ON memes
WHEN OLD.media_key<>NEW.media_key BEGIN
  INSERT OR IGNORE INTO retired VALUES(OLD.media_key,unixepoch()*1000+3600000);
  INSERT OR IGNORE INTO retired SELECT OLD.original_key,unixepoch()*1000+3600000
    WHERE OLD.original_key IS NOT NULL AND NEW.original_key IS NULL;
END;
CREATE TRIGGER deleted_file AFTER UPDATE OF status ON memes
WHEN NEW.status='deleted' BEGIN
  INSERT OR IGNORE INTO retired VALUES(NEW.media_key,NEW.deleted+86400000);
  INSERT OR IGNORE INTO retired SELECT NEW.original_key,NEW.deleted+86400000 WHERE NEW.original_key IS NOT NULL;
END;
CREATE TABLE limits (
  viewer TEXT NOT NULL REFERENCES users(id),
  operation TEXT NOT NULL,
  starts INTEGER NOT NULL,
  used INTEGER NOT NULL,
  PRIMARY KEY(viewer,operation)
);
CREATE TABLE templates (
  id TEXT PRIMARY KEY NOT NULL,
  author TEXT NOT NULL REFERENCES users(id),
  submission TEXT,
  digest TEXT,
  name TEXT NOT NULL,
  media_key TEXT NOT NULL,
  created REAL NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('ready','deleted')),
  deleted REAL,
  deleted_by TEXT REFERENCES users(id)
);
CREATE INDEX template_claim ON templates(media_key,status);
CREATE UNIQUE INDEX template_submission ON templates(author,submission);
CREATE TRIGGER deleted_template AFTER UPDATE OF status ON templates
WHEN NEW.status='deleted' BEGIN
  INSERT OR IGNORE INTO retired VALUES(NEW.media_key,NEW.deleted+86400000);
END;
CREATE TABLE reports (
  id TEXT PRIMARY KEY NOT NULL,
  reporter TEXT NOT NULL REFERENCES users(id),
  meme TEXT REFERENCES memes(id),
  template TEXT REFERENCES templates(id),
  reason TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK(status IN ('open','dismissed','resolved')),
  created REAL NOT NULL DEFAULT 0,
  resolved_by TEXT REFERENCES users(id),
  resolved_at REAL,
  resolution TEXT CHECK(resolution IN ('hide','remove','discard','dismiss')),
  CHECK((meme IS NULL) <> (template IS NULL))
);
CREATE UNIQUE INDEX one_open ON reports(reporter,meme) WHERE status='open';
CREATE UNIQUE INDEX one_template_report ON reports(reporter,template) WHERE status='open';
CREATE INDEX report_queue ON reports(status,created,id);
-- Apply only the selected report's decision, atomically with its attribution.
-- Direct changes to a target (including owner hides) never decide reports.
CREATE TRIGGER apply_report_decision AFTER UPDATE OF resolution ON reports
WHEN OLD.status='open' AND NEW.status='resolved' BEGIN
  UPDATE memes SET visibility='hidden'
    WHERE NEW.resolution='hide' AND id=NEW.meme;
  UPDATE memes SET status='deleted',deleted=NEW.resolved_at,deletion_kind='moderator'
    WHERE NEW.resolution='remove' AND id=NEW.meme;
  UPDATE templates SET status='deleted',deleted=NEW.resolved_at,deleted_by=NEW.resolved_by
    WHERE NEW.resolution='discard' AND id=NEW.template;
END;
