# 澄岳研究院 · 报销审核与跨部门协作

**[打开线上报销审核工作台](https://expense-review-agent-yengh350.yengh350.chatgpt.site/)** · 无需登录，打开即进入合成数据演示。

一个完整的 FDE 合成案例，覆盖业务发现、只读预检查原型、协作智能体 MVP，以及首期实施与运营的报价和 ROI 决策。

| 入口 | 内容 |
| --- | --- |
| [九阶段案例与证据](case-study/README.md) | 业务基线、36 组访谈、需求追溯、确定性原型、测试、回滚和交接 |
| [报销审核协作智能体 MVP](agent/README.md) | FastAPI、本地认证与角色授权、预检查、条款依据、人工意见和脱敏审计 |
| [企业报价与 ROI 测算](docs/企业报价包/README.md) | 项目一页纸、六项课件练习、正式报价样稿、谈判底线与复算脚本 |

## 怎样连起来

九阶段案例确定问题和边界。协作智能体把同类需求扩展成可操作的演示，保留原型的业务约束。报价以复用现有 MVP 为前提，估算单项目组的内网交付、数据准备与年服务。当前推荐确定性规则和人工交接，模型选项单独测算。

两套实现保留各自的运行目录与依赖。进入 `case-study/` 可运行 `python3 verify.py`。进入 `agent/` 按其 README 安装依赖并启动本地服务。报价包在仓库根目录执行 `python3 scripts/build_pricing.py --check`。

## 合并后复测

2026 年 11 月 26 日在全新 Python 3.12 环境运行 MVP 后端集成测试，79 项全部通过，0 失败、0 跳过。前端 6 项复测通过，原始需求来源校验通过。复测使用合成数据和本地临时数据库。执行命令、依赖版本、逐项结果和 1 条 Starlette 弃用警告见[后端复测记录](results/agent-backend-rerun.json)。

使用原始启动脚本完成了本地 HTTP 走查，员工预检查后由审核员确认意见，读回结果仍保留原单据状态。报价包复算和演示静态构建同时通过。见[交付走查记录](results/delivery-smoke.json)。

## 来源与交付状态

| 目录 | 源仓库 | 已同步的源提交 |
| --- | --- | --- |
| [`case-study/`](case-study/) | `fde-expense-collaboration` | `5e625bfdf9c6f8018119a99311f2d1b6f751e6aa` |
| [`agent/`](agent/) | `expense-review-agent` | `7cfa561748777717fbfa9fcee127fa8900a64e9d` |

原许可、第三方材料归属和各阶段验证口径见[案例来源声明](case-study/NOTICE.md)和 [MVP 来源声明](agent/NOTICE.md)。静态演示部署记录见 [MVP 部署说明](agent/DEPLOYMENT.md)。

案例和演示均使用合成数据。真实数据授权、正式 UAT、预算审批和生产上线仍待客户完成。报价和 ROI 属于训练测算。
