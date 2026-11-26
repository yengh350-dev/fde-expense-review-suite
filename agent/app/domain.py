"""可信合成数据、确定性规则和可引用知识检索。""" # 解释不能改变安全规则。
import copy # 防止检查过程修改来源。
import hashlib # 可信签核绑定获签业务快照摘要。
import json # 采用确定性规范JSON计算签核摘要。
import re # 使用可复现中文关键词拆分。
import uuid # 为每次预检查生成不可预测标识。
from datetime import datetime, timedelta, timezone # 全部时间使用带时区的服务端时间。


def utc_now(): # 统一取得可信服务端当前时间。
    """入参：无；出参：UTC时间；失败：系统时钟不可用时抛出异常。""" # 中文函数契约。
    return datetime.now(timezone.utc) # 客户端不能覆盖时钟。


def iso_time(value): # 统一时间序列化格式。
    """入参：带时区datetime；出参：UTC ISO字符串；失败：非法对象抛异常。""" # 中文函数契约。
    return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z") # 输出明确时区。


def parse_time(value): # 校验来源时间并标准化。
    """入参：ISO时间字符串；出参：UTC时间；失败：缺时区或格式错误抛ValueError。""" # 中文函数契约。
    if not isinstance(value, str): # 来源不能以错误类型混过时间检查。
        raise ValueError("时间必须为字符串") # 由规则层统一阻断。
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00")) # 接受标准ISO表达。
    if parsed.tzinfo is None: # 无时区会造成制度和事件先后歧义。
        raise ValueError("时间必须带时区") # 禁止静默猜测时区。
    return parsed.astimezone(timezone.utc) # 等价时区归一后再比较。


