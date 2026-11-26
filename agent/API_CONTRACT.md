# 接口契约

所有接口路径 /api；成功 error={code:"",msg:""}；失败 data=null。结果始终含 approved=false,human_required=true,business_write_performed=false。

服务端使用 bearer 会话。POST /api/auth/login {username,password} → {token,user:{subject,username,name,role,projects}}。GET /api/session → user。POST 请求 Pydantic extra=forbid。

GET /api/health → {title,mode,model_enabled,source_commit}；不含密钥和身份配置。

GET /api/cases → 数组 [{id,title,employee,project,amount_cents,observed_state,scenario,synced_at}]；仅返回可访问样本。员工只能本人；审核员授权项目；出纳仅可信 reviewed；admin/technician/lead 不读单据；auditor 无单据正文。

POST /api/prechecks {case_id,request_id,action:"precheck"} → 运行结果 {id,case_id,code,explanation,owner,missing,source_refs,steps,observed_state,handoff_eligible,duplicate,approved,human_required,business_write_performed,evaluated_at,confirmation:null|{by,decision,note,at}}。steps 数组 [{name,state,detail}]。只有 employee/reviewer 可执行。所有数据由服务端可信 fixture 构建，客户端不可提供 snapshot/identity/时效阈值。

POST /api/prechecks/{id}/confirm {decision:"acknowledge"|"return",note} → 同运行结果。仅授权 reviewer，可对当前仍有效且原结果正常的预检查确认；拒绝自审，重复相同确认返回原记录，不同确认冲突。仅记录意见，不改原业务状态、不伪造 reviewed。note 上限 300 字。

GET /api/knowledge?q=关键词 → 数组 [{id,title,text,version,effective,source_id,score}]。只返回授权条款。GET /api/knowledge/graph → {nodes:[{id,label,type}],edges:[{from,to,label}]}，同样依授权项目过滤。

GET /api/audit → 数组 [{at,actor_hash,action,run_id,code}]，仅 admin/auditor/technician 可读，始终脱敏。

GET /api/prechecks/{id} → 当前身份可访问运行；重新检查源时效、授权和规则。

来源指纹绑定完整服务端快照；同键重放或查询时，若来源改变但规则仍正常，返回安全的 SOURCE_CHANGED 业务阻断，清除旧确认和交接标记；人工确认返回 409。若当前来源已过期或制度冲突，优先显示该实际风险。重新检查必须使用新幂等键。

UI 使用同源相对 /api，token 仅保存在内存；退出即清除。静态部署只能显式进入“浏览器合成演示”，不得静默把 API 失败替换成模拟成功。

运行配置由 config.yaml 定义：app、security(session_secret_env,ttl_seconds,login_max_attempts,login_window_seconds)、rules(max_age_seconds)、storage(database)、model(enabled,endpoint_env,key_env,name_env,timeout_seconds)、users 列表（密码环境变量引用）、fixtures。模型默认关闭，模型解释接口若实现只接收 run_id，不能任意输入或发起工具调用。

数据文件采用带注释 YAML。时间夹具用 offset_seconds 在加载时生成，避免演示数据因日历日期过期；真实时间仍由服务端获取，客户端不接受 now。config fixtures 为约束内的服务端合成数据，不能冒充真实签核。
