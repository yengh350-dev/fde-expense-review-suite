CREATE TABLE local_accounts (
  username TEXT PRIMARY KEY,
  principal_id TEXT NOT NULL UNIQUE REFERENCES members(identity_id),
  salt TEXT, digest TEXT, invite_digest TEXT, invite_expires INTEGER
);
--> statement-breakpoint
CREATE TABLE local_sessions (
  token_digest TEXT PRIMARY KEY, principal_id TEXT NOT NULL REFERENCES members(identity_id),
  expires INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX session_expiry ON local_sessions(expires);
--> statement-breakpoint
CREATE INDEX session_principal ON local_sessions(principal_id);
--> statement-breakpoint
CREATE TABLE login_throttle (
  key TEXT PRIMARY KEY, window INTEGER NOT NULL, count INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX throttle_window ON login_throttle(window);
