"""复算澄岳研究院报价包。直接运行刷新资料，加 --check 只核对。"""

import argparse
import csv
import io
import math
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path


D = Decimal
ROOT = Path(__file__).resolve().parents[1] / "docs" / "企业报价包"
MONTHLY_VOLUME = 200  # 沿用案例情景，真实月量未知
MONTHLY_CAP = 320  # 使用 Token 高峰档作为合同容量边界
MARKUP = D("0.25")
DELIVERY_BUFFER = D("0.20")
SERVICE_RESERVE = D("0.10")
BUYER_MONTHLY_COST = D(600)  # 沿用旧演算中的人工复核分项，仅用于买方全投入对照
SCENARIOS = (("保守", D("0.7")), ("基准", D(1)), ("高峰", D("1.6")))
SENSITIVITY = (("保守", D("0.7")), ("基准", D(1)), ("乐观", D("1.3")))
ROLES = {
    "业务分析": (18000, D("1.50"), D("0.80"), "练习假设"),
    "FDE工程": (22000, D("1.55"), D("0.80"), "用户提供的练2测算器导出"),
    "测试": (16000, D("1.45"), D("0.80"), "练习假设"),
    "部署工程": (18000, D("1.50"), D("0.75"), "练习假设"),
}
TASKS = [
    ("范围与验收", "1个项目组＋1份职责及验收矩阵", "业务分析", 3),
    ("只读数据接入", "ERP与OA各1份CSV契约、字段映射与导入", "FDE工程", 4),
    ("规则配置", "缺件、分摊提示、制度版本、签核交接4组规则", "FDE工程", 4),
    ("身份与审计", "1套项目/本人授权映射、1条脱敏审计链", "FDE工程", 2),
    ("集成联调", "2路来源＋1条具名交接链，含失效降级", "FDE工程", 3),
    ("效果调优", "1轮规则及提示调整＋同集复测", "FDE工程", 2),
    ("测试与验收支持", "1组权限/异常回归、1次恢复演练、1轮UAT支持", "测试", 3),
    ("内网环境部署", "1套CPU环境与快照备份配置", "部署工程", 1),
    ("培训和交接", "1场培训、1份手册和交接清单", "业务分析", 1),
]
DATA = [
    ("脱敏、去重与清洗", "1批最多50单×2,400元", 2400),
    ("抽样标注与双人核对", "最多50单×32元，客户提供有授权样本", 1600),
    ("制度条款整理", "最多12条×100元，含有效版本映射", 1200),
]
SERVER = [
    ("内网共享CPU虚机", "12月×180元，资源分摊假设", 2160),
    ("加密快照存储", "12月×70元，资源分摊假设", 840),
]
OPS = [
    ("告警与事件响应", "12月×400元", 4800),
    ("季度规则与版本维护", "4次×600元", 2400),
    ("月巡检和备份抽检", "12月×180元", 2160),
]
INPUT = {"系统提示": 950, "RAG片段（4×500）": 2000, "历史": 0,
         "用户脱敏输入": 2200, "工具返回": 1350}
OUTPUT = 900
STEPS = 2
RETRY = D("0.10")
INPUT_RATE, OUTPUT_RATE = D("4.75"), D("14.26")  # 课件演算费率，未作供应商询价
GPU_MONTHLY = D(2800)  # 48,000/36 + 250 + 216 2/3 + 1,000
HOST_MONTHLY = D(sum(row[2] for row in SERVER)) / 12


def money(value):
    return D(value).quantize(D("0.01"), rounding=ROUND_HALF_UP)


def yuan(value):
    return f"{money(value):,.2f}"


def ceil_hundred(value):
    return 100 * math.ceil(value / 100)


def csv_text(header, rows):
    target = io.StringIO(newline="")
    writer = csv.writer(target, lineterminator="\n")
    writer.writerow(header)
    writer.writerows(rows)
    return target.getvalue()


