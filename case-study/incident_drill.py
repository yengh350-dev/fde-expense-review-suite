"""Execute a separate stale-source incident and exact fixture rollback."""
import copy
import hashlib
import json
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "src"))
from expense_review import review


def now():
    return datetime.now(timezone.utc).isoformat()


timeline = []


def note(action, evidence):
    timeline.append({"at": now(), "action": action, "evidence": evidence})


identity = json.loads((ROOT / "data/synthetic-identity.json").read_text())
original = (ROOT / "data/synthetic-normal.json").read_bytes()
note("training_customer_report_observed", "Simulated user asks whether supplemented means reviewed/ready for payment")
with tempfile.TemporaryDirectory() as directory:
    active = Path(directory) / "active.json"
    database = str(Path(directory) / "audit.sqlite")
    broken = json.loads(original)
    broken["request_id"] = "INC-SIM-002-STALE"
    broken["snapshot"]["version"] = "fixture-v2-stale-injection"
    broken["snapshot"]["synced_at"] = "2026-11-04T00:00:00Z"
    active.write_text(json.dumps(broken))
    note("inject_refresh_failure", {"active": "fixture-v2-stale-injection", "production": False})
    blocked = review(json.loads(active.read_text()), identity, database, now())
    assert blocked["code"] == "STALE_SOURCE"
    assert blocked["owner"] == "秦芮"
    note("detect_and_stop_advice", blocked)
    note("manual_fallback", "Keep the original business process; no approval or payment; technical owner investigates refresh")
    active.write_bytes(original)
    assert active.read_bytes() == original
    note("rollback_to_known_fixture", {"sha256": hashlib.sha256(original).hexdigest(), "exact_bytes_restored": True})
    restored = json.loads(active.read_text())
    restored["request_id"] = "INC-SIM-002-RESTORED"
    recovered = review(restored, identity, database, now())
    assert recovered["code"] == "READY_FOR_HUMAN_REVIEW"
    assert recovered["details"]["observed_state"] == "supplemented"
    assert not recovered["details"]["handoff_eligible"]
    note("verify_recovery_without_false_completion", recovered)
report = {"incident": "INC-SIM-002", "mode": "executed_local_synthetic_incident",
          "root_cause": "Injected stale source version; not an observed production outage",
          "requirements": ["REQ-05", "REQ-07"], "timeline": timeline,
          "closure": "Local guard and rollback verified; business review and actual customer closure remain separate",
          "sla_validation": "Not measured; local execution durations do not prove human response times"}
path = ROOT / "results/incident-drill.json"
path.write_text(json.dumps(report, ensure_ascii=False, indent=2))
print(json.dumps({"incident": report["incident"], "detected": blocked["code"],
                  "recovered": recovered["code"], "handoff_eligible": False,
                  "events": len(timeline)}, ensure_ascii=False))
