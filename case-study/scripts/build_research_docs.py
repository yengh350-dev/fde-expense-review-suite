"""Rebuild source-grounded interview/material/flow documents; standard library only."""
import csv
import hashlib
import html
import json
import re
from collections import Counter
from datetime import datetime
from html.parser import HTMLParser
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / "docs"
RAW = ROOT / "evidence/平台完整访谈报告.json"
MATERIAL = ROOT / "evidence/澄岳研究院-差旅报销的漫长旅程-四份可核对资料.html"
ROLES = {
    "research-r0": ("顾明岚", "财务共享负责人"),
    "research-r1": ("林亦舟", "项目现场工程师"),
    "research-r2": ("唐映秋", "财务审核员"),
    "research-r3": ("秦芮", "信息中心管理员"),
    "research-r4": ("傅景", "制度与审计负责人"),
    "research-r5": ("叶书", "出纳"),
}
TOPICS = [
    "触发事件与业务目标", "验收、预算与价值口径", "立项决策与首期范围",
    "最近一次缺编码与跨项目异常", "抽样基线与现场终端", "系统外说明与复核",
    "人工审核、退回与交接流程", "材料、人工权限与授权", "制度维护与异常升级",
    "原始资料可提供性追问", "ERP/OA与事件数据", "只读接口与脏数据",
    "刷新、超时与恢复", "敏感数据与风险红线", "安全验收与留存口径",
    "合成记录与正式留存的区别", "制度版本冲突与金额边界", "出纳交接与统计样本",
    "付款排除与完成定义", "下游统计分母、时间窗与排除项", "投诉、复盘与关闭",
    "出纳统计缺口再次确认", "审核材料再次核对", "制度原件与预算材料持有人",
    "周单量与付款准备耗时", "出纳岗位指标", "月单量与催问次数",
    "现场用户UAT情境评审", "审核员UAT情境评审", "业务继续/上线评审",
    "技术评审与运维复述", "风险独立评审", "出纳UAT与交接复述",
    "INC-SIM-002下游报障", "DEF-02修复情境复核", "INC-SIM-002技术恢复确认",
]
FOLLOW_UP = {10: 8, 16: 15, 17: 14, 20: 18, 22: 20, 23: 10, 24: 8,
             25: 20, 26: 25, 27: 25, 35: 29, 36: 34}


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n")


def write_csv(path, rows):
    with path.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)


