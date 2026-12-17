ALTER TABLE claims ADD COLUMN review_rank INTEGER NOT NULL DEFAULT 0 CHECK(review_rank BETWEEN 0 AND 4);
--> statement-breakpoint
DROP TRIGGER claim_changed;
--> statement-breakpoint
CREATE TRIGGER claim_changed AFTER UPDATE ON claims
WHEN NEW.version <> OLD.version BEGIN
  INSERT INTO audit(at, actor, action, object_id, before_status, after_status)
  VALUES (NEW.updated_at, NEW.event_actor, NEW.event_action, NEW.id, OLD.status, NEW.status);
END;
--> statement-breakpoint
UPDATE claims
SET review_rank = CASE
  WHEN EXISTS (SELECT 1 FROM json_each(claims.checks_json) WHERE json_extract(value, '$.level') = 'block') THEN 4
  WHEN EXISTS (SELECT 1 FROM json_each(claims.checks_json) WHERE json_extract(value, '$.level') = 'warn'
    AND json_extract(value, '$.rule') = '票据去重') THEN 3
  WHEN EXISTS (SELECT 1 FROM json_each(claims.checks_json) WHERE json_extract(value, '$.level') = 'warn') THEN 2
  WHEN EXISTS (SELECT 1 FROM json_each(claims.checks_json) WHERE json_extract(value, '$.level') = 'info') THEN 1
  ELSE 0
END
WHERE status = 'pending' AND json_valid(checks_json);
--> statement-breakpoint
CREATE INDEX claims_duplicate_candidates ON claims(department, category_id, amount_cents, expense_date, id)
  WHERE status IN ('pending','approved') AND invoice_key <> '';
--> statement-breakpoint
CREATE INDEX claims_review_priority ON claims(department, status, review_rank DESC, updated_at DESC, id);
