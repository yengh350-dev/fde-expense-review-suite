CREATE TABLE members (
  email TEXT PRIMARY KEY, identity_id TEXT UNIQUE, name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('employee','reviewer','auditor','admin')),
  department TEXT NOT NULL, active INTEGER NOT NULL CHECK (active IN (0,1))
);
--> statement-breakpoint
CREATE TABLE categories (
  id TEXT PRIMARY KEY, group_name TEXT NOT NULL, name TEXT NOT NULL,
  limit_cents INTEGER, receipt_required INTEGER NOT NULL CHECK (receipt_required IN (0,1)),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)), version INTEGER NOT NULL DEFAULT 1,
  UNIQUE(group_name, name)
);
--> statement-breakpoint
CREATE TABLE claims (
  id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, owner_name TEXT NOT NULL,
  department TEXT NOT NULL, project TEXT NOT NULL, title TEXT NOT NULL,
  expense_date TEXT NOT NULL, category_id TEXT NOT NULL REFERENCES categories(id),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0), merchant TEXT NOT NULL,
  invoice TEXT NOT NULL, invoice_key TEXT NOT NULL, notes TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft','pending','returned','approved','rejected')),
  version INTEGER NOT NULL DEFAULT 1, policy_json TEXT, checks_json TEXT,
  decision_note TEXT NOT NULL DEFAULT '', event_action TEXT NOT NULL,
  event_actor TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX claims_owner ON claims(owner_id, updated_at DESC, id);
--> statement-breakpoint
CREATE INDEX claims_queue ON claims(department, status, updated_at DESC, id);
--> statement-breakpoint
CREATE INDEX claims_invoice ON claims(invoice_key, id) WHERE invoice_key <> '';
--> statement-breakpoint
CREATE TABLE attachments (
  id TEXT PRIMARY KEY, claim_id TEXT NOT NULL REFERENCES claims(id),
  name TEXT NOT NULL, mime TEXT NOT NULL, bytes INTEGER NOT NULL,
  digest TEXT NOT NULL, uploaded_at TEXT NOT NULL, UNIQUE(claim_id, digest)
);
--> statement-breakpoint
CREATE INDEX attachments_digest ON attachments(digest, claim_id);
--> statement-breakpoint
CREATE TABLE audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, actor TEXT NOT NULL,
  action TEXT NOT NULL, object_id TEXT NOT NULL, before_status TEXT, after_status TEXT
);
--> statement-breakpoint
CREATE TABLE review_history (
  claim_id TEXT NOT NULL REFERENCES claims(id), version INTEGER NOT NULL,
  at TEXT NOT NULL, reviewer TEXT NOT NULL, decision TEXT NOT NULL, note TEXT NOT NULL,
  policy_json TEXT NOT NULL, checks_json TEXT NOT NULL, PRIMARY KEY(claim_id, version)
);
--> statement-breakpoint
CREATE TRIGGER claim_created AFTER INSERT ON claims BEGIN
  INSERT INTO audit(at, actor, action, object_id, after_status)
  VALUES (NEW.updated_at, NEW.event_actor, NEW.event_action, NEW.id, NEW.status);
END;
--> statement-breakpoint
CREATE TRIGGER claim_changed AFTER UPDATE ON claims BEGIN
  INSERT INTO audit(at, actor, action, object_id, before_status, after_status)
  VALUES (NEW.updated_at, NEW.event_actor, NEW.event_action, NEW.id, OLD.status, NEW.status);
END;
--> statement-breakpoint
CREATE TRIGGER decision_recorded AFTER UPDATE ON claims
WHEN NEW.event_action IN ('approved','returned','rejected') BEGIN
  INSERT INTO review_history(claim_id, version, at, reviewer, decision, note, policy_json, checks_json)
  VALUES (NEW.id, NEW.version, NEW.updated_at, NEW.event_actor, NEW.status, NEW.decision_note, NEW.policy_json, NEW.checks_json);
END;