class Engine: # 顺序执行可追踪的Harness规则层。
    """服务端可信配置构造夹具、签核登记及确定性规则。""" # 不是第三方智能体框架。

    def __init__(self, settings): # 初始化仅执行一次。
        """入参：可信配置字典；出参：规则对象；失败：非法配置抛异常并阻止启动。""" # 中文函数契约。
        self.settings = settings # 只读使用服务端配置。
        self.cases = {} # 来源只存在服务端，不接受前端上传替换。
        self.signoffs = {} # 可信签核登记独立于可变单据字段。
        self.policy = copy.deepcopy(settings["trusted_policy"]) # 可信制度登记统一来自受控配置，不能从请求上传。
        started = utc_now() # 每次启动重新生成相对时间夹具。
        for spec in settings["fixtures"]: # 仅从受控配置构造样本。
            identifier = spec["id"] # 单据对外使用不敏感演示标识。
            project = spec.get("project", "PRJ001") # 项目身份来自服务端配置。
            scenario = spec["scenario"] # 控制合成异常路径。
            source = { # 固定来源契约，不能携带真实附件。
                "id": identifier, "bill_id": f"SYNTHETIC-{identifier}", "title": spec["title"], # 明确合成单据主键和标题。
                "employee": spec.get("employee", "EMP001"), "project_code": project, "scenario": scenario, # 服务端确定归属。
                "source_id": f"SYNTHETIC-ERP-{identifier}", "version": "demo-v1", # 来源和版本可追溯。
                "synced_at": iso_time(started + timedelta(seconds=spec.get("offset_seconds", -60))), # 避免写死演示同步日期。
                "amount_cents": 128000, "allocations": [{"project": project, "cents": 128000}], # 金额始终整数分。
                "documents": ["invoice", "travel_application"], "policies": [copy.deepcopy(self.policy)], # 附件仅列类型，不保存原件。
                "events": [{"id": f"EV-{identifier}", "state": "supplemented", "at": iso_time(started - timedelta(seconds=120)), "source_id": f"SYNTHETIC-ERP-{identifier}"}], # 补交不等于复核。
            } # 完成基础合成单据。
            if scenario == "missing": # 缺件必须停止，不让解释层补造附件。
                source["documents"] = ["invoice"] # 明确缺少出差申请。
            elif scenario == "allocation": # 跨项目即使合计相等仍要转人工。
                source["allocations"] = [{"project": project, "cents": 64000}, {"project": "PRJ002", "cents": 64000}] # 禁止自动重分配。
            elif scenario == "policy": # 双制度冲突不允许自选。
                source["policies"].append(dict(self.policy, version="untrusted-v2")) # 加入冲突演示依据。
            elif scenario in {"reviewed", "forged"}: # 对比真实登记和伪造字符串。
                event = source["events"][0] # 保留同一事件的可追溯标识。
                event.update(state="reviewed", confirmed_by="REV-DEMO-TRUSTED", signoff_ref=f"SIGNOFF-{identifier}") # 字段本身不足以证明可信。
                if scenario == "reviewed": # 仅受控合成夹具生成可信登记。
                    self.signoffs[event["signoff_ref"]] = self.signoff_fingerprint(source, event) # 可信登记绑定获签快照和完整签核事件，不能仅绑定引用字符串。
            self.cases[identifier] = source # 将可信来源放入服务端内存。

    def signoff_fingerprint(self, source, event): # 获签业务内容任何变化都必须重新取得签核。
        """入参：服务端单据和完整签核事件；出参：确定性SHA256摘要；失败：缺字段或非JSON内容抛异常并阻断签核。""" # 中文函数契约。
        fields = ("bill_id", "project_code", "employee", "amount_cents", "allocations", "documents", "policies", "source_id", "version") # 绑定业务归属、金额、附件、制度及来源版本，不绑定同步刷新时间。
        payload = {"snapshot": {field: source[field] for field in fields}, "event": event} # 事件完整内容包括人、时间、引用和来源，不能被复用到另一版本。
        encoded = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False).encode("utf-8") # 字典顺序差异不改变摘要，非有限金额拒绝序列化。
        return hashlib.sha256(encoded).hexdigest() # 只有服务器登记的摘要相符才能认可可信演示签核。

    def trusted_review(self, source): # 仅内部登记能使出纳看到交接。
        """入参：服务端单据；出参：是否有有效可信复核；失败：畸形或无签核返回False。""" # 中文函数契约。
        try: # 任何签核解析错误都不能放行出纳。
            events = source["events"] # 读取服务端来源事件。
            latest = max(events, key=lambda event: parse_time(event["at"])) # 使用标准时间选最新事件。
            signoff = self.signoffs.get(latest.get("signoff_ref")) # 不能相信客户端或来源的任意字符串。
            expected = self.signoff_fingerprint(source, latest) # 校验获签快照和完整事件，金额、员工和版本变化后签核立即失效。
            return latest.get("state") == "reviewed" and signoff == expected # 补交和初审绝不视为复核。
        except (KeyError, TypeError, ValueError, AttributeError): # 畸形事件统一关闭权限。
            return False # 缺依据不能放行。

    def can_read(self, user, source): # 所有正文返回前统一校验。
        """入参：可信用户与单据；出参：正文读取布尔值；失败：缺授权返回False。""" # 中文函数契约。
        if source.get("project_code") not in user.get("projects", []): # 项目权限优先于来源和业务输出。
            return False # 不泄露跨项目内容。
        role = user.get("role") # 角色仅来自服务器认证结果。
        if role == "employee": # 同项目也不能查看其他员工。
            return source.get("employee") == user.get("subject") # 强制本人边界。
        if role == "reviewer": # 审核员仍被项目边界限制。
            return True # 已通过项目授权。
        if role == "cashier": # 出纳只能看可信复核交接。
            return self.trusted_review(source) # 不让伪签核产生业务移交。
        return False # 技术管理、牵头、审计均不读取正文。

    def require_case(self, user, case_id, precheck=False): # 统一以不可区分错误拒绝不存在或未授权对象。
        """入参：用户、单据ID、是否预检查；出参：授权单据；失败：抛PermissionError。""" # 中文函数契约。
        source = self.cases.get(case_id) # 查询只使用受控标识。
        if not source or not self.can_read(user, source): # 不存在与越权使用相同结果以降低枚举。
            raise PermissionError("无权访问该合成单据") # 返回前不暴露来源。
        if precheck and user["role"] not in {"employee", "reviewer"}: # 管理、审计和出纳不能代替业务预检查。
            raise PermissionError("当前角色不能执行预检查") # 明确角色职责边界。
        return source # 后续步骤只处理已授权来源。

    def case_summaries(self, user): # 返回最少字段的可见样本。
        """入参：可信用户；出参：授权样本摘要列表；失败：无权限返回空列表。""" # 中文函数契约。
        output = [] # 不返回未授权来源的数量和标识。
        for source in self.cases.values(): # 逐条校验本人、项目和签核。
            if not self.can_read(user, source): # 权限过滤必须先于输出构造。
                continue # 跳过无权单据。
            latest = max(source["events"], key=lambda event: parse_time(event["at"])) # 合成来源构造时已保证事件基础结构。
            output.append({"id": source["id"], "title": source["title"], "employee": source["employee"], "project": source["project_code"], "amount_cents": source["amount_cents"], "observed_state": latest["state"], "scenario": source["scenario"], "synced_at": source["synced_at"]}) # 不输出完整单据或附件。
        return output # 无权限角色得到空列表。

    def evaluate(self, source, user): # 顺序执行身份、来源、规则与解释。
        """入参：服务端来源、可信用户；出参：固定安全标记的运行结果；失败：畸形数据转人工阻断。""" # 中文函数契约。
        now = utc_now() # 重放也重新读取服务端时钟。
        steps = [{"name": "身份与项目授权", "state": "passed", "detail": "服务端身份已校验，正文权限已确认"}] # 权限校验发生在调用前。
        out = {"id": str(uuid.uuid4()), "case_id": source["id"], "code": "READY_FOR_HUMAN_REVIEW", "explanation": "字段预检查完成，仍需人工确认意见；不代表报销通过或付款。", "owner": "唐映秋", "missing": [], "source_refs": [], "steps": steps, "observed_state": "unknown", "handoff_eligible": False, "duplicate": False, "approved": False, "human_required": True, "business_write_performed": False, "evaluated_at": iso_time(now), "confirmation": None} # 所有路径固定不审批、不付款。
        def stop(code, detail, owner="唐映秋", missing=None): # 单次检查内部统一失败出口。
            """入参：阻断码、原因、责任人和缺项；出参：阻断结果；失败：不继续执行后续规则。""" # 中文函数契约。
            out.update(code=code, explanation=detail, owner=owner, missing=missing or []) # 具名转人工且保留原因。
            steps.append({"name": "安全阻断", "state": "blocked", "detail": detail}) # 记录可追踪停止位置。
            return out # 后续解释不能更改阻断结果。
        required = ("bill_id", "employee", "project_code", "source_id", "version", "synced_at", "amount_cents", "allocations", "documents", "events", "policies") # 完整来源契约。
        missing = [field for field in required if field not in source or source[field] in (None, "")] # 缺字段不猜补。
        if missing: # 缺依据必须停止。
            return stop("MISSING_DATA", "来源字段不完整，交唐映秋核对。", missing=missing) # 避免产生无依据建议。
        out["source_refs"] = [{"source_id": source["source_id"], "version": source["version"], "field": field} for field in ("project_code", "documents", "events", "policies")] # 仅在授权后输出引用。
        steps.append({"name": "读取合成快照", "state": "passed", "detail": "仅使用服务器内置合成来源；未连接ERP"}) # 清楚标注来源边界。
        try: # 所有来源类型和时间异常均转人工。
            age = (now - parse_time(source["synced_at"])).total_seconds() # 用受控当前时间计算陈旧程度。
            if age < 0 or age > self.settings["rules"]["max_age_seconds"]: # 未来数据同样不可信。
                return stop("STALE_SOURCE", "来源过期或同步时间在未来，请秦芮核对刷新。", "秦芮") # 过期不能使用缓存放行。
            steps.append({"name": "来源时效", "state": "passed", "detail": "同步时间位于服务端配置窗口内"}) # 客户端无权放宽窗口。
            policies = source["policies"] # 取得候选制度依据。
            if not isinstance(policies, list) or len(policies) != 1 or policies[0] != self.policy or parse_time(self.policy["effective"]) > now: # 必须匹配可信登记而非仅字段齐全。
                return stop("POLICY_CONFLICT", "制度依据与服务器可信演示版本不唯一或不一致，请傅景确认。", "傅景") # 禁止模型自行选择制度。
            out["source_refs"].append({"source_id": self.policy["source_id"], "version": self.policy["version"], "field": "trusted_policy", "effective": self.policy["effective"]}) # 保留可信制度版本和生效时间。
            steps.append({"name": "可信制度", "state": "passed", "detail": "来源版本与受控制度登记一致"}) # 解释仅使用已核验依据。
            if type(source["amount_cents"]) is not int or source["amount_cents"] <= 0: # bool虽是int子类但不是有效金额。
                return stop("MISSING_DATA", "金额必须为正整数分。", missing=["valid_amount_cents"]) # 不自动舍入金额。
            documents = source["documents"] # 附件只检查类型目录，不宣称验真。
            if not isinstance(documents, list) or any(not isinstance(item, str) for item in documents): # 禁止畸形附件结构绕过集合判断。
                return stop("MISSING_DATA", "附件目录格式异常。", missing=["documents"]) # 不读取真实附件。
            missing_docs = sorted({"invoice", "travel_application"} - set(documents)) # 必要附件规则可复现。
            if missing_docs: # 缺件阻断优先于后续业务建议。
                return stop("MISSING_DATA", "必要附件缺失，请唐映秋核对补件。", missing=missing_docs) # 缺件不能由模型补造。
            allocations = source["allocations"] # 只核对，不生成分摊。
            if not isinstance(allocations, list) or not allocations or any(not isinstance(item, dict) or type(item.get("cents")) is not int or item["cents"] < 0 or not isinstance(item.get("project"), str) for item in allocations): # 严格验证金额及项目类型。
                return stop("ALLOCATION_CONFLICT", "分摊结构或金额不合法，请唐映秋核对。") # 不自动修正。
            if sum(item["cents"] for item in allocations) != source["amount_cents"] or len({item["project"] for item in allocations}) != len(allocations) or {item["project"] for item in allocations} != {source["project_code"]}: # 跨项目和重复项即使平账也不放行。
                return stop("ALLOCATION_CONFLICT", "分摊不平、重复或涉及跨项目，请唐映秋人工处理。") # 防止权限外自动分配。
            steps.append({"name": "缺件与金额分摊", "state": "passed", "detail": "必要附件类型齐全，整数分单项目分摊一致；未执行发票验真"}) # 不夸大规则能力。
            events = source["events"] # 保留事件来源和签核链。
            if not isinstance(events, list) or not events: # 无事件不能推断进展。
                return stop("MISSING_DATA", "缺少状态事件。", missing=["events"]) # 不凭当前字段猜测复核。
            event_ids = {} # 相同事件去重，异内容冲突阻断。
            for event in events: # 逐事件验证可信状态。
                if not isinstance(event, dict) or any(not isinstance(event.get(key), str) or not event[key] for key in ("id", "state", "at", "source_id")): # 固定事件结构。
                    return stop("MISSING_DATA", "事件字段不完整。", missing=["event_fields"]) # 错误结构不能进入排序。
                if event["state"] == "reviewed": # 每个复核事件都需可信登记，不能只检查最新事件。
                    expected = self.signoff_fingerprint(source, event) # 签核必须绑定获签快照和完整事件，不能继续认可改变后的单据。
                    if self.signoffs.get(event.get("signoff_ref")) != expected: # 任意非空字符串不代表有效复核。
                        return stop("UNTRUSTED_SIGNOFF", "复核签核未登记，或获签业务内容及事件已变化，请傅景核对。", "傅景") # 新请求同样不能绕过旧签核的内容绑定。
                if event["state"] not in {"submitted", "supplemented", "initial_checked", "reviewed"} or parse_time(event["at"]) > now or event["source_id"] != source["source_id"]: # 事件来源与单据绑定。
                    return stop("EVENT_CONFLICT", "事件状态、时间或来源冲突，请唐映秋核对。") # 不将未知状态当成复核。
                if event["id"] in event_ids and event_ids[event["id"]] != event: # 重复主键不同内容必须停止。
                    return stop("EVENT_CONFLICT", "同一事件标识内容冲突。") # 禁止静默覆盖事件。
                event_ids[event["id"]] = event # 相同事件只保留一次。
            ordered = sorted(event_ids.values(), key=lambda event: parse_time(event["at"])) # 使用标准化时刻排序。
            if len({parse_time(event["at"]) for event in ordered}) != len(ordered): # 等价时区同一时刻也应识别冲突。
                return stop("EVENT_CONFLICT", "多个不同事件处于同一时刻，顺序无法确认。") # 禁止任意选择顺序。
            out["observed_state"] = ordered[-1]["state"] # 只报告来源状态，不改写。
            out["handoff_eligible"] = self.trusted_review(source) # 可信来源复核与本工具意见确认严格区分。
            steps.append({"name": "事件与签核", "state": "passed", "detail": "状态仅按来源报告，补交和初审均不视为复核"}) # 明确不能推断通过。
            steps.append({"name": "等待人工确认", "state": "pending", "detail": "唐映秋确认预检查意见，系统不审批、不付款、不修改原单"}) # 人工节点具有明确卡点。
            return out # 正常也只能等待人工。
        except (TypeError, ValueError, KeyError, AttributeError, OverflowError): # 异常输入一律关闭建议。
            return stop("MISSING_DATA", "来源结构或时间格式异常，请人工核对。", missing=["malformed_source"]) # 不泄露内部异常。

    def knowledge(self, user, query): # 采用可复现关键词检索，无模型和外部调用。
        """入参：可信用户、查询字符串；出参：授权且有效的引用列表；失败：无匹配返回空列表。""" # 中文函数契约。
        normalized = query.strip().lower() # 不把用户问题发送给外部服务。
        chunks = re.findall(r"[a-z0-9]+|[\u4e00-\u9fff]+", normalized) # 中英文均有稳定拆分。
        tokens = set(chunks) # 先保留完整关键词。
        for chunk in chunks: # 为中文长查询补充二元关键词。
            if re.fullmatch(r"[\u4e00-\u9fff]+", chunk): # 英文词不拆成字母。
                tokens.update(chunk[index:index + 2] for index in range(max(len(chunk) - 1, 0))) # 不依赖第三方分词词典。
        output = [] # 只构造当前用户可见条款。
        for item in self.settings["knowledge"]: # 遍历受控知识条目。
            if item["project"] not in user["projects"] or parse_time(item["effective"]) > utc_now(): # 授权先于文本评分。
                continue # 未来制度不进入检索依据。
            haystack = (item["title"] + " " + item["text"]).lower() # 标题与正文统一匹配。
            score = sum(1 + len(token) for token in tokens if token in haystack) if normalized else 1 # 同一查询可稳定复现分值。
            if score: # 无匹配不假装找到依据。
                output.append({key: item[key] for key in ("id", "title", "text", "version", "effective", "source_id")} | {"score": score}) # 返回足够引用字段。
        return sorted(output, key=lambda item: (-item["score"], item["id"])) # 稳定排序便于核对。

    def graph(self, user): # 关系边只连接当前用户可见节点。
        """入参：可信用户；出参：授权知识关系图；失败：无权限返回空图。""" # 中文函数契约。
        visible = {item["id"]: item for item in self.knowledge(user, "")} # 复用相同授权与时效规则。
        nodes = [{"id": item["id"], "label": item["title"], "type": "clause"} for item in visible.values()] # 节点不暴露隐藏条款。
        edges = [{"from": item["id"], "to": related, "label": "相关依据"} for item in self.settings["knowledge"] if item["id"] in visible for related in item.get("relates_to", []) if related in visible] # 双端可见才返回关系。
        return {"nodes": nodes, "edges": edges} # 与检索引用使用同一条款ID。
