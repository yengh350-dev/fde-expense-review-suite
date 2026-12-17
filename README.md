# 澄岳研究院 · 报销审核与跨部门协作

**[报销审核系统 · 在线入口](https://expense-review-agent-yengh350.yengh350.chatgpt.site/)**

使用管理员开通的用户名和密码登录。首次使用时，可用管理员提供的一次性激活码设置密码。

[系统页面](#系统页面) · [报销流程](#报销流程) · [超限案例](#超限案例) · [权限与部署](#权限与部署) · [FDE 案例与交付资料](#fde-案例与交付资料)

## 报销审核工作台

现行系统位于 [`agent/production/`](agent/production/README.md)，支持按部门分配角色、维护费用分类与规则、提交单据和票据、自动预检、人工审核、审计和导出台账。独立部署可选用 Ollama 生成复核建议。新部署从空白业务数据开始，想试流程可在 `agent/production/` 执行 `npm ci` 和 `npm run demo`，加载五笔隔离的合成单据。

- [查看查重、风险排序和模型复核说明](agent/production/README.md#票据查重与复核顺序)
- [查看同课程项目对标记录](docs/课程项目对标与改进.md)
- [查看 1.1.0 复测和本地模型调用记录](docs/报销工作台复测.md)

## 系统页面

页面截图来自本地运行的现行系统。人名、金额、项目和票据均为文档示例，截图用的临时数据与公开实例隔离。

[![登录页，左侧为财务票据整理场景，右侧为用户名密码登录和首次激活入口](docs/visuals/workspace-login.webp)](docs/visuals/workspace-login.webp)

登录页提供用户名密码登录与首次账号激活。

<details>
<summary>员工填单与个人报销（2 张）</summary>

![我的报销列表，可按状态、分类和日期筛选本人的单据](docs/visuals/workspace-employee-list.webp)

员工可在「我的报销」查看草稿、待审和已处理单据，并导出当前筛选范围内的台账。

![报销编辑页，显示费用分类、费用日期、人民币金额、项目、商户与票据编号字段](docs/visuals/workspace-claim-editor.webp)

保存草稿后可上传票据并提交审核，已退回的单据可补充后重提。

</details>

<details>
<summary>部门审核与费用总览（2 张）</summary>

![部门审核待办，显示本部门两笔待审核报销](docs/visuals/workspace-review-queue.webp)

审核员从部门队列进入单据详情，查看票据及预检结果。

![报销总览，按审核状态和一级类目汇总单据笔数与金额](docs/visuals/workspace-overview.webp)

总览按当前角色的权限汇总金额，可按费用日期筛选。

</details>

<details>
<summary>分类、成员与审计管理（3 张）</summary>

![费用分类页，含一级类目、明细类目、单笔限额和必传票据规则](docs/visuals/workspace-categories.webp)

管理员可为各明细分类设置启用状态、单笔限额和票据要求。

![成员权限页，展示部门、角色、激活状态和账号管理入口](docs/visuals/workspace-members.webp)

管理员可按部门与角色开通账号，成员收到一次性激活码后自行设置密码。

![审计记录节选，展示发生时间、动作、操作人索引、业务编号和前后状态](docs/visuals/workspace-audit.webp)

审计记录按时间列出操作与状态变化，上图为列表节选。

</details>

## 报销流程

![报销流程图，展示草稿、规则预检、待审核、人工决定，以及阻断、撤回和退回重提](docs/visuals/flow-claim-lifecycle.png)

![预检规则图，展示附件和日期的提交拦截，以及分类限额和票据去重的人工核对提示](docs/visuals/design-precheck-rules.png)

## 超限案例

工程运营部提交一笔 ¥328.00 的市内交通费。系统按当前分类的 ¥300.00 单笔限额标记「请核对」，报销单进入部门审核队列。审核员核对票据和用途后，若选择通过，须填写原因。

![超限案例图，展示 328 元申报、300 元分类限额、28 元超额及部门复核步骤](docs/visuals/case-over-limit.png)

[![实际单据详情，展示已上传的示例票据、分类限额提示和人工审核表单](docs/visuals/workspace-review-detail.webp)](docs/visuals/workspace-review-detail.webp)

## 权限与部署

![系统设计图，展示员工、审核员、管理员、审计员的权限，以及 Sites 和独立部署的存储方式](docs/visuals/design-role-storage.png)

系统支持 Sites 托管，也可使用 Node.js 24 或 Docker 独立部署。独立部署将 SQLite 数据库和票据写入持久卷。构建和配置见[独立部署说明](agent/production/README.md#独立部署)。

## FDE 案例与交付资料

| 入口 | 内容 |
| --- | --- |
| [九阶段案例与证据](case-study/README.md) | 业务基线、36 组访谈、需求追溯、确定性原型、测试、回滚和交接 |
| [企业报价与 ROI 测算](docs/企业报价包/README.md) | 项目一页纸、六项课件练习、正式报价样稿、谈判底线与复算脚本 |
| [历史 MVP 与验收记录](agent/README.md) | 原 FastAPI 合成演示源码、接口契约和复测证据 |

## 怎样连起来

九阶段案例记录业务需求、设计和验收过程。独立工作台将其中的报销预检和人工审核落实为可操作的工作流。报价以原 MVP 为基础，估算单项目组的内网交付、数据准备与年服务，模型选项单独测算。

在 `agent/production/` 依次执行 `npm ci`、`npm test` 和 `npm run build` 可验证现行工作流并构建应用。在 `case-study/` 执行 `python3 verify.py` 可复查案例。在仓库根目录执行 `python3 scripts/build_pricing.py --check` 可复算报价。

## 历史 MVP 复测

2026 年 11 月 26 日在全新 Python 3.12 环境运行 MVP 后端集成测试，79 项全部通过，0 失败、0 跳过。前端 6 项复测通过，原始需求来源校验通过。复测使用合成数据和本地临时数据库。执行命令、依赖版本、逐项结果和 1 条 Starlette 弃用警告见[后端复测记录](results/agent-backend-rerun.json)。

使用原始启动脚本完成了本地 HTTP 走查，员工预检查后由审核员确认意见，读回结果仍保留原单据状态。报价包复算和演示静态构建同时通过。见[交付走查记录](results/delivery-smoke.json)。

## 来源与交付状态

| 目录 | 源仓库 | 已同步的源提交 |
| --- | --- | --- |
| [`case-study/`](case-study/) | `fde-expense-collaboration` | `5e625bfdf9c6f8018119a99311f2d1b6f751e6aa` |
| [`agent/`](agent/) | `expense-review-agent` | `7cfa561748777717fbfa9fcee127fa8900a64e9d` |

原许可、第三方材料归属和各阶段验证口径见[案例来源声明](case-study/NOTICE.md)和 [MVP 来源声明](agent/NOTICE.md)。当前和历史发布记录见[部署说明](agent/DEPLOYMENT.md)。

九阶段案例和报价使用合成训练资料。现行工作台从空库开始，真实数据授权与组织验收由使用方负责。