def interviews():
    report = json.loads(RAW.read_text())
    transcript = report["transcript"]
    assert len(transcript) % 2 == 0
    pairs, seen = [], set()
    for offset in range(0, len(transcript), 2):
        question, answer = transcript[offset:offset + 2]
        assert question["speaker"] == "user" and answer["speaker"] == "character"
        assert question["characterId"] == answer["characterId"]
        index = offset // 2 + 1
        name, role = ROLES[question["characterId"]]
        facts = answer.get("factIds", [])
        new = [fact for fact in facts if fact not in seen]
        seen.update(facts)
        pairs.append({
            "interview_id": f"INT-{index:03d}", "topic": TOPICS[index - 1],
            "phase": "业务发现与补证追问" if index <= 27 else "UAT、评审、交接与事件情境",
            "character_id": question["characterId"], "name": name, "role": role,
            "question_turn_id": question["id"], "answer_turn_id": answer["id"],
            "question_at_utc": question["at"], "answer_at_utc": answer["at"],
            "time_asia_shanghai": datetime.fromisoformat(answer["at"].replace("Z", "+00:00")).astimezone(ZoneInfo("Asia/Shanghai")).isoformat(),
            "question": question["text"], "answer": answer["text"],
            "fact_ids": facts, "new_fact_ids": new,
            "follow_up_of": f"INT-{FOLLOW_UP[index]:03d}" if index in FOLLOW_UP else None,
            "mode": answer.get("mode"), "platform_audit": answer.get("audit", {}),
            "provenance": "平台在线合成角色对话，非真实组织访谈或客户签收",
        })
    assert len(pairs) > 30 and len(pairs) == len(TOPICS)
    stats = {
        "qa_pairs": len(pairs), "messages": len(transcript), "characters": len(ROLES),
        "distinct_question_texts": len({p["question"] for p in pairs}),
        "discovery_qa_pairs": 27, "review_and_incident_qa_pairs": 9,
        "fact_coverage": report["coverage"],
        "by_character": dict(Counter(p["name"] for p in pairs)),
        "counting_rule": "一条实际提问及其角色回答组成一组；不把72条消息、35个事实或6名角色当成访谈组数。重复主题的追问保留原文，不声称新增独立事实。",
        "source": "evidence/平台完整访谈报告.json", "source_sha256": sha(RAW),
    }
    write_json(DOCS / "访谈记录.json", {"schema_version": 1, "statistics": stats, "interviews": pairs})
    rows = []
    for pair in pairs:
        rows.append({key: (json.dumps(value, ensure_ascii=False) if isinstance(value, (list, dict)) else value)
                     for key, value in pair.items()})
    write_csv(DOCS / "访谈记录.csv", rows)
    text = "# 访谈记录\n\n"
    text += f"**{len(pairs)}组实际问答、{len(transcript)}条消息、6个合成角色，36组大于30组。** [JSON](访谈记录.json) · [CSV](访谈记录.csv) · [平台未改动原始导出](../evidence/平台完整访谈报告.json)。\n\n"
    text += "计数口径：一次实际提问及角色回答为一组，不按消息数凑数。前27组为业务发现与补证追问，后9组为UAT、评审、交接与事件情境；不是36位受访者，也不是36次独立现场访谈。出纳指标曾多次追问，未取得样本的回答如实保留，不计为新增事实。全部为平台在线合成角色对话，真实组织实地观察、独立用户操作和签收未执行。\n\n"
    text += "|角色|岗位|问答组数|\n|---|---|---:|\n"
    for name, role in ROLES.values():
        text += f"|{name}|{role}|{stats['by_character'][name]}|\n"
    text += "\n事实发现为35/36，剩余出纳统计样本未提供；这与36组问答属于不同统计量。源文件SHA256：`" + sha(RAW) + "`。\n\n"
    text += "## 索引\n\n|编号|对象|主题|类别|\n|---|---|---|---|\n"
    for pair in pairs:
        text += f"|[{pair['interview_id']}](#{pair['interview_id'].lower()})|{pair['name']}|{pair['topic']}|{pair['phase']}|\n"
    for pair in pairs:
        text += f"\n## {pair['interview_id']}\n\n**{pair['name']} · {pair['role']} · {pair['topic']}**\n\n"
        text += f"时间（Asia/Shanghai）：{pair['time_asia_shanghai']}；原始定位：`{pair['question_turn_id']}` / `{pair['answer_turn_id']}`；方式：{pair['mode']}。\n\n"
        if pair["follow_up_of"]:
            text += f"关联追问：[{pair['follow_up_of']}](#{pair['follow_up_of'].lower()})；相同主题的后续追问不自动等于新增事实。\n\n"
        text += "**提问原文**\n\n" + pair["question"] + "\n\n**角色回答原文**\n\n" + pair["answer"] + "\n\n"
        text += "事实ID：" + ("、".join(pair["fact_ids"]) or "无") + "。首次出现的事实ID：" + ("、".join(pair["new_fact_ids"]) or "无") + "。\n\n"
        audit = pair["platform_audit"]
        text += f"平台模型：{audit.get('model', '未记录')}；请求ID：`{audit.get('requestId', '未记录')}`。\n"
    (DOCS / "访谈记录.md").write_text(text)
    facts = {}
    for requirement in report["requirements"]:
        for fact in requirement.get("evidence", []):
            facts[fact["id"]] = dict(fact)
    for fact in facts.values():
        fact["interview_ids"] = [p["interview_id"] for p in pairs if fact["id"] in p["fact_ids"]]
        fact["status"] = "已获合成角色陈述；现实原件及执行情况未据此验证"
    write_json(DOCS / "事实证据索引.json", {"source_sha256": sha(RAW), "facts": facts})
    return pairs, facts


