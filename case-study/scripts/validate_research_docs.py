"""Check delivered documents against untouched source records; no external services."""
import csv
import hashlib
import json
import re
import struct
import xml.etree.ElementTree as ET
from collections import Counter
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def read_json(path):
    return json.loads((ROOT / path).read_text())


def digest(path):
    return hashlib.sha256((ROOT / path).read_bytes()).hexdigest()


class TextParts(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts = []

    def handle_data(self, value):
        if value.strip():
            self.parts.append(value.strip())


def main():
    report = read_json("evidence/平台完整访谈报告.json")
    delivered = read_json("docs/访谈记录.json")
    pairs = delivered["interviews"]
    transcript = report["transcript"]
    assert len(pairs) > 30 and len(transcript) == len(pairs) * 2
    assert delivered["statistics"]["source_sha256"] == digest("evidence/平台完整访谈报告.json")
    source_facts = {}
    for requirement in report["requirements"]:
        for fact in requirement.get("evidence", []):
            source_facts[fact["id"]] = fact
    seen_ids = set()
    for i, pair in enumerate(pairs):
        question, answer = transcript[2 * i:2 * i + 2]
        assert pair["interview_id"] not in seen_ids
        seen_ids.add(pair["interview_id"])
        assert pair["interview_id"] == f"INT-{i+1:03d}"
        assert question["speaker"] == "user" and answer["speaker"] == "character"
        assert pair["question"] == question["text"] and pair["answer"] == answer["text"]
        assert pair["character_id"] == question["characterId"] == answer["characterId"]
        assert pair["question_turn_id"] == question["id"] and pair["answer_turn_id"] == answer["id"]
        assert pair["question_at_utc"] == question["at"] and pair["answer_at_utc"] == answer["at"]
        assert pair["fact_ids"] == answer.get("factIds", [])
        assert pair["platform_audit"] == answer.get("audit", {})
        assert pair["question"].strip() and pair["answer"].strip()
    stats = delivered["statistics"]
    assert stats["qa_pairs"] == len(pairs)
    assert stats["messages"] == len(transcript)
    assert stats["characters"] == len({p["character_id"] for p in pairs}) == 6
    assert stats["by_character"] == dict(Counter(p["name"] for p in pairs))
    assert stats["distinct_question_texts"] == len({p["question"] for p in pairs})
    assert stats["fact_coverage"] == report["coverage"]
    with (ROOT / "docs/访谈记录.csv").open(newline="", encoding="utf-8") as stream:
        rows = list(csv.DictReader(stream))
    assert len(rows) == len(pairs)
    for row, pair in zip(rows, pairs):
        assert row["question"] == pair["question"] and row["answer"] == pair["answer"]
        assert row["interview_id"] == pair["interview_id"]
        assert json.loads(row["fact_ids"]) == pair["fact_ids"]
    markdown = (ROOT / "docs/访谈记录.md").read_text()
    assert re.findall(r"^## (INT-\d{3})$", markdown, re.M) == [p["interview_id"] for p in pairs]
    assert all(p["question"] in markdown and p["answer"] in markdown for p in pairs)

    source_material = (ROOT / "evidence/澄岳研究院-差旅报销的漫长旅程-四份可核对资料.html").read_text()
    source_sections = [part.split("</section>", 1)[0] for part in source_material.split("<section>")[1:]]
    manifest = read_json("docs/原始资料/来源清单.json")
    assert len(manifest) == len(source_sections) == 4
    for i, entry in enumerate(manifest):
        section = "<section>" + source_sections[i] + "</section>"
        assert entry["id"] == f"research-{i+1:02d}"
        assert entry["source_sha256"] == digest("evidence/澄岳研究院-差旅报销的漫长旅程-四份可核对资料.html")
        assert hashlib.sha256(section.encode()).hexdigest() == entry["section_sha256"]
        assert section in (ROOT / entry["html"]).read_text()
        parser = TextParts()
        parser.feed(section)
        md = (ROOT / entry["markdown"]).read_text()
        assert all(value in md for value in parser.parts), entry["id"]

    graph = read_json("docs/diagrams/现状流程图.json")
    assert graph["source_report_sha256"] == digest("evidence/平台完整访谈报告.json")
    assert graph["materials_sha256"] == digest("evidence/澄岳研究院-差旅报销的漫长旅程-四份可核对资料.html")
    node_ids = {n["id"] for n in graph["nodes"]}
    pair_map = {p["interview_id"]: p for p in pairs}
    fact_index = read_json("docs/事实证据索引.json")["facts"]
    assert set(fact_index) == set(source_facts)
    for key in source_facts:
        assert fact_index[key]["text"] == source_facts[key]["text"]
    for item in graph["nodes"] + graph["edges"]:
        assert item["nature"] in graph["nature_legend"]
        assert item["fact_ids"] and set(item["fact_ids"]) <= set(source_facts)
        assert item["interview_ids"] and set(item["interview_ids"]) <= set(pair_map)
        cited_facts = {f for key in item["interview_ids"] for f in pair_map[key]["fact_ids"]}
        assert set(item["fact_ids"]) <= cited_facts, item
        if "from" in item:
            assert item["from"] in node_ids and item["to"] in node_ids
    svg = ET.parse(ROOT / "docs/diagrams/现状流程图.svg")
    ns = {"s": "http://www.w3.org/2000/svg"}
    groups = {element.attrib["id"] for element in svg.findall(".//s:g", ns)}
    assert groups == node_ids
    mmd = (ROOT / "docs/diagrams/现状流程图.mmd").read_text()
    assert all(n["id"] + '["' in mmd for n in graph["nodes"])
    png = (ROOT / "docs/diagrams/现状流程图.png").read_bytes()
    assert png[:8] == b"\x89PNG\r\n\x1a\n"
    assert struct.unpack(">II", png[16:24]) == (1640, 1840)
    render = read_json("results/flow-render.json")
    assert render["svg_sha256"] == digest("docs/diagrams/现状流程图.svg")
    assert render["png_sha256"] == digest("docs/diagrams/现状流程图.png")
    for name, key in [("现状流程节点证据.csv", "nodes"), ("现状流程连线证据.csv", "edges")]:
        with (ROOT / "docs/diagrams" / name).open(newline="", encoding="utf-8") as stream:
            rows = list(csv.DictReader(stream))
        assert len(rows) == len(graph[key])
        for row, item in zip(rows, graph[key]):
            assert row["fact_ids"] == ";".join(item["fact_ids"])
            assert row["interview_ids"] == ";".join(item["interview_ids"])
            if key == "nodes":
                assert row["id"] == item["id"] and row["label"] == item["label"]
            else:
                assert row["from"] == item["from"] and row["to"] == item["to"]

    required = ["LICENSE", "NOTICE.md", "README.md", "docs/README.md", "src/expense_review.py",
                "docs/业务挖掘.md", "docs/现场调研分析.md", "docs/现状流程图.md", "docs/访谈记录.md",
                "docs/访谈记录.json", "docs/访谈记录.csv", "docs/交付清单与验收.md"]
    assert all((ROOT / path).is_file() for path in required)
    assert "MIT License" in (ROOT / "LICENSE").read_text()
    code_verification = read_json("results/verification.json")
    assert all(digest(path) == expected for path, expected in code_verification["artifacts"].items())
    results = {"status": "passed", "qa_pairs": len(pairs), "messages": len(transcript), "roles": stats["by_character"],
               "more_than_30_qa_pairs": True, "discovery_qa_pairs": stats["discovery_qa_pairs"],
               "review_and_incident_qa_pairs": stats["review_and_incident_qa_pairs"],
               "original_materials": len(manifest), "flow_nodes": len(graph["nodes"]), "flow_edges": len(graph["edges"]),
               "checks": {"interview_md_json_csv_match_source_verbatim": True,
                          "four_html_sections_unchanged": True, "all_material_text_retained_in_markdown": True,
                          "every_node_and_edge_resolves_to_actual_fact_and_interview": True,
                          "editable_svg_matches_model_nodes": True, "png_source_hash_current": True,
                          "existing_code_and_test_hashes_unchanged": True, "mit_and_required_documents_present": True},
               "manual_review": "流程来源、规则/归纳分类及PNG显示已逐项复核；程序仅验证定位与一致性，不替代现实原件核验。",
               "limitations": ["合成在线角色访谈，非现实实地观察", "重复主题追问不代表新增独立事实", "原始业务附件、授权及真实验收未补齐", "平台任务刷新归零的外部保存异常未修复"]}
    (ROOT / "results/research-document-validation.json").write_text(json.dumps(results, ensure_ascii=False, indent=2) + "\n")
    print(json.dumps(results, ensure_ascii=False))


if __name__ == "__main__":
    main()
