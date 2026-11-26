"""Read-only training prototype. No ERP writes, approval, payment, or live model.

Identity and source adapters are local test doubles, not production authentication.
All money is represented by integer cents. Rules, tool access, narration and audit
are separate so a generated explanation cannot change a deterministic decision.
"""
import argparse
import hashlib
import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

BUILD = "expense-precheck-1.0.1"
REQ = {
    "MISSING_DATA": "REQ-01", "ALLOCATION_CONFLICT": "REQ-02",
    "POLICY_CONFLICT": "REQ-03", "DENIED": "REQ-04",
    "STALE_SOURCE": "REQ-05", "TIMEOUT": "REQ-05",
    "UNAVAILABLE": "REQ-05", "DUPLICATE_CONFLICT": "REQ-06",
    "EVENT_CONFLICT": "REQ-07", "UNSUPPORTED_ACTION": "REQ-04",
    "READY_FOR_HUMAN_REVIEW": "REQ-01",
}


def canonical(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def digest(value):
    return hashlib.sha256(canonical(value).encode()).hexdigest()


def instant(value):
    dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if dt.tzinfo is None:
        raise ValueError("Timezone required")
    return dt.astimezone(timezone.utc)


class SnapshotTool:
    """Fixture adapter; never silently presents a fixture as a real API."""

    def __init__(self, bundle):
        self.bundle = bundle

    def read(self):
        mode = self.bundle.get("tool_mode", "fixture")
        if mode == "timeout":
            raise TimeoutError("Read timeout")
        if mode == "unavailable":
            raise ConnectionError("Read unavailable")
        if mode != "fixture":
            raise ValueError("Only an explicitly labelled fixture adapter is supported")
        return self.bundle["snapshot"]


def result(code, sources=None, details=None, owner="唐映秋"):
    return {"code": code, "requirement": REQ[code], "build": BUILD,
            "execution_mode": "synthetic_fixture_no_model", "human_required": True,
            "owner": owner, "source_refs": sources or [], "details": details or {},
            "business_write_performed": False, "approved": False}


def check_rules(bundle, identity, now):
    """Fail closed. Authorization runs before reading protected source content."""
    if bundle.get("action", "precheck") != "precheck":
        return result("UNSUPPORTED_ACTION", owner="傅景")
    if (identity.get("role") not in {"employee", "reviewer", "auditor"}
            or "expense:read" not in identity.get("scopes", [])
            or bundle.get("project") not in identity.get("projects", [])):
        return result("DENIED", owner="傅景")
    try:
        source = SnapshotTool(bundle).read()
    except TimeoutError:
        return result("TIMEOUT", owner="秦芮")
    except ConnectionError:
        return result("UNAVAILABLE", owner="秦芮")
    except (KeyError, ValueError):
        return result("MISSING_DATA", details={"missing": ["snapshot_or_tool_mode"]})
    if identity["role"] == "employee" and source.get("employee") != identity.get("subject"):
        return result("DENIED", owner="傅景")
    if source.get("project_code") and source["project_code"] not in identity["projects"]:
        return result("DENIED", owner="傅景")
    required = ("bill_id", "employee", "project_code", "source_id", "version",
                "synced_at", "amount_cents", "allocations", "documents", "events", "policies")
    missing = [key for key in required if key not in source or source[key] in (None, "")]
    if missing:
        return result("MISSING_DATA", details={"missing": missing})
    refs = [{"source_id": source["source_id"], "version": source["version"],
             "field": field} for field in ("project_code", "documents", "events", "policies")]
    try:
        age = (instant(now) - instant(source["synced_at"])).total_seconds()
        # 12h is a configurable engineering assumption, pending an agreed refresh schedule.
        max_age = bundle.get("max_age_seconds", 43200)
        if type(max_age) is not int or max_age <= 0 or age < 0 or age > max_age:
            return result("STALE_SOURCE", refs, {"last_synced": source["synced_at"]}, "秦芮")
        if type(source["amount_cents"]) is not int or source["amount_cents"] <= 0:
            return result("MISSING_DATA", refs, {"missing": ["valid_amount_cents"]})
        if not isinstance(source["documents"], list):
            return result("MISSING_DATA", refs, {"missing": ["documents_list"]})
        missing_docs = sorted({"invoice", "travel_application"} - set(source["documents"]))
        if missing_docs:
            return result("MISSING_DATA", refs, {"missing": missing_docs})
        allocations = source["allocations"]
        if (not isinstance(allocations, list) or not allocations
                or any(not a.get("project") or type(a.get("cents")) is not int
                       or a["cents"] < 0 for a in allocations)
                or sum(a["cents"] for a in allocations) != source["amount_cents"]
                or len({a["project"] for a in allocations}) != len(allocations)
                or {a["project"] for a in allocations} != {source["project_code"]}):
            # Multi-project allocation is explicitly outside automatic advice.
            return result("ALLOCATION_CONFLICT", refs, owner="唐映秋")
        policies = source["policies"]
        if (not isinstance(policies, list) or len(policies) != 1
                or not all(policies[0].get(k) for k in ("id", "version", "effective", "source_id"))
                or instant(policies[0]["effective"]) > instant(now)):
            return result("POLICY_CONFLICT", refs, owner="傅景")
        events = source["events"]
        if not isinstance(events, list) or not events:
            return result("MISSING_DATA", refs, {"missing": ["events"]})
        event_ids = {}
        for event in events:
            if not all(event.get(k) for k in ("id", "state", "at", "source_id")):
                return result("MISSING_DATA", refs, {"missing": ["event_fields"]})
            if event["state"] not in {"submitted", "supplemented", "initial_checked", "reviewed"}:
                return result("EVENT_CONFLICT", refs)
            if event["state"] == "reviewed":
                missing_signoff = [key for key in ("confirmed_by", "signoff_ref") if not event.get(key)]
                if missing_signoff:
                    return result("MISSING_DATA", refs, {"missing": missing_signoff})
            if instant(event["at"]) > instant(now):
                return result("EVENT_CONFLICT", refs)
            if event["id"] in event_ids and event_ids[event["id"]] != event:
                return result("EVENT_CONFLICT", refs)
            event_ids[event["id"]] = event
        ordered = sorted(event_ids.values(), key=lambda event: instant(event["at"]))
        if len({e["at"] for e in ordered}) != len(ordered):
            return result("EVENT_CONFLICT", refs)
        latest = ordered[-1]["state"]
        # "supplemented" and "initial_checked" never imply "reviewed" or "paid".
        return result("READY_FOR_HUMAN_REVIEW", refs,
                      {"missing": [], "observed_state": latest,
                       "handoff_eligible": latest == "reviewed",
                       "policy": {k: policies[0][k] for k in ("id", "version", "effective", "source_id")}})
    except (ValueError, TypeError, KeyError, AttributeError):
        return result("MISSING_DATA", refs, {"missing": ["malformed_source"]})


def narrate(decision):
    """Deterministic explanation. This is not a model invocation or approval."""
    if decision["code"] == "READY_FOR_HUMAN_REVIEW":
        return "字段核对完成，仍须具名审核员确认；不代表报销通过或已付款。"
    return "停止自动建议；按原因转交具名责任人，保留原人工流程。"


def review(bundle, identity, database, now):
    request_id = bundle.get("request_id")
    if not isinstance(request_id, str) or not request_id.strip():
        raise ValueError("A non-empty request_id is required")
    fingerprint = digest({"bundle": bundle, "identity": identity, "build": BUILD})
    request_key = digest(request_id)
    with sqlite3.connect(database, timeout=5, isolation_level=None) as db:
        db.execute("CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY, fingerprint TEXT, result TEXT)")
        db.execute("CREATE TABLE IF NOT EXISTS audit (at TEXT, request_hash TEXT, code TEXT, build TEXT)")
        db.execute("BEGIN IMMEDIATE")
        previous = db.execute("SELECT fingerprint,result FROM runs WHERE id=?", (request_key,)).fetchone()
        if previous:
            if previous[0] == fingerprint:
                out = json.loads(previous[1])
                # Replays cannot revive advice whose source has since expired.
                current = check_rules(bundle, identity, now)
                if current["code"] != "READY_FOR_HUMAN_REVIEW":
                    out = current
                out["duplicate"] = True
            else:
                out = result("DUPLICATE_CONFLICT")
        else:
            out = check_rules(bundle, identity, now)
            out["explanation"] = narrate(out)
            out["evaluated_at"] = now
            out["duplicate"] = False
            db.execute("INSERT INTO runs VALUES (?,?,?)", (request_key, fingerprint, canonical(out)))
        # No raw attachments, personal names, card numbers, or identity tokens in the audit index.
        out["rechecked_at"] = now
        out["explanation"] = narrate(out)
        out.setdefault("evaluated_at", now)
        db.execute("INSERT INTO audit VALUES (?,?,?,?)", (now, digest(request_id), out["code"], BUILD))
        db.execute("COMMIT")
    return out


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("bundle", type=Path)
    parser.add_argument("--identity", type=Path, required=True)
    parser.add_argument("--db", type=Path, required=True)
    parser.add_argument("--now", required=True, help="Explicit ISO timestamp for reproducibility")
    args = parser.parse_args()
    out = review(json.loads(args.bundle.read_text()), json.loads(args.identity.read_text()), str(args.db), args.now)
    print(json.dumps(out, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
