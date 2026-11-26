"""本地演示启动入口：无入参；生成临时凭据并启动服务；缺依赖或配置错误时退出。"""  # 说明脚本仅用于合成数据演示
import os  # 在当前进程内传递凭据而不写入文件
import secrets  # 使用密码学随机数生成演示口令
import sys  # 设置项目导入路径
from pathlib import Path  # 跨平台处理路径
import yaml  # 读取唯一运行配置
import uvicorn  # 启动用户指定的 FastAPI 应用

ROOT = Path(__file__).resolve().parents[1]  # 定位项目根目录
sys.path.insert(0, str(ROOT))  # 确保从任何工作目录均可导入应用

def main():  # 定义显式启动流程
    """入参无；出参无并持续服务；配置或服务启动失败时抛错退出，不启动默认弱口令服务。"""  # 说明失败边界
    config_path = Path(os.environ.get("EXPENSE_CONFIG", str(ROOT / "config.yaml")))  # 允许选择配置文件而非散落配置项
    config = yaml.safe_load(config_path.read_text(encoding="utf-8"))  # 安全读取受控 YAML
    secret_env = config["security"]["session_secret_env"]  # 从配置取得签名密钥引用
    os.environ.setdefault(secret_env, secrets.token_urlsafe(48))  # 密钥只驻留进程环境且不打印
    print("报销审核协作智能体 · 本地合成数据演示")  # 明示非生产身份认证
    print("以下口令仅用于本次本地演示，请勿用于真实业务账户：")  # 提醒凭据用途
    for user in config["users"]:  # 逐个初始化显式配置的演示身份
        password_env = user["password_env"]  # 不在源码中保存密码
        if not os.environ.get(password_env):  # 仅补齐未提供的演示凭据
            password = secrets.token_urlsafe(16)  # 每次启动使用不同强口令
            os.environ[password_env] = password  # 交给服务端身份校验使用
            print(f"  {user['username']}: {password}")  # 仅在本地终端交付临时口令
        else:  # 已配置的凭据不回显
            print(f"  {user['username']}: 已从环境变量载入，不显示")  # 防止泄漏长期口令
    os.environ["EXPENSE_CONFIG"] = str(config_path.resolve())  # 将同一份配置传入应用工厂
    host = config["app"]["host"]  # 绑定地址由配置统一控制
    port = config["app"]["port"]  # 监听端口由配置统一控制
    print(f"打开 http://{host}:{port}；按 Ctrl+C 停止。")  # 提供可直接访问的本地地址
    uvicorn.run("app.main:app", host=host, port=port, log_level=config["app"].get("log_level", "warning"))  # 不启用重载避免重新生成身份

if __name__ == "__main__":  # 仅直接执行时启动服务
    main()  # 运行可审计的启动流程