class MaterialMarkdown(HTMLParser):
    """Preserve all source text while making the four sections readable in Markdown."""
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.out = []
        self.row = None
        self.cell = None
        self.header_row = False
        self.table_header_done = False

    def handle_starttag(self, tag, attrs):
        if tag in {"h2", "h3"}:
            self.out.append("\n\n" + ("# " if tag == "h2" else "## "))
        elif tag in {"p", "ul", "article", "table"}:
            self.out.append("\n\n")
            if tag == "table":
                self.table_header_done = False
        elif tag == "li":
            self.out.append("\n- ")
        elif tag == "blockquote":
            self.out.append("\n\n> ")
        elif tag == "tr":
            self.row = []
            self.header_row = False
        elif tag in {"td", "th"}:
            self.cell = []
            self.header_row |= tag == "th"

    def handle_data(self, data):
        if self.cell is not None:
            self.cell.append(data)
        else:
            self.out.append(data)

    def handle_endtag(self, tag):
        if tag in {"td", "th"}:
            self.row.append("".join(self.cell).strip().replace("|", "\\|"))
            self.cell = None
        elif tag == "tr":
            self.out.append("\n|" + "|".join(self.row) + "|")
            if self.header_row and not self.table_header_done:
                self.out.append("\n|" + "|".join("---" for _ in self.row) + "|")
                self.table_header_done = True
            self.row = None
        elif tag in {"h2", "h3", "p", "blockquote", "ul", "article", "table"}:
            self.out.append("\n\n")


def materials():
    source = MATERIAL.read_text()
    sections = re.findall(r"<section>.*?</section>", source, re.S)
    assert len(sections) == 4
    style = re.search(r"<style>.*?</style>", source, re.S).group()
    names = ["客户简报", "现状信息请求表", "业务发现访谈问题库", "利益相关者资料与分工"]
    records = []
    for i, (name, section) in enumerate(zip(names, sections), 1):
        stem = f"research-{i:02d}-{name}"
        target = DOCS / "原始资料"
        target.mkdir(parents=True, exist_ok=True)
        wrapper = f'<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>{name}</title>{style}</head><body>{section}</body></html>'
        (target / f"{stem}.html").write_text(wrapper)
        parser = MaterialMarkdown()
        parser.feed(section)
        body = re.sub(r"\n{3,}", "\n\n", "".join(parser.out)).strip()
        note = f"资料性质：平台合成训练资料。以下正文由下载原件第{i}个section转写；HTML正文片段保持与原件相同。此文件不是新增客户业务原件。\n\n[独立HTML]({stem}.html) · [合并下载原件](../../evidence/{MATERIAL.name})。\n\n"
        (target / f"{stem}.md").write_text(note + body + "\n")
        records.append({"id": f"research-{i:02d}", "name": name,
                        "html": f"docs/原始资料/{stem}.html", "markdown": f"docs/原始资料/{stem}.md",
                        "section_sha256": hashlib.sha256(section.encode()).hexdigest(),
                        "source_section": i, "source_sha256": sha(MATERIAL)})
    write_json(DOCS / "原始资料/来源清单.json", records)
    body = "# 项目原有资料（四份）\n\n原始平台下载件包含四份资料，现按research-01至04分别保存HTML与Markdown，便于独立核对。四份均为合成训练模板；报销单、50单台账、CSV、正式制度原文和签字授权仍未取得，不能把模板称为这些业务原件。\n\n|编号|资料|Markdown|原始正文HTML|可支持什么|\n|---|---|---|---|---|\n"
    uses = ["客户问题、业务场景与只读边界", "应索取的资料与持有人核对要求，不能证明已取得", "访谈方法与问题，不能当成角色回答", "公开岗位分工，正式批准权仍须核实"]
    for record, use in zip(records, uses):
        stem = Path(record["html"]).stem
        body += f"|{record['id']}|{record['name']}|[MD]({stem}.md)|[HTML]({stem}.html)|{use}|\n"
    body += f"\n[未改动的合并下载原件](../../evidence/{MATERIAL.name}) · [来源与片段哈希](来源清单.json)。\n\n合并原件SHA256：`{sha(MATERIAL)}`。拆分HTML只增加独立文件的外壳，不改变各section正文；Markdown为可读转写。\n"
    (DOCS / "原始资料/README.md").write_text(body)


