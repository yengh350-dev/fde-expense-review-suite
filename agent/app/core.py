"""配置、会话鉴权、统一异常及原子审计存储。""" # 不引入额外中间件。
import base64 # 会话使用URL安全编码。
import hashlib # 对幂等请求和审计主体去标识。
import hmac # 使用标准库提供恒定时间签名比较。
import json # 存储确定性结果和签名载荷。
import os # 仅通过环境变量读取密钥和密码。
import secrets # 会话随机数不依赖可预测来源。
import sqlite3 # 使用内置SQLite，不增加数据库框架。
import threading # 保护同进程登录计数器。
import time # 会话和限流使用服务端时钟。
from contextlib import contextmanager # 确保事务和连接关闭。
from pathlib import Path # 配置相对路径统一解析。
import yaml # 只读取安全YAML配置。
from .domain import iso_time, utc_now # 复用UTC时间契约。


class AppError(Exception): # 所有可预期错误携带稳定接口信息。
    """统一业务错误，不把内部堆栈暴露给调用者。""" # 异常内容只含安全文案。

    def __init__(self, status, code, message): # 定义明确HTTP与业务错误码。
        """入参：状态码、错误码和中文信息；出参：异常对象；失败：由上层统一包装响应。""" # 中文函数契约。
        super().__init__(message) # 保留安全错误文案。
        self.status, self.code, self.message = status, code, message # 禁止包含来源正文和凭据。


def canonical(value): # 构造稳定序列化供签名和幂等使用。
    """入参：JSON兼容值；出参：确定性JSON字符串；失败：非JSON值抛TypeError。""" # 中文函数契约。
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")) # 顺序差异不改变指纹。


def load_settings(config_path=None, database_path=None): # 一切运行配置集中在YAML。
    """入参：可选配置和数据库路径；出参：配置与解析后数据库路径；失败：配置不合法阻止启动。""" # 中文函数契约。
    path = Path(config_path or os.environ.get("EXPENSE_CONFIG") or Path(__file__).resolve().parents[1] / "config.yaml").resolve() # 工厂参数优先于环境变量。
    settings = yaml.safe_load(path.read_text(encoding="utf-8")) # 不执行YAML对象构造。
    for section in ("app", "security", "rules", "trusted_policy", "storage", "model", "users", "fixtures", "knowledge"): # 启动即检查契约完整。
        if section not in settings: # 缺配置不能隐式猜默认安全策略。
            raise ValueError(f"配置缺少字段：{section}") # 配置错误阻止服务启动。
    for field in ("ttl_seconds", "login_max_attempts", "login_window_seconds"): # 安全窗口必须为正整数。
        if type(settings["security"].get(field)) is not int or settings["security"][field] <= 0: # 排除布尔值和负数。
            raise ValueError(f"安全配置无效：{field}") # 不容忍无限会话。
    if type(settings["rules"].get("max_age_seconds")) is not int or settings["rules"]["max_age_seconds"] <= 0: # 时效由服务端配置唯一决定。
        raise ValueError("来源时效阈值必须是正整数") # 启动即拒绝不安全阈值。
    if settings["model"].get("enabled") is not False: # 本轮没有模型适配器，不能伪称已调用。
        raise ValueError("此MVP仅支持model.enabled=false；模型接入需独立验证") # 显式配置失败优于静默降级。
    usernames = [user["username"] for user in settings["users"]] # 预先检测账号映射冲突。
    subjects = [user["subject"] for user in settings["users"]] # 主体必须唯一，避免身份混淆。
    if len(set(usernames)) != len(usernames) or len(set(subjects)) != len(subjects): # 重复账号和主体不能安全鉴权。
        raise ValueError("用户名和主体标识必须唯一") # 防止配置覆盖权限。
    fixture_ids = [item["id"] for item in settings["fixtures"]] # 单据主键必须唯一。
    if len(set(fixture_ids)) != len(fixture_ids): # 重复单据不能静默覆盖。
        raise ValueError("合成单据标识必须唯一") # 防止来源混淆。
    raw_database = database_path or os.environ.get("EXPENSE_DB") or settings["storage"]["database"] # 数据库支持工厂和环境覆盖。
    database = Path(raw_database).expanduser() # 不使用不受控SQL连接串。
    if not database.is_absolute(): # 相对路径固定相对于配置文件。
        database = path.parent / database # 避免工作目录改变时写错位置。
    return settings, database.resolve() # 返回已确定的可信配置。