def curve_svg(rows):
    """Render the three cash-flow paths without extra dependencies."""
    left, right, top, bottom = 90, 738, 40, 295
    values = [float(value) for row in rows for value in row[2:]]
    axis_step = 40_000
    min_y = min(-axis_step, axis_step * math.floor(min(values) / axis_step))
    max_y = max(0, axis_step * math.ceil(max(values) / axis_step))

    def y(value):
        return bottom - (bottom - top) * (float(value) - min_y) / (max_y - min_y)

    svg = [
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 790 365" role="img" aria-labelledby="title">',
        '<title id="title">36个月累计净收益，人民币万元，包含首年费用及按年预付续签</title>',
        '<rect width="790" height="365" fill="#fff"/>',
        '<g font-family="sans-serif" font-size="13" fill="#27394b">',
        '<text x="90" y="24">累计净收益（万元）</text>',
    ]
    for tick in range(min_y, max_y + axis_step, axis_step):
        position = y(tick)
        color = "#7b8a99" if tick == 0 else "#dce4eb"
        svg.append(f'<path d="M{left} {position:.2f}H{right}" stroke="{color}"/>')
        svg.append(f'<text x="77" y="{position + 4:.2f}" text-anchor="end">{tick / 10000:g}</text>')
    for month in range(0, 37, 6):
        x = left + (right - left) * month / 36
        svg.append(f'<text x="{x:g}" y="315" text-anchor="middle">{month}</text>')
    svg.append('<text x="738" y="343" text-anchor="end">运营月末</text>')
    styles = (("#a65025", "7 5"), ("#074f86", ""), ("#247660", "2 4"))
    for index, ((label, _), (color, dash)) in enumerate(zip(SENSITIVITY, styles), start=2):
        points = " ".join(f"{left + (right - left) * row[0] / 36:g},{y(row[index]):.2f}" for row in rows)
        svg.append(f'<polyline points="{points}" fill="none" stroke="{color}" stroke-width="2.5" stroke-dasharray="{dash}"/>')
        x = 90 + (index - 2) * 135
        svg.append(f'<path d="M{x} 338h30" stroke="{color}" stroke-width="2.5" stroke-dasharray="{dash}"/>')
        svg.append(f'<text x="{x + 38}" y="343">{label}</text>')
    return "\n".join([*svg, "</g></svg>", ""])


