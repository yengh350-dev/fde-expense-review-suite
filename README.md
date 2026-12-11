# 澄岳研究院 · 报销审核与跨部门协作

**[报销审核系统 · 在线入口](https://expense-review-agent-yengh350.yengh350.chatgpt.site/)**

任何人都可以打开登录页。使用管理员开通的账号登录后，即可进入工作台。

项目包含报销审核工作台、FDE 九阶段训练案例及首期实施报价与 ROI 测算。

| 入口 | 内容 |
| --- | --- |
| [九阶段案例与证据](case-study/README.md) | 业务基线、36 组访谈、需求追溯、确定性原型、测试、回滚和交接 |
| [报销审核工作台](agent/production/README.md) | 登录与部门权限、费用分类、单据附件、规则预检、人工审核和持久化审计 |
| [历史 MVP](agent/README.md) | 原 FastAPI 合成演示及回归记录 |
| [企业报价与 ROI 测算](docs/企业报价包/README.md) | 项目一页纸、六项课件练习、正式报价样稿、谈判底线与复算脚本 |

## 怎样连起来

九阶段案例确定问题和边界。协作智能体把同类需求扩展成可操作的演示，保留原型的业务约束。报价以复用现有 MVP 为前提，估算单项目组的内网交付、数据准备与年服务。当前推荐确定性规则和人工交接，模型选项单独测算。

在 `agent/production/` 执行 `npm test` 可复查现行工作流。在 `case-study/` 执行 `python3 verify.py` 可复查原型。在仓库根目录执行 `python3 scripts/build_pricing.py --check` 可复算报价。

## 合并后复测

2026 年 11 月 26 日在全新 Python 3.12 环境运行 MVP 后端集成测试，79 项全部通过，0 失败、0 跳过。前端 6 项复测通过，原始需求来源校验通过。复测使用合成数据和本地临时数据库。执行命令、依赖版本、逐项结果和 1 条 Starlette 弃用警告见[后端复测记录](results/agent-backend-rerun.json)。

使用原始启动脚本完成了本地 HTTP 走查，员工预检查后由审核员确认意见，读回结果仍保留原单据状态。报价包复算和演示静态构建同时通过。见[交付走查记录](results/delivery-smoke.json)。

## 来源与交付状态

| 目录 | 源仓库 | 已同步的源提交 |
| --- | --- | --- |
| [`case-study/`](case-study/) | `fde-expense-collaboration` | `5e625bfdf9c6f8018119a99311f2d1b6f751e6aa` |
| [`agent/`](agent/) | `expense-review-agent` | `7cfa561748777717fbfa9fcee127fa8900a64e9d` |

原许可、第三方材料归属和各阶段验证口径见[案例来源声明](case-study/NOTICE.md)和 [MVP 来源声明](agent/NOTICE.md)。当前和历史发布记录见[部署说明](agent/DEPLOYMENT.md)。

九阶段案例和报价使用合成训练资料。现行工作台从空库开始，真实数据授权与组织验收由使用方负责。
