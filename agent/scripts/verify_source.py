"""验证提示词、接口契约和原始需求依据；无入参；任一缺失或哈希不符时非零退出。"""  # 阶段一可执行验收
import hashlib  # 使用 Git blob 算法核对来源文件
import json  # 输出稳定的验收记录
from pathlib import Path  # 读取项目内已归档材料
import yaml  # 读取带中文注释的来源登记

ROOT = Path(__file__).resolve().parents[1]  # 独立于调用者的当前目录

def main():  # 核验来源与需求阶段
    """入参无；出参为退出状态；失败时记录不通过项并返回一，不声称源码来源未变。"""  # 明确验证含义
    provenance = yaml.safe_load((ROOT / "source-reference" / "PROVENANCE.yaml").read_text(encoding="utf-8"))  # 载入原仓库版本与 blob 身份
    checks = []  # 所有结论均源自实际文件检查
    for entry in provenance["files"]:  # 逐份核对原文而不是只核对文件名
        content = (ROOT / "source-reference" / entry["path"]).read_bytes()  # 读取保留的原始字节
        blob = b"blob " + str(len(content)).encode("ascii") + b"\0" + content  # Git blob 身份包含对象类型与长度
        actual = hashlib.sha1(blob).hexdigest()  # SHA1仅用于匹配Git对象身份，不用于认证
        checks.append({"path": entry["path"], "ok": actual == entry["blob_sha"], "expected": entry["blob_sha"], "actual": actual})  # 保留可独立复查的值
    for name in ("PROJECT_PROMPT.md", "API_CONTRACT.md"):  # 检查本阶段明确交付物
        checks.append({"path": name, "ok": (ROOT / name).is_file() and (ROOT / name).stat().st_size > 100})  # 空文件不视为已交付
    passed = all(item["ok"] for item in checks)  # 任一源文件改变即失败
    record = {"ok": passed, "data": {"source_commit": provenance["commit"], "checks": checks}, "error": {"code": "" if passed else "SOURCE_MISMATCH", "msg": "" if passed else "来源文件或交付文件核验未通过"}}  # 使用统一响应结构
    results = ROOT / "results"  # 将实际验证证据随项目交付
    results.mkdir(exist_ok=True)  # 首次验证建立结果目录
    (results / "phase1.json").write_text(json.dumps(record, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")  # 不预设验收成功
    print(json.dumps(record, ensure_ascii=False, indent=2))  # 提供直接可读的验证输出
    return 0 if passed else 1  # 便于脚本与CI判断通过或失败

if __name__ == "__main__":  # 保持可直接执行
    raise SystemExit(main())  # 将验证状态交还终端
