ALTER TABLE members ADD COLUMN legacy_id TEXT;
ALTER TABLE members ADD COLUMN profile_json TEXT;
ALTER TABLE members ADD COLUMN report_json TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS members_legacy ON members(business_id,legacy_id);
ALTER TABLE attendance ADD COLUMN acknowledged INTEGER NOT NULL DEFAULT 1;
ALTER TABLE attendance ADD COLUMN policy TEXT;
ALTER TABLE attendance ADD COLUMN generation INTEGER NOT NULL DEFAULT 0;
ALTER TABLE removed_marks ADD COLUMN generation INTEGER NOT NULL DEFAULT 0;
