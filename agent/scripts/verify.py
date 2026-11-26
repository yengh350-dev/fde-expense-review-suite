"""运行真实集成验收并输出中文验证记录；失败保留非零退出码。"""  # 不预设测试通过。
from datetime import datetime, timezone  # 记录带时区的实际执行时间。
from pathlib import Path  # 定位项目与结果目录。
import json  # 输出可机器核验的证据。
import os  # 读取环境并去除意外凭据打印。
import subprocess  # 使用同一解释器运行 pytest。
import sys  # 保留测试退出状态。
import xml.etree.ElementTree as ET  # 解析 pytest 实际生成的 JUnit 结果。


def main():  # 提供可直接执行的验证入口。
    """入参：无；出参：进程退出码；失败：依赖缺失或测试失败均输出失败记录并返回非零。"""  # 让自动化正确识别失败。
    root = Path(__file__).resolve().parents[1]  # 脚本可从任意当前目录运行。
    results = root / "results"  # 验证结果属于用户交付文件。
    results.mkdir(exist_ok=True)  # 首次运行自动建立证据目录。
    report = results / "junit.xml"  # 保存实际测试报告。
    report.unlink(missing_ok=True)  # 旧报告不得伪装成本次结果。
    started = datetime.now(timezone.utc).isoformat()  # 记录真实开始时间。
    command = [sys.executable, "-m", "pytest", "tests", "-q", "--tb=short", "--junitxml", str(report)]  # 不跳过完整集成测试。
    completed = subprocess.run(command, cwd=root, capture_output=True, text=True, check=False)  # 收集真正退出状态。
    output = completed.stdout + completed.stderr  # 同时保留缺依赖等启动失败信息。
    for key, value in os.environ.items():  # 过滤部署环境可能存在的秘密。
        if value and any(marker in key.upper() for marker in ("PASSWORD", "TOKEN", "SECRET", "API_KEY")):  # 只按敏感变量名过滤。
            output = output.replace(value, "[已脱敏]")  # 结果文件不出现秘密原值。
    cases = []  # 从测试运行器报告提取逐项状态。
    totals = {"tests": 0, "failures": 0, "errors": 0, "skipped": 0}  # 没有报告时保持零项并标记失败。
    if report.exists():  # 只有测试运行器真正产出时才解析。
        document = ET.parse(report).getroot()  # 使用标准库解析本地报告。
        for suite in document.iter("testsuite"):  # 支持多测试套件。
            for key in totals:  # 汇总真实计数。
                totals[key] += int(suite.get(key, "0"))  # 未提供字段按零处理。
        for case in document.iter("testcase"):  # 逐项记录执行状态。
            state = "failed" if case.find("failure") is not None or case.find("error") is not None else "skipped" if case.find("skipped") is not None else "passed"  # 依据JUnit节点判定。
            cases.append({"name": case.get("name"), "state": state, "seconds": float(case.get("time", "0"))})  # 不写入测试输入或秘密。
    success = completed.returncode == 0 and totals["tests"] > 0 and totals["failures"] == 0 and totals["errors"] == 0 and totals["skipped"] == 0  # 空跑和跳过不能视为完整通过。
    summary = {"title": "报销审核协作智能体安全集成验收", "source_commit": "5e625bfdf9c6f8018119a99311f2d1b6f751e6aa", "scope": "合成数据本地集成测试；不代表生产SSO、ERP、真实制度或业务UAT通过", "started_at": started, "finished_at": datetime.now(timezone.utc).isoformat(), "ok": success, "exit_code": completed.returncode, "totals": totals, "cases": cases, "output_tail": output[-6000:]}  # 清楚限定证据范围。
    (results / "verification.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")  # 保存本次实际运行证据。
    print(output, end="")  # 终端显示运行器输出，方便定位失败。
    print("验证记录：" + str(results / "verification.json"))  # 指出可复查的文件位置。
    return 0 if success else completed.returncode or 1  # 任一未满足条件均返回非零。


if __name__ == "__main__":  # 仅脚本直接运行时启动验证。
    raise SystemExit(main())  # 把实际结果传递给终端和CI。