def flow(pairs, facts):
    def node(key, label, role, nature, fact_ids, interview_ids, caveat, x, y, lines):
        return {"id": key, "label": label, "role": role, "nature": nature,
                "fact_ids": fact_ids.split(), "interview_ids": interview_ids.split(),
                "caveat": caveat, "x": x, "y": y, "lines": lines}
    nodes = [
        node("A01", "准备发票、出差申请与项目编码", "员工／林亦舟", "I", "research-f10 research-f20 research-f23", "INT-004 INT-007 INT-008", "材料构成有陈述，准备动作的先后顺序为分析归纳。", 510, 180, ["准备发票、出差申请与项目编码", "员工 · 准备顺序为归纳"]),
        node("A02", "提交报销单／回系统补录", "员工", "C", "research-f01 research-f14 research-f30", "INT-001 INT-006 INT-011", "ERP存单据、OA存申请；具体提交页面与字段尚缺系统原件。", 510, 320, ["提交报销单／回系统补录", "员工 · ERP存单据，OA存申请"]),
        node("A03", "排队等待每天两次批量初审", "财务审核／唐映秋", "C", "research-f20", "INT-007", "批次事实已陈述，具体钟点、等待分布和当前积压未测。", 510, 460, ["排队等待每天两次批量初审", "唐映秋 · 批次钟点和排队时长未测"]),
        node("A04", "初审核发票、项目余额和制度", "财务审核／唐映秋", "C", "research-f20 research-f21", "INT-007 INT-024", "不等于发票已具备实时验真；2024/2026制度存在冲突。", 510, 600, ["初审：核发票、项目余额和制度", "唐映秋 · 初审不表示复核通过"]),
        node("A05", "再核对出差申请", "财务审核／唐映秋", "C", "research-f20 research-f30", "INT-007 INT-011", "OA申请与ERP单据关联需工号映射，真实字段和匹配质量待核。", 510, 740, ["再核对出差申请", "唐映秋 · ERP/OA通过工号表映射"]),
        node("A06", "项目负责人确认", "项目负责人（姓名待核实）", "C", "research-f01", "INT-001", "角色来自总体流程；该单确认记录、具名负责人及耗时未取得。", 510, 880, ["项目负责人确认", "具体负责人、确认痕迹与耗时待核实"]),
        node("A07", "财务复核", "具名财务复核人（待核实）", "C", "research-f01 research-f22 research-f50", "INT-001 INT-008 INT-018", "复核不由AI代签；具体人名和原始签核尚未取得。", 510, 1020, ["财务复核", "具名人工审核；具体签核原件未取得"]),
        node("A08", "交接单据、编码、事件、条款和版本", "移交岗／接收岗", "R", "research-f23", "INT-007 INT-009", "这是访谈陈述的现行协作要求，不表示所有单据已实际遵守。", 510, 1160, ["交接单据、编码、事件、条款／版本", "现行规则 · 未解决事项随单交接"]),
        node("A09", "接手人明确确认接收", "接收岗；出纳端为叶书", "R", "research-f23 research-f50", "INT-007 INT-033", "接收确认是既有交接口径；具体签收记录未取得。情境复述不是实际签收。", 510, 1300, ["接手人明确确认接收", "现行规则 · 发消息不等于责任转移"]),
        node("A10", "仅已复核单据进入出纳付款清单", "出纳／叶书", "R", "research-f50 research-f52", "INT-018 INT-019", "这是出纳接收条件；不能由初审或补交状态推定满足。", 510, 1440, ["仅已复核单据进入付款清单", "叶书 · 核审核完成时间与复核记录"]),
        node("A11", "原人工出纳付款流程", "出纳", "B", "research-f01 research-f52", "INT-001 INT-019", "现有总体业务的下一步，排除在本项目实现和训练执行之外。", 510, 1580, ["原人工出纳付款流程", "本项目范围外 · 没有执行真实付款"]),
        node("E01", "争议先在群聊／个人表说明", "员工／林亦舟", "C", "research-f11 research-f14", "INT-004 INT-006", "跨项目票据或制度争议时的系统外做法；发生频次与审批效力未核。", 60, 180, ["跨项目／制度争议", "群聊或个人表写说明", "再回系统补录"]),
        node("E02", "因缺件退回员工并补交", "审核岗／员工", "C", "research-f01 research-f10 research-f31", "INT-001 INT-004 INT-007 INT-011", "初审可因缺件退回；最近一单究竟在哪个节点退回、补几轮未知。", 60, 600, ["缺件退回员工补交", "具体该单退回节点未知", "已补交不等于已复核"]),
        node("E03", "争议由制度与审计确认版本", "傅景／业务规则负责人", "R", "research-f21 research-f24 research-f40", "INT-009 INT-017 INT-024", "现行规则要求明确生效日和适用项目；不是已观察到的自动转派或已完成裁定。", 1180, 600, ["制度／分摊争议", "傅景确认版本及适用范围", "现行规则，实际裁定待原件"]),
    ]
    def edge(start, end, nature, label, fact_ids, interview_ids):
        return {"from": start, "to": end, "nature": nature, "label": label,
                "fact_ids": fact_ids.split(), "interview_ids": interview_ids.split()}
    edges = [
        edge("A01", "A02", "I", "准备后提交（顺序归纳）", "research-f01 research-f23", "INT-001 INT-007"),
        edge("A01", "E01", "I", "遇争议时（分支位置归纳）", "research-f14", "INT-006"),
        edge("E01", "A02", "C", "说明后回系统补录", "research-f14", "INT-006"),
        edge("A02", "A03", "I", "提交进入批审队列（两角色归纳）", "research-f01 research-f20", "INT-001 INT-007"),
        edge("A03", "A04", "C", "按批次初审", "research-f20", "INT-007"),
        edge("A04", "A05", "C", "先查票／余额／制度，再查申请", "research-f20", "INT-007"),
        edge("A05", "A06", "I", "无缺件阻断时继续（放行条件待核）", "research-f01 research-f20", "INT-001 INT-007"),
        edge("A06", "A07", "C", "总体业务主链", "research-f01", "INT-001"),
        edge("A07", "A08", "R", "按交接要求移交", "research-f23 research-f50", "INT-007 INT-018"),
        edge("A08", "A09", "R", "接手人明确确认", "research-f23", "INT-007"),
        edge("A09", "A10", "R", "满足出纳接收条件，具体执行待核", "research-f23 research-f50", "INT-007 INT-018 INT-033"),
        edge("A10", "A11", "B", "进入原人工付款流程（范围外）", "research-f01 research-f52", "INT-001 INT-019"),
        edge("A04", "E02", "C", "初审可因缺件退回；该单具体节点待核", "research-f01 research-f10", "INT-001 INT-004 INT-007"),
        edge("E02", "A02", "I", "再次补交；具体再入点待事件台账", "research-f01 research-f31", "INT-001 INT-011"),
        edge("A04", "E03", "R", "争议按制度角色核定", "research-f21 research-f24 research-f40", "INT-009 INT-017 INT-024"),
        edge("E03", "A04", "R", "核定版本后再核对；不是已完成裁定", "research-f24 research-f40", "INT-009 INT-017"),
    ]
    for item in nodes + edges:
        assert all(fact_id in facts for fact_id in item["fact_ids"])
        assert all(int(key.split("-")[1]) <= len(pairs) for key in item["interview_ids"])
    model = {"title": "报销审核与跨部门协作：现状流程（证据分层）", "version": "as-is-2.0",
             "source_report_sha256": sha(RAW), "materials_sha256": sha(MATERIAL),
             "nature_legend": {"C": "合成角色对现状的陈述，非真实原件验证", "R": "访谈陈述的现行规则，实际执行待核", "I": "为连通流程所作的分析归纳，虚线", "B": "既有业务存在但本项目排除"},
             "public_material_scope": {"research-01": "问题、场景、只读范围", "research-02": "原始资料索取清单", "research-03": "访谈方法", "research-04": "岗位分工"},
             "nodes": nodes, "edges": edges,
             "unverified": ["最近一单真实事件路径和退回节点", "各节点处理与等待时长", "制度版本的实际适用", "项目确认／复核／接收原件", "映射质量、实际数据刷新钟点"],
             "excluded_from_as_is": ["自建预检查", "AI自动审批", "新增模型裁定", "自动付款", "以新方案错误码充当现有系统状态"]}
    write_json(DOCS / "diagrams/现状流程图.json", model)
    rows = [{key: (";".join(value) if isinstance(value, list) else value)
             for key, value in item.items() if key not in {"x", "y", "lines"}} for item in nodes]
    write_csv(DOCS / "diagrams/现状流程节点证据.csv", rows)
    rows = [{key: (";".join(value) if isinstance(value, list) else value) for key, value in item.items()} for item in edges]
    write_csv(DOCS / "diagrams/现状流程连线证据.csv", rows)
    mmd = ["flowchart TD"]
    for item in nodes:
        short_facts = " / ".join(f.replace("research-", "") for f in item["fact_ids"])
        mmd.append(f'  {item["id"]}["{item["id"]} [{item["nature"]}] {item["label"]}<br/>{short_facts}"]')
    for item in edges:
        arrow = "-.->" if item["nature"] in {"I", "R"} else "-->"
        mmd.append(f'  {item["from"]} {arrow}|"{item["label"]}"| {item["to"]}')
    for nature, color in [("C", "#e6f4f1"), ("R", "#fdf2d8"), ("I", "#eef0f6"), ("B", "#f1f2f3")]:
        mmd.append(f"  classDef {nature} fill:{color},stroke:#52736d,color:#183b36")
        mmd.append("  class " + ",".join(n["id"] for n in nodes if n["nature"] == nature) + " " + nature)
    mermaid = "\n".join(mmd) + "\n"
    (DOCS / "diagrams/现状流程图.mmd").write_text(mermaid)
    svg(nodes, edges)
    text = "# 现状流程图与证据追溯\n\n"
    text += "此图依据[四份原始训练资料](原始资料/README.md)、[36组原始问答](访谈记录.md)和[业务挖掘](业务挖掘.md)重建。原始资料是平台合成模板，访谈是在线合成角色对话；现实报销单、节点CSV和签收原件尚未取得，因此本图是**证据分层的现状模型**，不是已逐单实测的真实组织流程。\n\n"
    text += "## 先读现状主链\n\n顾明岚在INT-001（turn-2、research-f01）明确陈述：员工提交 → 财务初审 → 项目负责人确认 → 财务复核 → 出纳付款。唐映秋的INT-007补充初审次序和批次；林亦舟的INT-004/006补充缺编码和系统外说明；秦芮的INT-011补充ERP/OA和补交状态；叶书的INT-018/019补充下游接收条件。细节由这些来源逐项展开，不用九阶段FDE项目流程代替报销业务流程。\n\n"
    text += "## 可查看、可编辑的图\n\n![现状流程：原始陈述、规则与归纳分层](diagrams/现状流程图.svg)\n\n[SVG原图](diagrams/现状流程图.svg) · [PNG预览](diagrams/现状流程图.png) · [Mermaid源码](diagrams/现状流程图.mmd) · [结构化JSON](diagrams/现状流程图.json)。\n\n"
    text += "图例：C为角色陈述的现状；R为陈述的现行规则，不表示实际执行已合规；I为分析归纳，虚线；B为原人工业务下一步但超出本项目范围。C也不等于真实附件已核验。\n\n"
    text += "## 节点证据表\n\n|节点|操作与责任|性质|角色事实|原始问答|限制|\n|---|---|---|---|---|---|\n"
    for item in nodes:
        links = "、".join(f"[{key}](访谈记录.md#{key.lower()})" for key in item["interview_ids"])
        text += f"|{item['id']}|{item['label']}；{item['role']}|{item['nature']}|{'、'.join(item['fact_ids'])}|{links}|{item['caveat']}|\n"
    text += "\n## 连线证据与再入点\n\n[节点CSV](diagrams/现状流程节点证据.csv)与[连线CSV](diagrams/现状流程连线证据.csv)逐项给出来源。16条连线中，归纳和规则均显式标记；不能把虚线当成已经观察到的自动路由。最近一单的退回节点、补交再入点和循环次数都未取到事件台账。\n\n"
    text += "## 系统与资料如何进入现状\n\n|来源|当前已获陈述|不能由此推定|\n|---|---|---|\n|research-01/04|客户问题、只读边界、六岗位|预算和权限已签批|\n|research-02/03|索取表与访谈提纲|原始样本或回答已存在|\n|INT-011，f30/f31|ERP存单据、OA存申请、工号表映射；状态事件可导出CSV|已取得CSV、匹配准确、补交等于复核|\n|INT-013，f34/f35|试点每日两次刷新；故障保留人工与快照|固定12小时可覆盖真实调度，或技术恢复等于业务完成|\n|INT-007，f20|每天两次批审|等同于数据刷新两次，或已有等待时长分布|\n\n"
    text += "## 待核实与方案边界\n\n优先取得唯一单据号、事件时间/时区、进入退出节点、退回原因、处理人、版本、项目确认、财务签核和接收确认。先重建最近一单，再核对抽样总体。9天→3天是目标，38%来自口述抽样，图中不写实测耗时。只读预检查、错误码、自动建议及回滚属于[方案架构](架构与权限.md)，不放入本现状主链。\n\n"
    text += "## Mermaid完整可编辑版\n\n```mermaid\n" + mermaid + "```\n"
    (DOCS / "现状流程图.md").write_text(text)
    (DOCS / "现状流程.md").write_text("# 现状流程入口\n\n已升级为[现状流程图与逐节点证据](现状流程图.md)，提供SVG、PNG、Mermaid、结构化JSON，以及节点/连线证据CSV。\n\n原版本混入的方案控制已移出；当前图按角色陈述、现行规则、分析归纳和范围外业务分别标识。原始角色陈述不代表现实逐单执行已经核验。\n")