class Security: # 演示认证器，不冒充生产SSO。
    """服务端密码验证、签名会话和内存登录限流。""" # 单进程演示边界明确。

    def __init__(self, settings): # 启动时校验会话密钥。
        """入参：安全配置；出参：鉴权实例；失败：缺少足够长度密钥时阻止启动。""" # 中文函数契约。
        self.settings = settings # 所有权限来自服务端配置。
        value = os.environ.get(settings["security"]["session_secret_env"], "") # 禁止硬编码签名密钥。
        if len(value) < 32: # 弱密钥会让角色和会话签名失去保护。
            raise ValueError("请通过配置指定的环境变量提供至少32字符会话密钥") # 不输出密钥实际内容。
        self.secret = value.encode("utf-8") # 密钥只保留在进程内存。
        self.failures = {} # 仅保存经过HMAC的来源和用户名索引。
        self.lock = threading.Lock() # 并发登录下计数不能丢失。

    def private_hash(self, value): # 用服务端密钥隐藏可枚举工号。
        """入参：字符串；出参：HMAC摘要；失败：非字符串抛异常。""" # 中文函数契约。
        return hmac.new(self.secret, value.encode("utf-8"), hashlib.sha256).hexdigest() # 相比普通哈希避免枚举工号。

    def public_user(self, user): # 外部用户结构不含凭据配置。
        """入参：可信用户配置；出参：允许公开的用户字段；失败：缺字段抛异常。""" # 中文函数契约。
        return {key: user[key] for key in ("subject", "username", "name", "role", "projects")} # 不返回password_env或密码。

    def revision(self, user): # 会话绑定当前权限版本。
        """入参：可信用户；出参：权限摘要；失败：无合法用户字段抛异常。""" # 中文函数契约。
        return self.private_hash(canonical(self.public_user(user))) # 角色或项目变化后旧token不再有效。

    def login(self, username, password, client): # 登录限流在密码比较之前执行。
        """入参：用户名、密码和连接来源；出参：会话及公开用户；失败：401或429统一错误。""" # 中文函数契约。
        now = time.time() # 限流使用服务端时间。
        key = self.private_hash(client + "|" + username) # 不记录明文客户端和账号。
        window = self.settings["security"]["login_window_seconds"] # 窗口只来自受控配置。
        with self.lock: # 避免并发请求绕过失败次数。
            self.failures = {item: [stamp for stamp in values if now - stamp < window] for item, values in self.failures.items() if any(now - stamp < window for stamp in values)} # 清理失效计数。
            attempts = self.failures.setdefault(key, []) # 同来源同账户共享失败计数。
            if len(attempts) >= self.settings["security"]["login_max_attempts"]: # 超过阈值停止密码验证。
                raise AppError(429, "LOGIN_LIMITED", "登录失败次数过多，请稍后重试") # 不泄露账号是否存在。
            user = next((item for item in self.settings["users"] if item["username"] == username), None) # 用户映射仅由配置提供。
            expected = os.environ.get(user["password_env"], "") if user else "" # 未配置密码的账户保持禁用。
            valid = bool(expected) and hmac.compare_digest(password.encode("utf-8"), expected.encode("utf-8")) # 恒定时间比较避免直接字符串比较。
            if not valid: # 未知账户和错误密码使用相同返回。
                attempts.append(now) # 只记录失败时间，不记录密码。
                raise AppError(401, "INVALID_CREDENTIALS", "用户名或密码错误，或该演示账户未配置") # 不返回环境变量名称。
            self.failures.pop(key, None) # 成功后清除该来源的失败计数。
        payload = {"username": username, "sub": user["subject"], "rev": self.revision(user), "iat": int(now), "exp": int(now) + self.settings["security"]["ttl_seconds"], "nonce": secrets.token_urlsafe(18)} # 会话不能自报角色。
        encoded = base64.urlsafe_b64encode(canonical(payload).encode("utf-8")).decode("ascii").rstrip("=") # URL安全载荷。
        token = encoded + "." + self.private_hash(encoded) # HMAC认证整个载荷。
        return {"token": token, "user": self.public_user(user)} # 不返回密码及密钥。

    def authenticate(self, authorization): # 每次请求重新校验会话和当前权限。
        """入参：Authorization头；出参：可信用户；失败：缺失或无效会话抛401。""" # 中文函数契约。
        if not authorization or not authorization.startswith("Bearer "): # 不接受URL或请求体传身份。
            raise AppError(401, "AUTH_REQUIRED", "请先登录合成演示账户") # 身份缺失时不读取来源。
        token = authorization[7:] # 仅支持明确的bearer会话。
        try: # 畸形token均使用同一安全错误。
            encoded, signature = token.split(".") # 签名和载荷必须恰好两段。
            if len(token) > 4096 or not hmac.compare_digest(signature, self.private_hash(encoded)): # 签名验证必须先于载荷信任。
                raise ValueError("会话签名无效") # 不透露签名细节。
            payload = json.loads(base64.urlsafe_b64decode(encoded + "=" * (-len(encoded) % 4))) # 补齐安全Base64编码。
            now = int(time.time()) # 过期验证只使用服务端时钟。
            user = next((item for item in self.settings["users"] if item["username"] == payload.get("username")), None) # 按服务器现行账户查权限。
            if not user or payload.get("sub") != user["subject"] or payload.get("rev") != self.revision(user): # 身份和权限版本同时校验。
                raise ValueError("会话权限已变化") # 不能沿用旧权限。
            if type(payload.get("exp")) is not int or type(payload.get("iat")) is not int or payload["exp"] <= now or payload["iat"] > now or payload["exp"] - payload["iat"] != self.settings["security"]["ttl_seconds"]: # 阻止过期和未来签发的token。
                raise ValueError("会话已过期") # 强制重新登录。
            if not os.environ.get(user["password_env"]): # 撤下演示密码即禁用账户。
                raise ValueError("账户已禁用") # 禁用后旧token也不可使用。
            return user # 角色和项目始终来自服务器配置。
        except (ValueError, TypeError, KeyError, AttributeError, UnicodeError): # 不泄露令牌解析异常。
            raise AppError(401, "INVALID_SESSION", "会话无效或已过期，请重新登录") from None # 统一鉴权失败返回。


