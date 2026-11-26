# 报销审核协作智能体

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

依据用户指定仓库：员工检查本人差旅资料，审核员核对获授权单据，出纳查看具可信演示复核的交接，制度审计与技术人员查看获授权知识及脱敏审计。

## Product Purpose

将一组境内普通差旅的合成样例作只读预检查，显示缺项、原因、责任人和依据，支持对预检查意见具名确认。

## Operating Context

用户已选择静态合成演示前端上线，FastAPI 后端本地运行。原仓库为训练案例，真实 ERP、SSO、付款、制度签收和客户 UAT 均未接入。

## Capabilities and Constraints

FastAPI、SQLite、原生网页。身份由服务端配置，权限校验先于来源返回。金额以整数分核对，冲突与过期停止，人工意见不产生业务审批。代码逐行中文注释、函数中文 docstring、config.yaml 集中配置，密钥仅环境变量。

## Evidence on Hand

source-reference 保存需求、架构与权限、方案及来源说明，固定提交 5e625bfdf9c6f8018119a99311f2d1b6f751e6aa。无真实业务收益或生产验收证据。

## Product Principles

- 保留可核对的来源与版本。
- 缺依据或无权限时停止。
- 区分合成演示、预检查意见与正式审批。
- 不把模型解释当作制度或权限。

## Brand Commitments

中文标题“报销审核协作智能体”。本次界面延续源仓库 platform-demo/style.css 中的青绿工作台、白色内容区域和中文业务术语；这是对既有界面的实现延伸，未指定新的品牌方向。