def build():
    files = {}
    role_rows = []
    rates = {}
    for role, (salary, factor, utilization, origin) in ROLES.items():
        monthly = salary * factor
        rate = money(monthly / D("21.75") / utilization)
        rates[role] = rate
        role_rows.append((role, salary, factor, utilization, MARKUP, money(monthly), rate,
                          money(monthly / D("21.75") / utilization * (1 + MARKUP)), origin))
    files["练2-单价推导.csv"] = csv_text(
        ["角色", "月薪(元)", "综合成本系数", "可计费利用率", "成本加成率", "月综合成本(元)",
         "内部人天成本(元)", "对外人天参考价(元)", "来源"],
        role_rows,
    )
    task_rows = [(name, scope, role, days, rates[role], days * rates[role])
                 for name, scope, role, days in TASKS]
    days = sum(row[3] for row in task_rows)
    labor = sum(row[5] for row in task_rows)
    buffer = money(labor * DELIVERY_BUFFER)
    implied_days = days * (1 + DELIVERY_BUFFER)
    files["练2-人天估算与单价表.csv"] = csv_text(
        ["工作包", "交付范围或计算依据", "角色", "人天", "内部人天成本(元)", "内部成本(元)"],
        [*task_rows, ("基础合计", "联调人天占开发人天30%，调优1轮", "", days, money(labor / days), labor),
         ("实施风险预留", "基础人天和成本各×20%；含联调延期及返工", "", days * DELIVERY_BUFFER, "", buffer),
         ("含预留合计", "含预留人天×加权内部单价；逐项按分加总", "", implied_days,
          money((labor + buffer) / implied_days), labor + buffer)],
    )

    model_rows = []
    annual_api = {}
    for scenario, factor in SCENARIOS:
        volume = int(MONTHLY_VOLUME * factor)
        calls = D(volume) * STEPS * (1 + RETRY)
        inputs, outputs = calls * sum(INPUT.values()), calls * OUTPUT
        input_cost = inputs * INPUT_RATE / 1_000_000
        output_cost = outputs * OUTPUT_RATE / 1_000_000
        model_rows.append((scenario, volume, int(calls), int(inputs), int(outputs), f"{input_cost:.6f}",
                           f"{output_cost:.6f}", money(input_cost + output_cost),
                           money((input_cost + output_cost) * 12), 0, "首期CPU规则；调用量和模型费均为0"))
        annual_api[scenario] = (input_cost + output_cost) * 12
    files["练3-Token月成本测算表.csv"] = csv_text(
        ["业务量档", "月单量", "备选API月调用", "备选API月输入Token", "备选API月输出Token",
         "备选月输入费(元)", "备选月输出费(元)", "备选API月费(元)", "备选API年费(元)",
         "首期年模型费(元)", "报价依据"],
        model_rows,
    )
    annual_host = sum(row[2] for row in SERVER)
    deployment_rows = [
        ("内网CPU规则（推荐）", "现有规则及模板解释", 0, 0, 0, 0, annual_host, "生产待授权"),
        ("云API", "全部模型调用经字段白名单外发", 0, *(money(v) for v in annual_api.values()),
         annual_host, "未获外发批准；API推理固定费为0"),
        ("本地自建模型", "全部模型调用留内网", GPU_MONTHLY * 12, 0, 0, 0, annual_host, "须核内网GPU与效果"),
        ("混合模型", "70%模型调用留内网；30%通用且已批准的调用走API", GPU_MONTHLY * 12,
         *(money(v * D("0.30")) for v in annual_api.values()), annual_host, "假设本地仍需同一张卡和支持能力"),
    ]
    files["练4-部署方案对比表.csv"] = csv_text(
        ["方案", "口径", "推理固定年成本(元)", "保守API年成本(元)", "基准API年成本(元)",
         "高峰API年成本(元)", "共同内网年成本(元)", "保守年合计(元)", "基准年合计(元)",
         "高峰年合计(元)", "约束"],
        [(*row[:7], *(money(row[2] + row[6] + row[i]) for i in (3, 4, 5)), row[7])
         for row in deployment_rows],
    )
    api_effective = (sum(INPUT.values()) * INPUT_RATE + OUTPUT * OUTPUT_RATE) / (sum(INPUT.values()) + OUTPUT)
    token_threshold = GPU_MONTHLY * 1_000_000 / api_effective
    gpu_weights = D(7_000_000_000) / 1024**3
    gpu_kv = D(28 * 4 * 128 * 2 * 2 * 8192 * 4) / 1024**3
    gpu_overhead = (gpu_weights + gpu_kv) * D("0.20")

    data_total = sum(row[2] for row in DATA)
    ops_total = sum(row[2] for row in OPS)
    one_off = labor + data_total
    recurring = D(annual_host + ops_total)
    service_reserve = money(recurring * SERVICE_RESERVE)
    implementation = ceil_hundred((one_off + buffer) * (1 + MARKUP))
    annual_service = ceil_hundred((recurring + service_reserve) * (1 + MARKUP))
    first_year = implementation + annual_service
    cost_rows = [
        *(("人力", name, f"{role} {task_days}人天×{rate}元", amount, "一次性")
          for name, _, role, task_days, rate, amount in task_rows),
        ("模型", "API输入与输出", "首期关闭模型；0次调用", 0, "每年"),
        ("模型", "本地权重与适配", "首期使用确定性规则；模型数为0", 0, "一次性"),
        *(("服务器", *row, "每年") for row in SERVER),
        *(("数据", *row, "一次性") for row in DATA),
        *(("运维", *row, "每年") for row in OPS),
        ("合计", "首年内部直接成本", "一次性成本＋经常性年成本", one_off + recurring, "首年"),
        ("预留", "实施", "人力直接成本×20%，与练2缓冲同一笔", buffer, "一次性"),
        ("预留", "服务", "经常性直接成本×10%", service_reserve, "每年"),
        ("报价模式", "项目总价制", "固化项目组、接口及验收范围，实施按里程碑验收；年服务及超量另列", "", ""),
    ]
    files["练1-成本拆解表.csv"] = csv_text(["成本块", "明细", "测算依据", "金额(元)", "期间"], cost_rows)
    files["练6-报价测算底稿.csv"] = csv_text(
        ["项目", "数值", "单位", "推导"],
        [
            ("计价参考人天", implied_days, "人天", "练2基础人天含20%预留"),
            ("加权内部人天成本", money((labor + buffer) / implied_days), "元/人天", "显示值四舍五入"),
            ("人力成本（含预留）", labor + buffer, "元", "逐任务成本加总＋缓冲"),
            ("实施直接成本", one_off, "元", "基础人力＋数据"),
            ("实施风险预留", buffer, "元", "人力成本×20%"),
            ("年模型直接成本", 0, "元", "首期基准月费0元×12"),
            ("年服务器直接成本", annual_host, "元", "练4推荐方案"),
            ("年运维直接成本", ops_total, "元", "练1的三项运维"),
            ("年服务风险预留", service_reserve, "元", "经常性直接成本×10%"),
            ("实施费", implementation, "元", "（实施直接成本＋预留）×1.25向上取整至百元"),
            ("年服务费", annual_service, "元", "（经常性直接成本＋预留）×1.25向上取整至百元"),
            ("首年合计", first_year, "元", "实施费＋年服务费"),
            ("续年合计", annual_service, "元", "续签同范围的年服务费，超量另计"),
        ],
    )

    benefit_per_doc = (D("0.38") - D("0.15")) * D(22) / 60 * D("0.8") * 100 * D("0.5")
    monthly_benefit = MONTHLY_VOLUME * benefit_per_doc
    sensitivity_rows = []
    for label, factor in SENSITIVITY:
        benefit = monthly_benefit * factor
        net_year = 12 * benefit - first_year
        sensitivity_rows.append((label, factor, MONTHLY_VOLUME, money(benefit), first_year,
                                 money(net_year), money(100 * net_year / first_year),
                                 money(net_year - 12 * BUYER_MONTHLY_COST),
                                 "不回本" if 12 * benefit <= annual_service else
                                 f"静态{money(D(implementation) / (benefit - D(annual_service) / 12))}个月"))
    volume_rows = []
    for quantity in (200, 1000, 2500):
        extra = max(0, math.ceil((quantity - MONTHLY_CAP) / 100)) * 80
        benefit = quantity * benefit_per_doc
        total = first_year + 12 * extra
        net = 12 * benefit - total
        volume_rows.append(("单量对照", 1, quantity, money(benefit), total, money(net),
                            money(100 * net / total), money(net - 12 * BUYER_MONTHLY_COST),
                            "超包费率线性外推；需先确认容量与范围" if extra else sensitivity_rows[1][-1]))
    files["练5-ROI敏感性.csv"] = csv_text(
        ["情景", "收益倍数", "月单量", "月可兑现收益(元)", "首年供应商费用(元)", "首年净收益(元)",
         "首年ROI(%)", "计入内部复核的首年净收益(元)", "结论"],
        sensitivity_rows + volume_rows,
    )
    curve = []
    for month in range(37):
        paid = first_year + annual_service * (max(0, month - 1) // 12)
        curve.append((month, paid, *(money(month * monthly_benefit * factor - paid) for _, factor in SENSITIVITY)))
    files["练5-回本曲线.csv"] = csv_text(
        ["运营月末", "供应商累计费用(元)", "保守累计净收益(元)", "基准累计净收益(元)", "乐观累计净收益(元)"],
        curve,
    )
    files["练5-回本曲线.svg"] = curve_svg(curve)

    assert MONTHLY_CAP == model_rows[-1][1]
    assert deployment_rows[0][6] == annual_host and model_rows[1][9] == 0
    assert sum(row[3] for row in cost_rows[:len(TASKS)]) == labor
    assert sum(row[3] for row in cost_rows if row[0] in ("人力", "模型", "服务器", "数据", "运维")) == one_off + recurring
    assert curve[12][3] == sensitivity_rows[1][5]

    facts = {
        "days": days, "risk_days": str(implied_days), "labor": yuan(labor), "buffer": yuan(buffer),
        "one_off": yuan(one_off), "recurring": yuan(recurring), "service_reserve": yuan(service_reserve),
        "first_cost": yuan(one_off + recurring), "implementation": implementation,
        "annual_service": annual_service, "first_year": first_year,
        "impl_floor": ceil_hundred((one_off + buffer) / D("0.85")),
        "service_floor": ceil_hundred((recurring + service_reserve) / D("0.85")),
        "weighted": yuan((labor + buffer) / implied_days),
        "api_base_y": yuan(annual_api["基准"]), "api_rate": f"{api_effective:.4f}",
        "threshold_token": math.ceil(token_threshold),
        "threshold_docs": math.ceil(token_threshold / ((sum(INPUT.values()) + OUTPUT) * STEPS * (1 + RETRY))),
        "gpu_weights": f"{gpu_weights:.3f}", "gpu_kv": f"{gpu_kv:.3f}",
        "gpu_overhead": f"{gpu_overhead:.3f}", "gpu_total": f"{gpu_weights + gpu_kv + gpu_overhead:.3f}",
        "monthly_benefit": yuan(monthly_benefit),
        "roi_percent": str(sensitivity_rows[1][6]), "net_year": yuan(sensitivity_rows[1][5]),
        "full_roi_percent": str(money(100 * sensitivity_rows[1][7] / (first_year + 12 * BUYER_MONTHLY_COST))),
        "first_break_even_no_overage": math.ceil(D(first_year) / (12 * benefit_per_doc)),
        "curve_ends": [str(row[3]) for row in curve if row[0] in (0, 6, 12, 13, 24, 25, 36)],
    }
    return files, facts


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    files, facts = build()
    for name, content in files.items():
        path = ROOT / name
        # CSV 使用 BOM 便于 Excel 直接识别中文。
        encoding = "utf-8-sig" if path.suffix == ".csv" else "utf-8"
        data = content.encode(encoding)
        if args.check:
            if not path.exists() or path.read_bytes() != data:
                raise SystemExit(f"需重新生成：{path}")
        else:
            path.write_bytes(data)
    print(facts)
