ALTER TABLE businesses ADD COLUMN backup_lock_until INTEGER NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS removed_marks (
 member_id TEXT NOT NULL, day TEXT NOT NULL, session TEXT NOT NULL,
 removed_at INTEGER NOT NULL, PRIMARY KEY(member_id,day,session)
);
CREATE TABLE IF NOT EXISTS login_attempts (
 bucket TEXT PRIMARY KEY, count INTEGER NOT NULL, window_until INTEGER NOT NULL
);
