CREATE TABLE attendance_new (
 id TEXT PRIMARY KEY, business_id TEXT NOT NULL, member_id TEXT NOT NULL,
 day TEXT NOT NULL, session TEXT NOT NULL,
 source TEXT NOT NULL CHECK(source IN ('owner','member')),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 amount INTEGER NOT NULL DEFAULT 0,
 acknowledged INTEGER NOT NULL DEFAULT 1,
 policy TEXT, generation INTEGER NOT NULL DEFAULT 0,
 UNIQUE(member_id,day,session)
);
INSERT INTO attendance_new(id,business_id,member_id,day,session,source,created_at,amount,acknowledged,policy,generation)
 SELECT id,business_id,member_id,day,session,source,created_at,amount,acknowledged,policy,generation FROM attendance;
DROP TABLE attendance;
ALTER TABLE attendance_new RENAME TO attendance;
CREATE INDEX attendance_history ON attendance(member_id,day);
