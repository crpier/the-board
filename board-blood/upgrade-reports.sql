-- One-time upgrade for databases with resolve_moderated and resolve_template.
-- Unknown historical dates sort before new reports; never infer past decisions.
ALTER TABLE reports ADD COLUMN created REAL NOT NULL DEFAULT 0;
ALTER TABLE reports ADD COLUMN resolved_by TEXT REFERENCES users(id);
ALTER TABLE reports ADD COLUMN resolved_at REAL;
ALTER TABLE reports ADD COLUMN resolution TEXT CHECK(resolution IN ('hide','remove','discard','dismiss'));
DROP TRIGGER resolve_moderated;
DROP TRIGGER resolve_template;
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
