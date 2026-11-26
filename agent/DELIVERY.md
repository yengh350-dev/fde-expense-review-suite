# 分阶段交付

## 阶段一：需求与提示词

变更文件：PROJECT_PROMPT.md、API_CONTRACT.md、PRODUCT.md、DESIGN.md、NOTICE.md、source-reference/PROVENANCE.yaml，以及该目录内四份原始需求证据。

启动与自测：在项目目录安装 requirements-dev.txt 后运行以下脚本；本阶段无需启动服务器。

```sh
.venv/bin/python scripts/verify_source.py # 核对四份原文 Git blob 身份及两份需求交付物
```

可直接运行的验证脚本：scripts/verify_source.py。实际结果：results/phase1.json，六项检查通过。

最可能的问题：将训练平台材料或合成制度当成真实客户制度；原仓库的真实授权、接口和制度仍未补齐。

## 阶段二：本地 FastAPI 与工作台

变更文件：app/__init__.py、app/core.py、app/domain.py、app/main.py、config.yaml、web/index.html、web/styles.css、web/app.js、requirements.txt、requirements-dev.txt、scripts/run_demo.py、scripts/build_static.py、scripts/verify.py、tests/test_security.py、tests/frontend.test.cjs、.gitignore、README.md，以及 results 下的实际验收记录。

启动：

```sh
python3 -m venv .venv # 创建隔离环境
.venv/bin/python -m pip install -r requirements-dev.txt # 安装运行与验收依赖
.venv/bin/python scripts/run_demo.py # 生成仅在终端展示的临时演示口令并启动本地服务
```

自测：

```sh
.venv/bin/python scripts/verify.py # 实际执行后端安全与业务集成测试
node --test tests/frontend.test.cjs # 验证演示逻辑与会话代次，不替代浏览器视觉验收
node --check web/app.js # 解析浏览器脚本语法
```

可直接运行的验证脚本：scripts/verify.py 与 tests/frontend.test.cjs。实际结果：后端 79 项通过；前端 6 项通过（含八类业务情境）；本机启动后 /api/health 和页面均成功响应。Python 代码 111 个函数均有包含入参、出参、失败行为的中文契约，手写非空代码行具有中文注释。

补充 DOM 验证：临时测试工具只安装在工作目录，没有进入应用依赖；实际运行交付 HTML 和 JavaScript，入口、八类样例构建、轨迹、意见表单、五种阻断、知识检索、角色切换审计及退出等 13 项交互检查通过，无脚本异常。结果见 results/dom-verification.json；这仍不是浏览器截图或视觉验收。

最可能的问题：服务重启会生成新的合成快照，历史运行可能 SOURCE_CHANGED，需要新幂等键；临时密码和签名密钥不持久化，重启后需要重新登录。SQLite 和内存登录限流只按本地单进程演示验证，不能据此宣称生产扩展能力。

已修复的关键风险：来源内容变化后撤销旧确认与交接标记；可信签核绑定金额、员工、附件、制度、版本及完整签核事件；401 与模式切换清空旧内容；迟到异步响应不能覆盖新会话；来源变化支持显式新建一轮预检查。

验证限制：浏览器控制通道持续超时，没有获得桌面或移动端截图证据；机械界面检查因 HTML 解析模块不可用降级为正则检查，不能作为完整对比度、布局或无障碍验收。使用 Node VM 的测试仅证明所列逻辑，不证明真实浏览器渲染。

## 阶段三：演示部署与私有归档

变更文件：.openai/hosting.json、dist/index.html、dist/styles.css、dist/app.js、DEPLOYMENT.md，以及发布后生成的实际部署记录。

构建与自测：

```sh
.venv/bin/python scripts/build_static.py # 仅构建三个前端资产，排除后端配置和数据库
node --test tests/frontend.test.cjs # 复查发布所用的前端源码行为
```

可直接运行的验证脚本：scripts/build_static.py 与 tests/frontend.test.cjs；部署成功以 Sites 返回的 succeeded 状态和实际 URL 为证据，访问边界与仓库状态见 DEPLOYMENT.md。

最可能的问题：静态站点没有 FastAPI API，必须主动进入浏览器合成演示；本地接口登录只能在本地服务页面使用。演示站点已开放匿名访问，仅展示合成数据；GitHub 源码仓库仍为私有，源码访问需要授权账号。

访问调整（2026-11-20）：演示站点权限由仅本人访问改为 public；使用不携带 Cookie 或 Authorization 的全新 HTTP 客户端验证首页、app.js、styles.css，三个资源均为 HTTP 200 且无重定向，证据见 results/access.json。应用代码和发布资产没有变化，无需重跑业务回归。
