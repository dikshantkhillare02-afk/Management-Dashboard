CREATE TABLE IF NOT EXISTS businesses (
 id TEXT PRIMARY KEY, mobile TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
 owner_hash TEXT NOT NULL, plan TEXT NOT NULL DEFAULT 'Monthly', expires_at TEXT NOT NULL,
 enabled INTEGER NOT NULL DEFAULT 1, portal_enabled INTEGER NOT NULL DEFAULT 1,
 drive_file_id TEXT, drive_refresh_token TEXT, drive_email TEXT,
 revision INTEGER NOT NULL DEFAULT 0, backed_up_revision INTEGER NOT NULL DEFAULT 0,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS members (
 id TEXT PRIMARY KEY, business_id TEXT NOT NULL REFERENCES businesses(id),
 name TEXT NOT NULL, mobile TEXT NOT NULL, code_hash TEXT,
 enabled INTEGER NOT NULL DEFAULT 0, fee_morning INTEGER NOT NULL DEFAULT 0,
 fee_lunch INTEGER NOT NULL DEFAULT 0, fee_night INTEGER NOT NULL DEFAULT 0,
 credit INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(business_id,mobile)
);
CREATE INDEX IF NOT EXISTS members_business ON members(business_id);
CREATE TABLE IF NOT EXISTS attendance (
 id TEXT PRIMARY KEY, business_id TEXT NOT NULL, member_id TEXT NOT NULL,
 day TEXT NOT NULL, session TEXT NOT NULL CHECK(session IN ('morning','lunch','night')),
 source TEXT NOT NULL CHECK(source IN ('owner','member')),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(member_id,day,session)
);
CREATE INDEX IF NOT EXISTS attendance_history ON attendance(member_id,day);
CREATE TABLE IF NOT EXISTS payments (
 id TEXT PRIMARY KEY, business_id TEXT NOT NULL, member_id TEXT NOT NULL,
 amount INTEGER NOT NULL, month TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS payments_month ON payments(member_id,month);
CREATE TABLE IF NOT EXISTS sessions (
 token_hash TEXT PRIMARY KEY, business_id TEXT NOT NULL, member_id TEXT,
 role TEXT NOT NULL CHECK(role IN ('owner','member')),
 expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
CREATE TABLE IF NOT EXISTS oauth_states (
 state_hash TEXT PRIMARY KEY, business_id TEXT NOT NULL, expires_at INTEGER NOT NULL
);
