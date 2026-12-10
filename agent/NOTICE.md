# 来源与边界

本项目“报销审核协作智能体”依据原 `fde-expense-collaboration` 仓库中[固定提交的业务需求](https://github.com/yengh350-dev/fde-expense-review-suite/commit/5e625bfdf9c6f8018119a99311f2d1b6f751e6aa)重新实现。该案例现收录于[九阶段案例与证据](../case-study/README.md)。

保留其 MIT 许可和署名 `yengh350-dev`。原始架构、需求定义、方案及 NOTICE 原文归档于 source-reference，来源 Git blob 身份在 PROVENANCE.yaml，可通过 scripts/verify_source.py 核验。

原仓库 platform-demo 来自第三方训练平台，不属于源项目自写原型。本项目未复制其 JavaScript 业务实现或平台证据，仅沿用青绿工作台视觉颜色及任务组织习惯。平台资料的权利状态仍以 source-reference/NOTICE.md 为准。

所有演示人物、单据、制度、签核、项目、运行记录均为合成。当前没有真实 ERP、SSO、发票验真、正式审批、实际付款或客户 UAT。人工确认仅记录对预检查意见的认可或退回，不能用于报销授权。知识检索为可复现关键词检索与来源引用，解释为确定性模板，不声称发生 LLM 调用或语义向量检索。

FastAPI 错误封装参考 [官方错误处理文档](https://fastapi.tiangolo.com/tutorial/handling-errors/)；SQLite 事务使用 [Python 3.12 官方接口](https://docs.python.org/3.12/library/sqlite3.html)。这些链接仅说明工程依据，不是客户制度依据。

部署按用户选择分开交付：托管站点仅含浏览器合成演示前端，FastAPI 后端在本地运行。站点上线不代表后端或生产业务系统上线。
