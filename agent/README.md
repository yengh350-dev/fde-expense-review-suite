# 报销审核协作智能体 · 历史 MVP

**[打开线上报销审核工作台](https://expense-review-agent-yengh350.yengh350.chatgpt.site)** · 现行线上版使用用户名和密码登录。项目源码与使用说明见[报销审核工作台](production/README.md)。

面向报销审核与跨部门协作的合成数据 MVP：可追踪预检查、制度依据检索、条款关系、人工意见确认和脱敏审计。

**下列内容描述原 FastAPI 合成演示，供复现历史案例。** 所有结果均不审批、不付款、不写 ERP，知识解释使用规则模板，未调用大模型。

本目录包含历史源码、项目提示词、分阶段交付说明和验证记录。需要历史静态演示时，运行 `scripts/build_static.py` 生成 `dist/`。

- [项目提示词](PROJECT_PROMPT.md)
- [接口契约](API_CONTRACT.md)
- [分阶段交付与风险](DELIVERY.md)
- [部署与访问状态](DEPLOYMENT.md)
- [实际安全验收记录](results/verification.json)
- [来源与许可](NOTICE.md)

## 本地启动

使用 Python 3.12 或更高版本，在项目目录执行：

```sh
python3 -m venv .venv # 建立项目隔离环境
.venv/bin/python -m pip install -r requirements-dev.txt # 安装固定版本依赖及测试工具
.venv/bin/python scripts/run_demo.py # 生成临时演示口令并启动 FastAPI
```

访问终端打印的地址（默认 `http://127.0.0.1:8000`）。使用终端中的用户名和随机口令登录；口令与会话签名密钥只保存在进程环境，不写文件，重新启动时未配置的口令会变化。

`employee` 仅本人单据，`reviewer` 可核对授权项目与确认预检查意见，`cashier` 仅可信演示复核交接，`admin`/`auditor`/`technician` 读脱敏审计，`lead` 没有单据正文权限。生产账号、工号映射与 SSO 尚未接入。

## 一键自测

```sh
.venv/bin/python scripts/verify_source.py # 核验原需求文件的 Git blob 身份与阶段一交付物
.venv/bin/python scripts/verify.py # 执行安全集成测试并保存真实验证记录
node --test tests/frontend.test.cjs # 验证前端八类情境与会话切换安全逻辑
.venv/bin/python scripts/build_static.py # 仅复制前端资产到 dist，排除配置与数据库
node --check web/app.js # 检查浏览器脚本语法
```

测试使用独立临时数据库和随机凭据，结果保存到 `results/verification.json` 与 `results/junit.xml`，失败时返回非零退出码。验证不代表真实 ERP、制度、生产安全或业务 UAT 已通过。

## 配置

所有运行参数在 `config.yaml`。默认只绑定本机，使用单个服务进程和 SQLite。环境变量只承担凭据引用及选择配置/数据库路径，不把密码或模型地址写进代码。

直接使用 ASGI 启动时必须提供 `EXPENSE_SESSION_SECRET`（至少 32 字符）和欲启用账号对应的密码环境变量，例如 `EXPENSE_REVIEWER_PASSWORD`。缺少密钥则拒绝启动，未配置密码的账户无法登录。推荐使用上面的演示启动脚本。

`model.enabled` 默认关闭。当前版本没有模型适配器；开启配置会拒绝启动，避免把规则解释误报为模型生成。条款关系是显式来源索引，不宣称已构建生产知识图谱。

静态演示打开后直接在浏览器内存运行，刷新清除演示记录；演示角色切换不等于真实认证。API 登录失败会明确提示，不会静默切换模拟成功。