class Store: # SQLite事务保护幂等、确认与审计。
    """结果可持久化，审计仅保存去标识索引。""" # 不创建生产业务待办。

    def __init__(self, path, security): # 初始化数据库结构。
        """入参：数据库路径和鉴权器；出参：存储对象；失败：不可写时抛SQLite或IO异常。""" # 中文函数契约。
        self.path, self.security = str(path), security # 数据库路径仅来自可信工厂配置。
        path.parent.mkdir(parents=True, exist_ok=True) # 创建项目内运行数据目录。
        with self.transaction() as db: # 表初始化也使用明确事务。
            db.execute("CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY, actor TEXT NOT NULL, request_key TEXT UNIQUE NOT NULL, fingerprint TEXT NOT NULL, case_id TEXT NOT NULL, result TEXT NOT NULL, source_hash TEXT)") # 同一身份请求键唯一，结果绑定来源内容。
            if "source_hash" not in {column["name"] for column in db.execute("PRAGMA table_info(runs)").fetchall()}: # 旧版本结果不能自动假定来源仍未改变。
                db.execute("ALTER TABLE runs ADD COLUMN source_hash TEXT") # 历史空指纹在重放时安全阻断。
            db.execute("CREATE TABLE IF NOT EXISTS audit (seq INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, actor_hash TEXT NOT NULL, action TEXT NOT NULL, run_id TEXT, code TEXT NOT NULL)") # 禁止在审计写入原始输入。

    @contextmanager # 每个调用独立连接，适应并发线程。
    def transaction(self): # 使用写锁把结果和审计一起提交。
        """入参：无；出参：事务连接上下文；失败：回滚并关闭连接后重抛。""" # 中文函数契约。
        db = sqlite3.connect(self.path, timeout=10, isolation_level=None) # 等待短事务锁，不共享跨线程连接。
        db.row_factory = sqlite3.Row # 显式字段读取降低索引错误。
        try: # 所有异常均需回滚并释放锁。
            db.execute("PRAGMA busy_timeout=10000") # 并发幂等在数据库层串行化。
            db.execute("BEGIN IMMEDIATE") # 唯一键检查和插入不能被并发穿透。
            yield db # 调用者完成原子业务记录。
            db.commit() # 同时提交结果与脱敏审计。
        except BaseException: # 中断同样不能留下部分事务。
            db.rollback() # 保证原子性。
            raise # 上层负责统一包装错误。
        finally: # 防止连接和锁泄漏。
            db.close() # 事务结束立即释放资源。

    def audit(self, db, user, action, run_id, code): # 只能保存最小索引。
        """入参：事务、用户、动作、运行ID和结果码；出参：无；失败：写入失败使整个事务回滚。""" # 中文函数契约。
        actor = self.security.private_hash(user["subject"]) # 工号使用带密钥摘要避免枚举。
        db.execute("INSERT INTO audit(at,actor_hash,action,run_id,code) VALUES (?,?,?,?,?)", (iso_time(utc_now()), actor, action, run_id, code)) # 不记录密码、令牌、附件、备注和原始输入。

    def refreshed(self, engine, user, stored, source_hash): # 读取和重复请求均重查当前规则。
        """入参：规则、用户、原结果及来源摘要；出参：当前安全结果；失败：失权抛PermissionError，源变化阻断。""" # 中文函数契约。
        source = engine.require_case(user, stored["case_id"]) # 当前权限优先于缓存输出。
        current = engine.evaluate(source, user) # 来源时效和制度每次重查。
        if current["code"] != "READY_FOR_HUMAN_REVIEW": # 不能让原正常结果复活失效建议。
            current.update(id=stored["id"], evaluated_at=stored["evaluated_at"], duplicate=stored["duplicate"]) # 保留运行身份但不沿用人工确认。
            return current # 当前阻断优先于历史确认。
        if source_hash != self.security.private_hash(canonical(source)): # 即使规则仍通过，原意见也不能套用到改变后的金额或状态。
            current.update(id=stored["id"], code="SOURCE_CHANGED", explanation="来源内容已变化，请用新幂等键重新预检查；旧意见不可复用。", owner="秦芮", handoff_eligible=False, confirmation=None, duplicate=stored["duplicate"]) # 清除旧确认和交接资格。
            current["steps"].append({"name": "来源内容绑定", "state": "blocked", "detail": "来源摘要与原运行不一致，旧意见已失效"}) # 防止旧按钮和缓存跨版本复活。
            return current # 新检查必须显式创建新的运行。
        return stored.copy() # 历史阻断不会因重放被自动升级。

    def precheck(self, engine, user, case_id, request_id): # 不从客户端接收身份或来源。
        """入参：规则、可信用户、单据和幂等键；出参：运行结果；失败：越权403、内容冲突409。""" # 中文函数契约。
        source = engine.require_case(user, case_id, precheck=True) # 必须先授权，再读幂等结果。
        actor = self.security.private_hash(user["subject"]) # 将幂等键绑定身份。
        request_key = self.security.private_hash(actor + "|" + request_id) # 不落库原始请求键。
        fingerprint = self.security.private_hash(canonical({"case_id": case_id, "action": "precheck", "user": self.security.public_user(user)})) # 请求内容和当前权限共同绑定。
        with self.transaction() as db: # 检查、结果和审计原子执行。
            row = db.execute("SELECT * FROM runs WHERE request_key=?", (request_key,)).fetchone() # 唯一索引防止重复记录。
            if row and row["fingerprint"] != fingerprint: # 同身份同键不同请求不能复用结果。
                self.audit(db, user, "precheck_conflict", row["id"], "DUPLICATE_CONFLICT") # 保留脱敏冲突证据。
                db.commit() # 冲突审计必须落库后才返回错误。
                raise AppError(409, "DUPLICATE_CONFLICT", "同一幂等键已用于不同请求，请使用新键") # 不返回原请求内容。
            if row: # 同键同内容不新建运行记录。
                out = self.refreshed(engine, user, json.loads(row["result"]), row["source_hash"]) # 缓存重放重新核时效、制度、权限和来源内容。
                out["duplicate"] = True # 明确告知复用同一业务结果。
            else: # 首次请求使用当前服务端来源。
                out = engine.evaluate(source, user) # Harness严格按规则执行。
                db.execute("INSERT INTO runs(id,actor,request_key,fingerprint,case_id,result,source_hash) VALUES (?,?,?,?,?,?,?)", (out["id"], actor, request_key, fingerprint, case_id, canonical(out), self.security.private_hash(canonical(source)))) # 只保存脱敏结果及不可逆来源摘要。
            self.audit(db, user, "precheck", out["id"], out["code"]) # 同一事务保存审计证据。
            return out # 上层统一封装成功结构。

    def get(self, engine, user, run_id): # 查询不能跳过来源重验。
        """入参：规则、可信用户和运行ID；出参：当前安全结果；失败：不存在404，越权403。""" # 中文函数契约。
        with self.transaction() as db: # 审计和读取保持一致。
            row = db.execute("SELECT result,source_hash FROM runs WHERE id=?", (run_id,)).fetchone() # 参数化查询避免SQL注入。
            if not row: # 随机ID不存在不返回内部数据库信息。
                raise AppError(404, "NOT_FOUND", "预检查记录不存在或不可访问") # 统一安全错误。
            out = self.refreshed(engine, user, json.loads(row["result"]), row["source_hash"]) # 读取时重新授权、校验时效及来源内容绑定。
            self.audit(db, user, "read_run", run_id, out["code"]) # 不记录正文。
            return out # 当前失效时只返回阻断结果。

    def confirm(self, engine, user, run_id, decision, note): # 记录意见而非业务审批。
        """入参：规则、审核员、运行ID、意见及备注；出参：同一运行；失败：越权403或状态冲突409。""" # 中文函数契约。
        if user["role"] != "reviewer": # 管理员和员工均不能替代审核员。
            raise AppError(403, "DENIED", "仅授权审核员可确认预检查意见") # 人工确认必须具备业务职责。
        with self.transaction() as db: # 同时确认时只能生成一份意见。
            row = db.execute("SELECT result,source_hash FROM runs WHERE id=?", (run_id,)).fetchone() # 使用随机运行标识及来源内容绑定。
            if not row: # 不存在的运行无法确认。
                raise AppError(404, "NOT_FOUND", "预检查记录不存在或不可访问") # 不猜补运行状态。
            stored = json.loads(row["result"]) # 仅载入服务端已保存结果。
            source = engine.require_case(user, stored["case_id"], precheck=True) # 确认也要重新验证项目权限。
            if user["subject"] == source["employee"]: # 同一主体不能复核自己的报销，程序预检查发起不视为业务复核。
                raise AppError(403, "SELF_REVIEW_DENIED", "不能确认本人单据的预检查意见") # 防止本人报销自审。
            current = engine.evaluate(source, user) # 人工点击时必须重新检查来源和制度。
            if stored["code"] != "READY_FOR_HUMAN_REVIEW" or current["code"] != "READY_FOR_HUMAN_REVIEW": # 旧正常或当前异常均不能确认。
                raise AppError(409, current["code"] if current["code"] != "READY_FOR_HUMAN_REVIEW" else "NOT_CONFIRMABLE", "原结果或当前来源已阻断，不能确认意见") # 不让旧按钮绕过安全规则。
            if row["source_hash"] != self.security.private_hash(canonical(source)): # 当前仍正常也不能确认针对旧金额或旧状态的意见。
                raise AppError(409, "SOURCE_CHANGED", "来源内容已变化，请重新预检查后再确认意见") # 防止旧确认跨版本使用。
            previous = stored.get("confirmation") # 已记录意见不能被悄然覆盖。
            if previous: # 重复确认必须具备完全相同的作者和内容。
                if previous["by"] == user["subject"] and previous["decision"] == decision and previous["note"] == note: # 幂等人工确认。
                    return stored # 返回原时间与记录，不增加第二次确认。
                raise AppError(409, "CONFIRMATION_CONFLICT", "该运行已有不同确认意见，不可覆盖") # 冲突需要新业务复核。
            stored["confirmation"] = {"by": user["subject"], "decision": decision, "note": note, "at": iso_time(utc_now())} # 只记录预检查意见。
            stored["steps"] = stored["steps"] + [{"name": "预检查意见确认", "state": "passed", "detail": "已记录人工意见，原单状态、审批和付款均未改变"}] # 不伪造reviewed事件。
            db.execute("UPDATE runs SET result=? WHERE id=?", (canonical(stored), run_id)) # 不更新原始合成单据。
            self.audit(db, user, "confirm_opinion", run_id, decision) # 审计索引不记录备注正文。
            return stored # 固定安全标记保持不变。

    def audit_rows(self, user): # 脱敏诊断与正文权限独立。
        """入参：可信用户；出参：最新500条脱敏索引；失败：非技术或审计角色403。""" # 中文函数契约。
        if user["role"] not in {"admin", "auditor", "technician"}: # 牵头权或业务角色不自动获得审计调阅权。
            raise AppError(403, "DENIED", "当前角色无权读取审计索引") # 审计数据也需要明确授权。
        with self.transaction() as db: # 保持稳定读取快照。
            rows = db.execute("SELECT at,actor_hash,action,run_id,code FROM audit ORDER BY seq DESC LIMIT 500").fetchall() # 只输出最小索引。
            return [dict(row) for row in rows] # 不暴露原始身份、密码、token和附件。
