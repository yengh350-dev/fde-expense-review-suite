# 报销审核与跨部门协作 · FDE 九阶段作品集

澄岳研究院原创合成案例。先核实报销返工、制度版本与交接问题，再构建可追溯的只读预检查。

本次27项任务已逐项获平台评分通过、九阶段均导出原始报告，见[评分汇总](docs/九阶段完成记录.md)。但平台刷新后计数归零、单独保存也未能保留记录；此保存异常尚未解决，不能声称当前服务器进度仍为27/27。详见[复现与证据](docs/平台保存异常.md)。仓库完整保留填写内容、评分、参考答案、评语与验证资产。

## 阅读入口

- [调研文档总入口](docs/README.md)、[交付清单逐项验收](docs/交付清单与验收.md)。
- [业务挖掘](docs/业务挖掘.md)、[现场调研分析](docs/现场调研分析.md)。
- **36组实际问答、72条消息、6个角色**：[访谈MD](docs/访谈记录.md)／[JSON](docs/访谈记录.json)／[CSV](docs/访谈记录.csv)。前27组为发现与补证、后9组为评审和事件情境，重复主题明确标记，不用消息数充当访谈次数。
- [项目原有资料四份](docs/原始资料/README.md)：research-01—04分别提供HTML原始正文与MD转写，保留合并下载原件和片段哈希。
- [依据原始资料与访谈重建的现状流程图](docs/现状流程图.md)：14节点、16连线；[SVG](docs/diagrams/现状流程图.svg)、[PNG](docs/diagrams/现状流程图.png)、[Mermaid](docs/diagrams/现状流程图.mmd)、JSON与节点/连线证据CSV。规则和归纳分开标记，不把新方案画成既有流程。
- [首份平台业务发现报告](docs/01-业务需求发现报告.md)：原样导出的 Markdown，按要求置于 `docs/`。
- [九阶段评分、标准参考答案与评语](docs/九阶段完成记录.md)、[交付文件哈希清单](results/artifact-manifest.json)。
- [六角色访谈逐字记录](evidence/访谈逐字记录.md)、[四份案例资料](evidence/澄岳研究院-差旅报销的漫长旅程-四份可核对资料.html)。
- [需求追溯矩阵](docs/需求追溯矩阵.csv)、[现状流程](docs/现状流程.md)、[架构与权限](docs/架构与权限.md)。
- [证据缺口](docs/证据缺口清单.md)、[工程依据](evidence/行业依据.md)。
- [实际测试与回滚证据](results/verification.json)、[异常输出](results/exception-audit-examples.json)、[ROI情景](results/roi-scenarios.json)。
- [确认访谈、三方评审与事件纪要](evidence/确认访谈与会议纪要.md)、[平台完整72条对话原始JSON](evidence/平台完整访谈报告.json)。
- [运行手册与交接清单](docs/运行手册与交接清单.md)、[30/60/90天计划](docs/30-60-90天运营计划.md)。

## 阶段产物

|阶段|内容|
|---|---|
|01|[业务机会、基线、决策链](stages/01-业务挖掘.md)|
|02|[访谈、流程、四来源收敛](stages/02-现场调研.md)|
|03|[需求、边界、验收](stages/03-需求定义.md)|
|04|[方案比较、权限、报价与ROI](stages/04-方案设计.md)|
|05|[契约、原型、异常与审计](stages/05-构建集成.md)|
|06|[评估集合、执行、回归](stages/06-测试评估.md)|
|07|[受控试点、UAT情境评审与价值决定](stages/07-客户试点.md)|
|08|[三方NO-GO、回滚、运维交接](stages/08-上线交接.md)|
|09|[运营、事件闭环、下一轮发现](stages/09-运营迭代.md)|

## 运行

Python 3 标准库即可，无第三方依赖，无网络请求。

```sh
python3 verify.py
python3 src/expense_review.py data/synthetic-normal.json \
  --identity data/synthetic-identity.json \
  --db /tmp/expense-training.sqlite \
  --now 2026-11-05T06:00:00Z
```

验证执行23项测试并重复3轮；另外投放冲突版本、实际回退快照并验证恢复。测试夹具和身份均显式标为合成替身。构建与输入哈希见 `results/verification.json`。

当前构建为 `expense-precheck-1.0.1`。根据审核员情境反馈，缺签核改为逐项列出 `confirmed_by`、`signoff_ref`，并复测。另可执行 `python3 incident_drill.py` 复现过期来源的停止、回退与恢复；恢复不把补交状态变为已复核。

调研材料可独立核验：`python3 scripts/validate_research_docs.py`，结果保存在[文档核验记录](results/research-document-validation.json)。`scripts/build_research_docs.py`使用Python标准库从原始报告重新生成访谈三格式、四份资料、证据表和SVG/Mermaid；PNG为SVG的已附渲染预览，源图与预览哈希单独核对。

## 许可与来源

原创代码、分析与图形采用 [MIT License](LICENSE)。[NOTICE](NOTICE.md)单列平台参考产品、课件、原始导出和引用材料的来源；本仓库不改变这些源材料的许可状态。

## 平台参考产品

[platform-demo](platform-demo/README.md) 为平台下载原件，含独立网页产品、Node测试、九阶段合成示范与参考交付，未替换成本项目自写原型。平台内部8/8例重复5轮，下载源码另经2项顶层测试；一条在线模式草稿的界面证据见[平台模型运行](evidence/平台模型运行.md)。平台参考ROI与业务快照均为其自带假设，不是本项目实测。

```sh
cd platform-demo
node --test demo.test.mjs
node server.mjs
# 浏览器访问 http://127.0.0.1:4180
```

## 完成与证据边界

35/36项角色事实已采集。出纳统计样本经多次追问仍未提供，保留待补；不编造数字。平台评分代表训练任务理解评审，不是客户授权、真实UAT或生产上线。

本地原型无模型调用、无真实ERP/SSO连接、无审批、付款或业务系统写入。全部输出仍需人工确认。原始50单台账、CSV、制度原文及正式权限待补，生产上线保持阻断；情景ROI不能当实际收益。

确认性情境评审中，业务顾明岚、技术秦芮、风险傅景分别表达生产NO-GO；实际独立用户操作和正式签收仍待真实项目执行。当前集团模块没有独立客户会议入口，采用已有角色对话并完整记录通道差异。

原链接练习不存在。当前工作记录为“专题练习2”，ID：`dad57312-0ed3-4611-b35b-028d92f3d759`。用户明确指定的模块为“报销审核与跨部门协作”。
