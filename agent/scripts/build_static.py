"""构建静态前端：无入参；输出 dist；缺失网页文件或配置错误时退出。"""  # 静态站点构建说明
import shutil  # 复制已审查的网页资产
from pathlib import Path  # 确定项目路径

ROOT = Path(__file__).resolve().parents[1]  # 不依赖调用者工作目录

def main():  # 定义静态发布准备
    """入参无；出参为构建目录路径；失败时抛错，不生成看似成功的空页面。"""  # 说明构建契约
    destination = ROOT / "dist"  # 使用托管服务支持的构建目录
    destination.mkdir(exist_ok=True)  # 保持构建可重复执行
    for name in ("app.js", "styles.css"):  # 仅打包浏览器必需文件以隔离后端凭据和配置
        shutil.copyfile(ROOT / "web" / name, destination / name)  # 不将 config.yaml 或数据库发布到静态站点
    index = (ROOT / "web" / "index.html").read_text(encoding="utf-8")
    if "<body>" not in index:
        raise ValueError("静态演示入口缺少 <body> 标签")
    (destination / "index.html").write_text(
        index.replace("<body>", '<body data-site-mode="demo">', 1),
        encoding="utf-8",
    )
    print(f"静态构建完成：{destination}")  # 输出供用户验证的目录
    return destination  # 返回可复用的构建结果

if __name__ == "__main__":  # 允许独立运行构建脚本
    main()  # 执行纯文件构建
