# 报销审核协作智能体 · 部署与归档

**[打开线上报销审核工作台](https://expense-review-agent-yengh350.yengh350.chatgpt.site)** · 无需登录，打开即进入合成数据演示。

2026-12-10 发布了直达审核员工作台的第 2 版，来源提交为 `aa6394cf6964d78314cb97bac54e1cd96c371e11`。初次部署记录见 results/deployment.json。

初次部署的来源提交为 `5a98776e0ac9f76f619c4152b2481c9fd7effd92`；本页与部署结果是在发布后补充的归档证据，不改变已发布静态资产。

用户已选择：线上只放合成数据演示前端，FastAPI 后端本地运行。2026-11-20 已按用户要求将演示站点设为 public，任何持有链接的人都可直接打开，无需 ChatGPT 登录。所有演示运算和记录只在浏览器内存运行，刷新清空。

线上没有真实 ERP、SSO、审批、付款、模型调用或云端 FastAPI。需要真实本地接口时按 README 启动并访问本机地址，使用终端生成的临时账号口令登录。

## GitHub 归档

- 账户：yengh350-dev。
- 仓库：[fde-expense-review-suite](../README.md)。原 `expense-review-agent` 的文件和提交历史已并入主仓库。
- 中文标题：报销审核协作智能体。
- 中文说明：报销审核与跨部门协作的合成数据 MVP，包含 FastAPI 本地后端、预检查 Harness、可引用知识、人工意见与脱敏审计；线上仅演示前端。
- README、项目提示词、阶段交付、源码、验证证据及本页演示网址一并归档。

主仓库的 README 和 About 区域均包含线上演示入口。初次发布时，源码、中文说明、提示词和验证证据曾归档在原仓库的 `main` 分支，归档范围包含演示所需的源码和文档。

没有向原仓库或他人仓库创建 Issue、PR 或写入文件。

免登录访问已用全新 HTTP 客户端验证：首页和两个静态资源均返回 HTTP 200，无 Cookie、Authorization 或重定向。实际证据见 results/access.json；历史发布记录中的 owner_private 描述的是初次发布时状态，当前访问模式以本次记录为准。