def svg(nodes, edges):
    """Fixed geometry derived from the same provenance model as Mermaid and CSV."""
    esc = html.escape
    out = ['<svg xmlns="http://www.w3.org/2000/svg" width="1640" height="1840" viewBox="0 0 1640 1840" role="img" aria-labelledby="title desc">',
           '<title id="title">报销审核与跨部门协作：现状流程及来源</title>',
           '<desc id="desc">根据原始合成资料与36组在线角色问答重建。角色陈述、规则、归纳和范围外业务分层；未取得真实节点台账。</desc>',
           '<defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10Z" fill="#486860"/></marker></defs>',
           '<rect width="1640" height="1840" fill="#f8faf8"/>',
           '<style>text{font-family:"PingFang SC","Noto Sans CJK SC","Microsoft YaHei",sans-serif;fill:#193b35}.title{font-size:32px;font-weight:700}.sub{font-size:18px;fill:#4d655d}.label{font-size:21px;font-weight:600}.small{font-size:16px;fill:#48635a}.tag{font-size:15px;font-weight:600}.edge{fill:none;stroke:#486860;stroke-width:2;marker-end:url(#arrow)}</style>',
           '<text x="60" y="60" class="title">报销审核与跨部门协作 · 现状流程</text>',
           '<text x="60" y="96" class="sub">依据：research-01—04原始训练资料 + 36组在线角色问答；未取得现实单据／节点CSV。</text>',
           '<text x="60" y="127" class="sub">C 角色陈述　 R 现行规则、执行待核　 I 分析归纳／虚线　 B 原人工流程中的范围外业务</text>']
    indexed = {n['id']: n for n in nodes}
    main_edges = {(f"A{i:02d}", f"A{i+1:02d}") for i in range(1, 11)}
    for edge in edges:
        start, end = indexed[edge["from"]], indexed[edge["to"]]
        dashed = ' stroke-dasharray="7 5"' if edge["nature"] in {"I", "R"} else ''
        if (edge["from"], edge["to"]) in main_edges:
            path = f'M 810 {start["y"]+108} V {end["y"]}'
        else:
            special = {
                ("A01", "E01"): 'M510 234 H400',
                ("E01", "A02"): 'M230 312 V374 H510',
                ("A04", "E02"): 'M510 654 H400',
                ("E02", "A02"): 'M400 680 H450 V400 H510',
                ("A04", "E03"): 'M1110 654 H1180',
                ("E03", "A04"): 'M1350 600 V564 H1145 V620 H1110',
            }
            path = special[(edge["from"], edge["to"])]
        out.append(f'<path class="edge" d="{path}"{dashed}/>')
    colors = {"C": "#e6f3ef", "R": "#fff1d2", "I": "#edf0f7", "B": "#ecefee"}
    for item in nodes:
        main_node = item["id"].startswith("A")
        width = 600 if main_node else 340
        height = 108 if main_node else 132
        x, y = item["x"], item["y"]
        out.append(f'<g id="{item["id"]}"><title>{esc(item["label"]+"；"+item["caveat"])}</title>')
        out.append(f'<rect x="{x}" y="{y}" width="{width}" height="{height}" rx="12" fill="{colors[item["nature"]]}" stroke="#8ba79c"/>')
        out.append(f'<text x="{x+15}" y="{y+24}" class="tag">{item["id"]} · {item["nature"]}</text>')
        for i, line in enumerate(item["lines"]):
            style = "label" if i == 0 else "small"
            out.append(f'<text x="{x+15}" y="{y+50+i*22}" class="{style}">{esc(line)}</text>')
        short = ' / '.join(f.replace('research-', '') for f in item['fact_ids'])
        out.append(f'<text x="{x+15}" y="{y+height-12}" class="small">{esc(short)}</text></g>')
    notes = [
        (60, 865, "角色陈述中的异常", ["缺项目编码通知滞后：f10", "跨项目说明分散：f11/f14", "餐补制度两版冲突：f21", "补交与复核状态不同：f31", "初审不能作为付款依据：f50"]),
        (1180, 180, "读图边界", ["实线 ≠ 已核验现实原件", "主链来自f01，细节逐项展开", "准备与再入顺序用虚线归纳", "R为口述规则，未证明已执行", "没有新增AI或自动审核节点"]),
        (1180, 900, "系统事实与待取原件", ["ERP：单据；OA：出差申请", "人员标识：工号表映射 f30", "CSV事件可导出，但未取得 f31", "具体退回节点和轮次待核实", "批审两次 ≠ 数据刷新两次"]),
        (1180, 1220, "完成状态要分别记录", ["已提交 ≠ 已补交 ≠ 已复核", "已复核 ≠ 接收人已确认", "发消息 ≠ 责任已经转移", "技术恢复 ≠ 业务已经完成", "依据：f23/f31/f50/f52"]),
    ]
    for x, y, title, lines in notes:
        out.append(f'<text x="{x}" y="{y}" class="label">{esc(title)}</text>')
        for i, line in enumerate(lines):
            out.append(f'<text x="{x}" y="{y+35+i*29}" class="sub">{esc(line)}</text>')
    out.extend(['<line x1="60" x2="1580" y1="1740" y2="1740" stroke="#ccd9d2"/>',
                '<text x="60" y="1775" class="sub">每个节点和16条连线均有事实ID与INT问答定位；完整出处、限制和可编辑源码见 docs/现状流程图.md。</text>',
                '<text x="60" y="1807" class="small">版本 as-is-2.0 ｜ C为合成角色陈述，现实组织的逐单流程仍待原始事件、签核和接收记录验证。</text>', '</svg>'])
    (DOCS / "diagrams/现状流程图.svg").write_text("\n".join(out))


if __name__ == "__main__":
    DOCS.mkdir(exist_ok=True)
    (DOCS / "diagrams").mkdir(exist_ok=True)
    pair_records, fact_records = interviews()
    materials()
    flow(pair_records, fact_records)
    print(json.dumps({"qa_pairs": len(pair_records), "facts": len(fact_records), "materials": 4, "flow_nodes": 14, "flow_edges": 16}, ensure_ascii=False))
