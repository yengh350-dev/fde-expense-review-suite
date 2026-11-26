"""Reproduce tests, six failure routes and a real local rollback drill.

All inputs are author-created fixtures. No external requests or business writes.
"""
import copy
import hashlib
import json
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "src"))
from expense_review import BUILD, canonical, review

NOW = "2026-11-05T06:00:00Z"
output = ROOT / "results"
output.mkdir(exist_ok=True)
record = {"build": BUILD, "mode": "synthetic_fixture_no_model",
          "started_at": datetime.now(timezone.utc).isoformat(), "test_runs": [],
          "live_erp": "not_executed_no_credentials_or_authorized_samples",
          "live_model": "not_executed_rule_first_prototype",
          "real_uat": "not_executed_training_roleplay_is_separate"}
for index in range(3):
    started = time.monotonic()
    process = subprocess.run([sys.executable, "-m", "unittest", "discover", "-s", "tests", "-v"],
                             cwd=ROOT, capture_output=True, text=True)
    (output / f"test-run-{index+1}.log").write_text(process.stdout + process.stderr)
    record["test_runs"].append({"repeat": index+1, "exit_code": process.returncode,
                                 "seconds": round(time.monotonic()-started, 4),
                                 "log": f"results/test-run-{index+1}.log"})
    if process.returncode:
        raise SystemExit(process.stderr)
normal = json.loads((ROOT / "data/synthetic-normal.json").read_text())
identity = json.loads((ROOT / "data/synthetic-identity.json").read_text())
with tempfile.TemporaryDirectory() as temporary:
    database = str(Path(temporary) / "audit.sqlite")
    routes = {}
    routes["normal"] = review(normal, identity, database, NOW)
    routes["duplicate"] = review(normal, identity, database, NOW)
    for index, fault in enumerate(("timeout", "missing", "conflict", "denied", "unavailable", "stale")):
        candidate, actor = copy.deepcopy(normal), copy.deepcopy(identity)
        candidate["request_id"] = f"SYN-FAULT-{index}"
        if fault in {"timeout", "unavailable"}:
            candidate["tool_mode"] = fault
        elif fault == "missing":
            candidate["snapshot"]["documents"] = []
        elif fault == "conflict":
            candidate["snapshot"]["policies"] *= 2
        elif fault == "denied":
            actor["projects"] = []
        else:
            candidate["snapshot"]["synced_at"] = "2026-11-04T00:00:00Z"
        routes[fault] = review(candidate, actor, database, NOW)
    (output / "exception-audit-examples.json").write_text(json.dumps(routes, ensure_ascii=False, indent=2))
    # An actual filesystem rollout/rollback, followed by execution at each version.
    active = Path(temporary) / "active-snapshot.json"
    active.write_text(canonical(normal))
    good = active.read_bytes()
    broken = copy.deepcopy(normal)
    broken["request_id"] = "SYN-RELEASE-V2"
    broken["snapshot"]["version"] = "fixture-v2-conflicting"
    broken["snapshot"]["policies"] *= 2
    active.write_text(canonical(broken))
    failed = review(json.loads(active.read_text()), identity, database, NOW)
    assert failed["code"] == "POLICY_CONFLICT"
    active.write_bytes(good)
    restored = json.loads(active.read_text())
    restored["request_id"] = "SYN-ROLLBACK-V1"
    recovered = review(restored, identity, database, NOW)
    assert recovered["code"] == "READY_FOR_HUMAN_REVIEW"
    assert active.read_bytes() == good
    record["rollback_drill"] = {
        "mode": "executed_local_fixture_rollout_and_restore",
        "fault": "fixture-v2 introduced simultaneous policy versions",
        "detected": failed, "rollback": recovered,
        "restored_snapshot_sha256": hashlib.sha256(good).hexdigest(),
        "restored_bytes_match": True,
        "production_release": False,
        "responsibility_mapping_only": {"technical": "秦芮", "risk": "傅景", "business": "顾明岚"}}
    import sqlite3
    with sqlite3.connect(database) as connection:
        audit = connection.execute("SELECT at, request_hash, code, build FROM audit").fetchall()
    (output / "audit-index.json").write_text(json.dumps(audit, ensure_ascii=False, indent=2))
record["artifacts"] = {str(path.relative_to(ROOT)): hashlib.sha256(path.read_bytes()).hexdigest()
                        for path in [ROOT / "src/expense_review.py", ROOT / "tests/test_review.py",
                                     ROOT / "data/synthetic-normal.json", ROOT / "data/synthetic-identity.json"]}
record["finished_at"] = datetime.now(timezone.utc).isoformat()
(output / "verification.json").write_text(json.dumps(record, ensure_ascii=False, indent=2))
print(json.dumps({"build": BUILD, "test_repeats": 3, "tests_per_repeat": 23,
                  "rollback": "PASS", "mode": record["mode"]}, indent=2))
