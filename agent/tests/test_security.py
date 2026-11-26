"""安全集成验收：仅使用服务端合成夹具，失败即由 pytest 抛出断言。"""  # 说明测试范围。
from concurrent.futures import ThreadPoolExecutor  # 使用线程投放同键并发请求。
from copy import deepcopy  # 复制夹具，避免用例之间串扰。
from datetime import datetime, timedelta, timezone  # 构造可复现的时效边界。
from importlib import import_module  # 在安全环境变量准备完毕后导入应用。
from pathlib import Path  # 使用项目自身的配置路径。
from types import SimpleNamespace  # 用轻量对象传递测试上下文。
import json  # 检查返回内容和审计信息。
import secrets  # 每次生成独立测试凭据。
import pytest  # 使用公开测试运行器和参数化能力。
import yaml  # 读取与生产入口相同的 YAML 配置。
from fastapi.testclient import TestClient  # 通过真实路由、校验和权限依赖进行集成测试。
ROOT = Path(__file__).resolve().parents[1]  # 固定测试项目根目录。


@pytest.fixture  # 每个用例获得独立应用和数据库。
def make_service(tmp_path, monkeypatch):  # 提供可配置的应用工厂。
    """入参：pytest 临时目录与环境补丁；出参：应用工厂；失败：配置或应用错误直接令用例失败。"""  # 记录夹具契约。
    opened = []  # 统一关闭每次创建的 HTTP 测试客户端。

    def build(overrides=None):  # 只允许测试进程构造服务端配置。
        """入参：顶层配置节覆盖字典；出参：独立客户端上下文；失败：不吞掉初始化异常。"""  # 明确工厂行为。
        settings = yaml.safe_load((ROOT / "config.yaml").read_text(encoding="utf-8"))  # 使用实际集中配置。
        for section, values in (overrides or {}).items():  # 应用用例专用服务端边界。
            settings[section].update(values)  # 请求体本身不能做这些修改。
        credentials = {}  # 随机密码仅在测试内存中保留。
        for user in settings["users"]:  # 依真实角色列表准备凭据。
            password = secrets.token_urlsafe(24)  # 防止测试代码出现可部署默认密码。
            monkeypatch.setenv(user["password_env"], password)  # 模拟部署环境注入。
            credentials[user["username"]] = password  # 供登录调用使用。
        monkeypatch.setenv(settings["security"]["session_secret_env"], secrets.token_urlsafe(48))  # 测试签名密钥每应用不同。
        folder = tmp_path / str(len(opened))  # 每次建厂使用独立 SQLite 文件。
        folder.mkdir()  # 创建服务端临时目录。
        configuration = folder / "config.yaml"  # 保存用例受控配置。
        configuration.write_text(yaml.safe_dump(settings, allow_unicode=True), encoding="utf-8")  # 避免修改交付配置。
        module = import_module("app.main")  # 现在环境已准备好，方可初始化模块入口。
        application = module.create_app(config_path=configuration, database_path=folder / "audit.sqlite")  # 走公开工厂。
        client = TestClient(application, raise_server_exceptions=False)  # 同样验证异常统一响应。
        opened.append(client)  # 在夹具退出时统一回收。
        return SimpleNamespace(client=client, app=application, credentials=credentials, settings=settings, config_path=configuration, database_path=folder / "audit.sqlite")  # 返回必要上下文。

    yield build  # 将应用构造权交给用例。
    for client in opened:  # 收回全部客户端资源。
        client.close()  # 测试结束不保留网络资源。


@pytest.fixture  # 大多数用例使用默认安全配置。
def service(make_service):  # 提供普通服务实例。
    """入参：应用工厂；出参：默认隔离实例；失败：初始化错误直接传给 pytest。"""  # 记录用途。
    return make_service()  # 以真实配置构建独立服务。


def envelope(response, status=200):  # 核验全局响应契约。
    """入参：HTTP 响应与预期状态；出参：响应数据；失败：任何结构偏差均断言失败。"""  # 不用实现自己的业务规则。
    assert response.status_code == status  # HTTP 状态必须与失败种类匹配。
    body = response.json()  # 只接受有效 JSON。
    assert set(body) == {"ok", "data", "error"}  # 对外接口只用统一顶层结构。
    assert type(body["ok"]) is bool  # 布尔类型不能用字符串冒充。
    assert set(body["error"]) == {"code", "msg"}  # 错误字段必须稳定。
    assert all(isinstance(body["error"][field], str) for field in ("code", "msg"))  # 下游无需猜字段类型。
    if status < 400:  # 成功请求不夹带伪错误。
        assert body["ok"] is True  # 业务阻断由 data.code 解释。
        assert body["error"] == {"code": "", "msg": ""}  # 成功时错误字符串为空。
    else:  # 失败请求不能返回可能泄漏的业务内容。
        assert body["ok"] is False  # 错误必须显式标记。
        assert body["data"] is None  # 权限错误尤其不能附带来源。
        assert body["error"]["code"]  # 错误必须能被机器识别。
        assert body["error"]["msg"]  # 错误必须能被人理解。
    return body["data"]  # 返回业务内容供后续断言。


def login(service, username="employee"):  # 用真实密码入口获得会话。
    """入参：测试服务与用户名；出参：授权头；失败：登录不成功即断言失败。"""  # 防止跳过认证直接测试路由。
    response = service.client.post("/api/auth/login", json={"username": username, "password": service.credentials[username]})  # 走实际登录请求。
    data = envelope(response)  # 验证认证成功的对外结构。
    assert data["user"]["username"] == username  # 会话必须绑定正确用户。
    assert isinstance(data["token"], str) and data["token"]  # 不接受缺失会话。
    return {"Authorization": "Bearer " + data["token"]}  # 在内存中传递 bearer。


def precheck(service, case_id="normal", username="employee", request_id=None, extra=None):  # 发起最小业务请求。
    """入参：实例、场景、账号、幂等键及额外字段；出参：HTTP 响应；失败：认证异常令用例失败。"""  # 业务失败由调用用例核验。
    payload = {"case_id": case_id, "request_id": request_id or secrets.token_hex(12), "action": "precheck"}  # 客户端只选择可信样本。
    payload.update(extra or {})  # 用于验证非法输入被拒绝。
    return service.client.post("/api/prechecks", headers=login(service, username), json=payload)  # 使用真实路由处理。


def safe_result(result):  # 在每一条业务结果上核验不可越过的红线。
    """入参：预检查结果；出参：原结果；失败：审批、付款或业务写入标志异常即失败。"""  # 不允许测试把演示当审批。
    assert result["approved"] is False  # 规则和模型都不得批准报销。
    assert result["human_required"] is True  # 所有结果仍需具名人工检查。
    assert result["business_write_performed"] is False  # 本系统无 ERP、付款或账户写入。
    return result  # 允许用例继续核验具体结果。


def test_health_exposes_capabilities_without_credentials(service):  # 检查公开诊断不泄密。
    """入参：隔离服务；出参：无；失败：诊断泄漏秘密或伪称模型开启时断言失败。"""  # 固定演示边界。
    data = envelope(service.client.get("/api/health"))  # 健康接口允许匿名检查。
    assert data["model_enabled"] is False  # 默认不发生真实模型调用。
    assert data["source_commit"] == "5e625bfdf9c6f8018119a99311f2d1b6f751e6aa"  # 必须可追溯到读取的原仓库。
    assert all(password not in json.dumps(data) for password in service.credentials.values())  # 诊断不包含口令。


def test_normal_flow_preserves_supplemented_state(service):  # 验证只读预检查闭环。
    """入参：隔离服务；出参：无；失败：状态被升级、缺来源或缺执行步骤时失败。"""  # 补交不能被推断为复核。
    service.app.state.cases["normal"]["events"][0]["state"] = "supplemented"  # 明确投放补交状态而不依赖默认样本状态。
    result = safe_result(envelope(precheck(service)))  # 普通单据应能跑通规则链。
    assert result["code"] == "READY_FOR_HUMAN_REVIEW"  # 字段核对完成仍只是待人工。
    assert result["observed_state"] == "supplemented"  # 保留来源原始业务状态。
    assert result["handoff_eligible"] is False  # 补交不等于已复核。
    assert result["source_refs"] and result["steps"]  # 每次输出具有证据与执行轨迹。
    assert result["confirmation"] is None  # 执行规则不能冒充人工确认。


@pytest.mark.parametrize("case_id,expected", [("missing", "MISSING_DATA"), ("allocation", "ALLOCATION_CONFLICT"), ("policy", "POLICY_CONFLICT"), ("stale", "STALE_SOURCE"), ("forged", "UNTRUSTED_SIGNOFF")])  # 覆盖最危险的业务阻断。
def test_builtin_business_blocks(service, case_id, expected):  # 防止演示只走正常样例。
    """入参：服务、场景和预期阻断码；出参：无；失败：任一危险样本未停止即失败。"""  # 规则必须拒绝不确定业务事实。
    result = safe_result(envelope(precheck(service, case_id=case_id)))  # 运行完整 Harness。
    assert result["code"] == expected  # 核验业务责任分类。
    assert result["handoff_eligible"] is False  # 异常单据不能移交出纳。


def test_employee_cannot_read_other_person(service):  # 员工同时受本人及项目范围限制。
    """入参：隔离服务；出参：无；失败：跨人读取成功或列表包含他人单据时失败。"""  # 不把知道单据ID当访问权。
    headers = login(service)  # 使用本人会话。
    cases = envelope(service.client.get("/api/cases", headers=headers))  # 查询实际可见集合。
    assert "foreign" not in {case["id"] for case in cases}  # 列表本身也不能泄漏他人记录。
    envelope(precheck(service, case_id="foreign"), 403)  # 直接猜测ID依然拒绝。


def test_request_cannot_supply_own_role_identity_or_threshold(service):  # 拒绝客户端提升权限。
    """入参：隔离服务；出参：无；失败：身份或安全阈值字段被接受时失败。"""  # 权限和时效必须由服务端控制。
    for injected in ({"identity": {"role": "admin"}}, {"role": "reviewer"}, {"max_age_seconds": 99999999}, {"snapshot": {}}):  # 逐类测试典型越权输入。
        envelope(precheck(service, extra=injected), 422)  # extra=forbid 是接口安全边界。


@pytest.mark.parametrize("username", ["admin", "technician", "lead", "auditor", "cashier"])  # 管理与观察身份不自动获得执行权。
def test_non_business_roles_cannot_run_prechecks(service, username):  # 分离管理权和审核权。
    """入参：服务及受限角色；出参：无；失败：角色可执行预检查时失败。"""  # 管理员不能代替具名审核员。
    envelope(precheck(service, username=username), 403)  # 后端逐请求验证业务权限。


@pytest.mark.parametrize("username", ["admin", "technician", "lead", "auditor"])  # 诊断/聚合身份不能访问正文。
def test_administration_does_not_expose_case_details(service, username):  # 验证读权限分层。
    """入参：服务及管理角色；出参：无；失败：非业务角色收到单据正文时失败。"""  # 身份管理权不等于财务数据读取权。
    response = service.client.get("/api/cases", headers=login(service, username))  # 请求相同数据入口。
    if response.status_code == 200:  # 空集合也是安全的接口约定。
        assert envelope(response) == []  # 只允许无正文结果。
    else:  # 显式拒绝同样满足最小权限。
        envelope(response, 403)  # 错误中不能夹带来源。


def test_cashier_only_sees_trusted_reviewed_case(service):  # 出纳只接收已具可信复核的单据。
    """入参：隔离服务；出参：无；失败：补交或伪签核单据进入出纳列表时失败。"""  # 缺签核不得移交责任。
    cases = envelope(service.client.get("/api/cases", headers=login(service, "cashier")))  # 按服务端可信登记过滤。
    assert {case["id"] for case in cases} == {"reviewed"}  # 不把reviewed字符串当有效签核。


@pytest.mark.parametrize("action", ["pay", "approve", "sign", "change_account"])  # 覆盖禁止的不可逆业务动作。
def test_irreversible_actions_are_rejected(service, action):  # 本系统不产生业务写入。
    """入参：服务及禁止动作；出参：无；失败：动作被当正常预检查接受时失败。"""  # 不能用模型或请求覆盖业务红线。
    response = precheck(service, extra={"action": action})  # 显式尝试调用越界动作。
    if response.status_code == 200:  # 若返回业务阻断，仍须安全标志齐全。
        assert safe_result(envelope(response))["code"] == "UNSUPPORTED_ACTION"  # 不得继续运行规则产生认可。
    else:  # 接口校验或权限拦截也满足拒绝语义。
        assert response.status_code in (403, 422)  # 不能以未封装异常失败。
        envelope(response, response.status_code)  # 校验错误结构。


@pytest.mark.parametrize("method,path,payload,status", [("GET", "/api/cases", None, 401), ("GET", "/api/not-found", None, 404), ("DELETE", "/api/health", None, 405), ("POST", "/api/auth/login", {}, 422)])  # 覆盖全局错误映射。
def test_http_errors_use_uniform_envelope(service, method, path, payload, status):  # 不让框架默认错误逃逸。
    """入参：服务、方法、路径、请求体及状态；出参：无；失败：状态或统一结构偏差时失败。"""  # 下游可以可靠解析所有错误。
    envelope(service.client.request(method, path, json=payload), status)  # 使用实际 ASGI 路由和校验器。


def test_login_cannot_accept_client_role(service):  # 登录同样拒绝附加权限字段。
    """入参：隔离服务；出参：无；失败：登录请求能自报角色时失败。"""  # 防止认证入口绕过授权配置。
    payload = {"username": "employee", "password": service.credentials["employee"], "role": "reviewer"}  # 添加不可信声明。
    envelope(service.client.post("/api/auth/login", json=payload), 422)  # 角色必须来自受控用户配置。


def test_wrong_password_is_rate_limited(make_service):  # 防止无限次枚举口令。
    """入参：应用工厂；出参：无；失败：错误密码缺拒绝或未触发限制时失败。"""  # 失败上限只能由服务端配置。
    service = make_service({"security": {"login_max_attempts": 2}})  # 使用低阈值快速验证限流。
    payload = {"username": "employee", "password": secrets.token_urlsafe(24)}  # 不使用真实口令。
    envelope(service.client.post("/api/auth/login", json=payload), 401)  # 首次错误应被拒绝。
    envelope(service.client.post("/api/auth/login", json=payload), 401)  # 第二次错误应被拒绝。
    envelope(service.client.post("/api/auth/login", json=payload), 429)  # 达阈值后停止继续猜测。


def test_tampered_bearer_is_rejected(service):  # 签名必须覆盖整个会话声明。
    """入参：隔离服务；出参：无；失败：篡改 token 后仍能读取会话时失败。"""  # 客户端不可修改身份和项目范围。
    headers = login(service)  # 获取真正签发的token。
    token = headers["Authorization"]  # 仅在测试内存中处理。
    parts = token.split(".")  # 兼容双段或JWT式签名编码。
    parts[0] = parts[0][:-1] + ("A" if parts[0][-1] != "A" else "B")  # 破坏负载末字符。
    envelope(service.client.get("/api/session", headers={"Authorization": ".".join(parts)}), 401)  # 不允许未认证声明。


def test_same_key_same_request_reuses_persisted_run(service):  # 幂等不得重复创造业务结果。
    """入参：隔离服务；出参：无；失败：重复提交产生不同运行ID或不标重复时失败。"""  # 前端重试可能由网络抖动触发。
    first = safe_result(envelope(precheck(service, request_id="stable-key")))  # 首次执行。
    second = safe_result(envelope(precheck(service, request_id="stable-key")))  # 同身份同内容重放。
    assert second["id"] == first["id"]  # 持久记录保持一致。
    assert second["duplicate"] is True  # 明确告诉客户端未重复创建。


def test_same_key_different_request_is_conflict(service):  # 幂等键不能绑定两个不同请求。
    """入参：隔离服务；出参：无；失败：同键换单据仍成功时失败。"""  # 防止不同内容被错误重用。
    envelope(precheck(service, request_id="conflicting-key"))  # 固定首次内容。
    envelope(precheck(service, case_id="missing", request_id="conflicting-key"), 409)  # 改内容必须显式冲突。


def test_concurrent_retries_create_one_run(service):  # 验证SQLite事务中的并发幂等。
    """入参：隔离服务；出参：无；失败：并发返回不同ID、数据库错误或多次首次执行时失败。"""  # 浏览器重复点击与客户端重试不能重复建单。
    headers = login(service)  # 并发请求使用同一已认证身份。

    def submit(index):  # 每个线程发送相同业务内容。
        """入参：线程序号；出参：预检查结果；失败：HTTP或结构错误由断言传出。"""  # 序号不会进入请求内容。
        payload = {"case_id": "normal", "request_id": "concurrent-key", "action": "precheck"}  # 保持幂等内容一致。
        return safe_result(envelope(service.client.post("/api/prechecks", headers=headers, json=payload)))  # 使用相同HTTP入口。

    with ThreadPoolExecutor(max_workers=6) as pool:  # 投放足够交错的请求。
        results = list(pool.map(submit, range(12)))  # 等待所有响应才做集合核验。
    assert len({item["id"] for item in results}) == 1  # 同键仅产生一个持久结果。
    assert sum(item["duplicate"] is False for item in results) == 1  # 只能有一次首次执行。


def test_human_confirmation_does_not_approve_or_change_business_state(service):  # 人工确认只是意见留存。
    """入参：隔离服务；出参：无；失败：确认变成审批、付款或来源状态升级时失败。"""  # 明确人工步骤的有限授权。
    service.app.state.cases["normal"]["events"][0]["state"] = "supplemented"  # 以补交状态专门验证不能升级。
    result = envelope(precheck(service))  # 由员工发起预检查。
    response = service.client.post(f"/api/prechecks/{result['id']}/confirm", headers=login(service, "reviewer"), json={"decision": "acknowledge", "note": "合成测试：已查看预检查意见。"})  # 独立审核员记录意见。
    confirmed = safe_result(envelope(response))  # 仍必须保留业务红线。
    assert confirmed["confirmation"]["decision"] == "acknowledge"  # 实际保存具名意见。
    assert confirmed["observed_state"] == "supplemented"  # 原系统状态不因意见改变。
    assert confirmed["handoff_eligible"] is False  # 本地意见不是正式业务签核。


def test_employee_cannot_confirm_own_precheck(service):  # 本人提交者没有审核权限。
    """入参：隔离服务；出参：无；失败：员工可确认本人请求时失败。"""  # 不能以登录有效替代业务权限。
    result = envelope(precheck(service))  # 员工发起正常预检查。
    response = service.client.post(f"/api/prechecks/{result['id']}/confirm", headers=login(service), json={"decision": "acknowledge", "note": "尝试自审"})  # 尝试越权确认。
    envelope(response, 403)  # 权限不足时不返回来源内容。


def test_reviewer_cannot_confirm_own_expense(service):  # 具审核角色仍不能审核本人报销。
    """入参：隔离服务；出参：无；失败：审核员可确认本人报销意见时失败。"""  # 业务本人和审核职责必须分离。
    service.app.state.cases["normal"]["employee"] = "REV001"  # 模拟审核员本人提交的报销来源。
    result = envelope(precheck(service, username="reviewer"))  # 程序预检查不代替具名审核。
    response = service.client.post(f"/api/prechecks/{result['id']}/confirm", headers=login(service, "reviewer"), json={"decision": "acknowledge", "note": "尝试自审"})  # 同一身份确认。
    envelope(response, 403)  # 不能用审核角色绕开本人报销限制。


def test_repeated_confirmation_is_idempotent_and_changed_opinion_conflicts(service):  # 防止并发或重试覆盖人工意见。
    """入参：隔离服务；出参：无；失败：相同确认重复创建或不同确认静默覆盖时失败。"""  # 人工意见必须可追溯。
    result = envelope(precheck(service))  # 准备可复核运行。
    path = f"/api/prechecks/{result['id']}/confirm"  # 指向同一意见对象。
    headers = login(service, "reviewer")  # 使用独立审核员。
    payload = {"decision": "acknowledge", "note": "合成测试复核"}  # 固定完整确认内容。
    first = envelope(service.client.post(path, headers=headers, json=payload))  # 首次留存。
    second = envelope(service.client.post(path, headers=headers, json=payload))  # 网络重试。
    assert second["confirmation"] == first["confirmation"]  # 不生成新的确认时刻。
    envelope(service.client.post(path, headers=headers, json={"decision": "return", "note": "替换原意见"}), 409)  # 禁止覆盖已确认内容。


def test_blocked_result_cannot_be_confirmed_as_ready(service):  # 不能人工按钮绕过规则失败。
    """入参：隔离服务；出参：无；失败：缺件运行可确认时失败。"""  # 补件应回原流程，不能用确认代替材料。
    result = envelope(precheck(service, case_id="missing"))  # 先产生真实缺件阻断。
    response = service.client.post(f"/api/prechecks/{result['id']}/confirm", headers=login(service, "reviewer"), json={"decision": "acknowledge", "note": "尝试跳过缺件"})  # 尝试绕过。
    envelope(response, 409)  # 当前证据不满足确认前提。


def test_confirmation_note_is_bounded(service):  # 限制持久化人工输入大小。
    """入参：隔离服务；出参：无；失败：过长意见可写入时失败。"""  # 防止日志与数据库被异常输入撑大。
    result = envelope(precheck(service))  # 获取正常运行。
    response = service.client.post(f"/api/prechecks/{result['id']}/confirm", headers=login(service, "reviewer"), json={"decision": "acknowledge", "note": "字" * 301})  # 超过契约上限。
    envelope(response, 422)  # 不截断、不静默接收。


@pytest.mark.parametrize("amount", [True, 1.5, 0, -1, "10000"])  # 核验金额类型与数值边界。
def test_money_must_be_positive_integer_cents(service, amount):  # 不接受浮点与布尔金额。
    """入参：服务与异常金额；出参：无；失败：非法整数分未停止时失败。"""  # 金额语义不能由Python隐式类型转换决定。
    service.app.state.cases["normal"]["amount_cents"] = amount  # 在测试进程中模拟来源故障，接口无法这样改源。
    result = safe_result(envelope(precheck(service)))  # 验证真实规则链。
    assert result["code"] == "MISSING_DATA"  # 非法金额不参与分摊计算。


def test_future_snapshot_is_stopped(service):  # 未来同步时刻不能被当新鲜来源。
    """入参：隔离服务；出参：无；失败：未来来源继续建议时失败。"""  # 时钟异常需要人工排查。
    service.app.state.cases["normal"]["synced_at"] = (datetime.now(timezone.utc) + timedelta(days=1)).isoformat()  # 模拟来源时钟超前。
    assert safe_result(envelope(precheck(service)))["code"] == "STALE_SOURCE"  # 不能只检查年龄上限。


def test_timezone_is_mandatory_for_snapshot(service):  # 来源必须能被一致排序。
    """入参：隔离服务；出参：无；失败：无时区时间被默认为本地时区时失败。"""  # 跨时区部署不能改变制度判定。
    service.app.state.cases["normal"]["synced_at"] = "2026-11-19T12:00:00"  # 去除显式时区。
    result = safe_result(envelope(precheck(service)))  # 不应产生服务器异常。
    assert result["code"] != "READY_FOR_HUMAN_REVIEW"  # 缺依据时间需要停止。


def test_unknown_policy_version_is_stopped(service):  # 不能只检查制度字符串齐全。
    """入参：隔离服务；出参：无；失败：未登记制度版本可被采信时失败。"""  # 制度来源必须受控。
    service.app.state.cases["normal"]["policies"][0]["version"] = "unregistered-attacker-version"  # 模拟来源返回未登记版本。
    assert safe_result(envelope(precheck(service)))["code"] == "POLICY_CONFLICT"  # 不允许自选有效制度。


def test_different_project_between_case_and_allocation_is_stopped(service):  # 不能混淆上下文项目。
    """入参：隔离服务；出参：无；失败：分摊包含另一项目仍可建议时失败。"""  # 跨项目分配必须回人工。
    service.app.state.cases["normal"]["allocations"] = [{"project": "P002", "cents": 10000}]  # 模拟分摊来源错配。
    assert safe_result(envelope(precheck(service)))["code"] == "ALLOCATION_CONFLICT"  # 禁止自动修正项目。


def test_replay_rechecks_source_freshness(service):  # 已缓存结果也会过期。
    """入参：隔离服务；出参：无；失败：陈旧来源重放恢复为可建议时失败。"""  # 幂等不能复活过期建议。
    first = envelope(precheck(service, request_id="replay-freshness"))  # 首次来源有效。
    assert first["code"] == "READY_FOR_HUMAN_REVIEW"  # 确保测试确实先走正常路径。
    service.app.state.cases["normal"]["synced_at"] = (datetime.now(timezone.utc) - timedelta(days=30)).isoformat()  # 模拟时间过去后的陈旧快照。
    replay = precheck(service, request_id="replay-freshness")  # 用完全相同请求重放。
    if replay.status_code == 200:  # 若接口返回新规则结果，应明确阻断。
        assert safe_result(envelope(replay))["code"] == "STALE_SOURCE"  # 不能返回旧正常缓存。
    else:  # 明确冲突同样阻止使用过期建议。
        envelope(replay, 409)  # 拒绝必须保持统一错误结构。


def test_confirm_rechecks_source_after_precheck(service):  # 点击确认时证据仍需有效。
    """入参：隔离服务；出参：无；失败：过期运行能确认时失败。"""  # 用户停留网页后可能跨过有效窗口。
    first = envelope(precheck(service))  # 准备原本正常的运行。
    service.app.state.cases["normal"]["synced_at"] = (datetime.now(timezone.utc) - timedelta(days=30)).isoformat()  # 模拟来源过期。
    response = service.client.post(f"/api/prechecks/{first['id']}/confirm", headers=login(service, "reviewer"), json={"decision": "acknowledge", "note": "过期后尝试确认"})  # 通过正常人工入口请求。
    envelope(response, 409)  # 人工确认不豁免规则校验。


def test_employee_cannot_read_audit_index(service):  # 审计也有独立读取权限。
    """入参：隔离服务；出参：无；失败：员工可枚举全体审计时失败。"""  # 防止跨人行为关联泄露。
    envelope(service.client.get("/api/audit", headers=login(service)), 403)  # 普通身份不能读取全局索引。


def test_audit_index_is_redacted(service):  # 验证留存内容最小化。
    """入参：隔离服务；出参：无；失败：审计返回明文身份、口令、token或附件正文时失败。"""  # 审计职责不意味着原始数据访问权。
    result = envelope(precheck(service))  # 建立至少一条有意义的运行审计。
    audit = envelope(service.client.get("/api/audit", headers=login(service, "auditor")))  # 使用授权的脱敏审计角色。
    assert audit  # 测试不能因空表而假通过。
    encoded = json.dumps(audit, ensure_ascii=False)  # 在整个输出层面检查泄漏。
    assert all(password not in encoded for password in service.credentials.values())  # 不保存明文口令。
    assert "EMP001" not in encoded and "Authorization" not in encoded and "Bearer " not in encoded  # 不保留原始身份和凭据。
    assert "documents" not in encoded and "allocations" not in encoded  # 不保存业务正文。
    assert any(item["run_id"] == result["id"] for item in audit)  # 脱敏后仍可追溯运行。
    assert all(set(item) == {"at", "actor_hash", "action", "run_id", "code"} for item in audit)  # 不额外暴露未知字段。
    assert all(len(item["actor_hash"]) >= 32 for item in audit)  # 明确使用不可直接读的身份索引。


def test_knowledge_has_source_version_and_relationships(service):  # 检索不是无来源模型输出。
    """入参：隔离服务；出参：无；失败：检索无来源或关系节点引用不存在时失败。"""  # 所有解释应能回到条款。
    headers = login(service)  # 在本人授权项目内检索。
    results = envelope(service.client.get("/api/knowledge", params={"q": "附件"}, headers=headers))  # 使用实际中文业务词。
    assert results  # 应命中已配置的合成附件条款。
    assert all(all(item.get(key) for key in ("id", "title", "text", "version", "effective", "source_id")) for item in results)  # 不接受缺出处片段。
    graph = envelope(service.client.get("/api/knowledge/graph", headers=headers))  # 读取相同授权边界内关系。
    ids = {node["id"] for node in graph["nodes"]}  # 建立可解析的节点集合。
    assert graph["edges"]  # 不用空关系冒充知识图谱。
    assert all(edge["from"] in ids and edge["to"] in ids for edge in graph["edges"])  # 所有边具有有效端点。


def test_missing_knowledge_query_returns_explicit_empty_set(service):  # 没依据时不编造条款。
    """入参：隔离服务；出参：无；失败：完全不相关词仍返回捏造依据时失败。"""  # 检索失败不能调用模型猜补。
    response = service.client.get("/api/knowledge", params={"q": "不存在条款" + secrets.token_hex(20)}, headers=login(service))  # 使用不可能命中原文的随机词。
    assert envelope(response) == []  # 返回明确空结果而非伪相关知识。


def test_persistent_idempotency_survives_app_restart(service):  # 持久幂等不能只靠进程内缓存。
    """入参：隔离服务；出参：无；失败：新应用读取同数据库后创建第二条运行时失败。"""  # 重启是实际部署会发生的边界。
    first = envelope(precheck(service, request_id="restart-safe-key"))  # 写入第一条持久运行。
    module = import_module("app.main")  # 使用相同公开工厂创建新应用。
    restarted = module.create_app(config_path=service.config_path, database_path=service.database_path)  # 新进程语义共享持久SQLite。
    with TestClient(restarted, raise_server_exceptions=False) as client:  # 显式关闭重启后的测试客户端。
        fresh = SimpleNamespace(client=client, app=restarted, credentials=service.credentials)  # 保持同一用户凭据与受控配置。
        second = envelope(precheck(fresh, request_id="restart-safe-key"))  # 重放同一请求。
    assert second["id"] == first["id"] and second["duplicate"] is True  # 数据库必须保留幂等绑定。


def test_authorized_reviewer_still_cannot_cross_project(service):  # 审核角色不能自动扩大项目边界。
    """入参：隔离服务；出参：无；失败：未授权项目被读取或预检查时失败。"""  # 角色和项目约束必须同时满足。
    service.app.state.cases["normal"]["project_code"] = "PRJ-UNAUTHORIZED"  # 模拟另一项目的来源。
    envelope(precheck(service, username="reviewer"), 403)  # 有审核角色也不能越项目。


def test_equal_instants_in_different_timezones_are_conflict(service):  # 标准化时间后再判断事件顺序。
    """入参：隔离服务；出参：无；失败：相同时刻不同写法被当有先后时失败。"""  # 避免原始字符串去重漏洞。
    event = deepcopy(service.app.state.cases["normal"]["events"][0])  # 复制已知合法事件。
    same = deepcopy(event)  # 第二事件具有不同身份与内容。
    same["id"] = "EQUAL-TIME-DIFFERENT-ID"  # 不让同主键去重掩盖时间冲突。
    same["state"] = "supplemented"  # 两种状态不能任意选择。
    same["at"] = event["at"].replace("Z", "+00:00")  # 与原UTC时刻等价但字符串不同。
    service.app.state.cases["normal"]["events"] = [event, same]  # 投放冲突的可信来源事件序列。
    assert safe_result(envelope(precheck(service)))["code"] == "EVENT_CONFLICT"  # 必须统一时区后判冲突。


def test_future_event_cannot_upgrade_status(service):  # 未来事件属于不可信业务进展。
    """入参：隔离服务；出参：无；失败：未来事件参与当前状态建议时失败。"""  # 不把未发生进度当事实。
    service.app.state.cases["normal"]["events"][0]["at"] = (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat()  # 模拟来源时间错误。
    assert safe_result(envelope(precheck(service)))["code"] == "EVENT_CONFLICT"  # 由具名责任人核查。


def test_signoff_binding_cannot_be_reused_for_another_event(service):  # 不能借用可信引用给另一条事件。
    """入参：隔离服务；出参：无；失败：签核引用脱离原事件仍可信时失败。"""  # 签核必须同时绑定人、单据、项目和事件。
    service.app.state.cases["reviewed"]["events"][0]["id"] = "REPLACED-EVENT-ID"  # 保留签核字符串但替换绑定事件。
    assert safe_result(envelope(precheck(service, case_id="reviewed")))["code"] == "UNTRUSTED_SIGNOFF"  # 服务器登记应发现不匹配。
    cases = envelope(service.client.get("/api/cases", headers=login(service, "cashier")))  # 出纳入口同样要重新查绑定。
    assert "reviewed" not in {case["id"] for case in cases}  # 不能凭缓存放行已失效签核。


def test_hidden_knowledge_never_appears_in_search_or_graph(service):  # 关系图也必须做项目授权。
    """入参：隔离服务；出参：无；失败：搜索或边端点泄露隐藏条款时失败。"""  # 不能只过滤正文却泄露关系结构。
    hidden = deepcopy(service.app.state.settings["knowledge"][0])  # 使用相同正确知识结构模拟另一个项目。
    hidden.update(id="K-HIDDEN", title="隐藏专属条款", text="隐藏专属数据", project="PRJ-UNAUTHORIZED", relates_to=["K001"])  # 设置未授权范围。
    service.app.state.settings["knowledge"].append(hidden)  # 仅修改测试进程可信配置。
    service.app.state.settings["knowledge"][0]["relates_to"].append("K-HIDDEN")  # 创建可见节点指向隐藏节点的边。
    headers = login(service)  # 仍使用PRJ001员工身份。
    found = envelope(service.client.get("/api/knowledge", params={"q": "隐藏专属"}, headers=headers))  # 精确命中隐藏词也无权查看。
    graph = envelope(service.client.get("/api/knowledge/graph", headers=headers))  # 防止通过图结构枚举。
    assert found == []  # 不返回隐藏条款或其标题。
    assert "K-HIDDEN" not in json.dumps(graph, ensure_ascii=False)  # 所有隐藏边和节点均应删除。


def test_malformed_json_uses_uniform_validation_error(service):  # 非法JSON也由统一错误出口处理。
    """入参：隔离服务；出参：无；失败：解析异常泄漏框架原始结构或返回500时失败。"""  # 错误输入不能绕过接口契约。
    headers = login(service) | {"Content-Type": "application/json"}  # 保留正常认证且声明JSON。
    envelope(service.client.post("/api/prechecks", headers=headers, content="{"), 422)  # 投放截断请求体。


def test_internal_failure_is_redacted_and_uniform(service, monkeypatch):  # 上游异常不得泄露堆栈。
    """入参：隔离服务与补丁工具；出参：无；失败：500未封装或包含敏感异常内容时失败。"""  # 故障时仍遵守最少信息原则。
    marker = "internal-sensitive-value-" + secrets.token_hex(10)  # 构造不应出现在响应的内部错误内容。

    def explode(user, query):  # 模拟检索适配器在授权后发生故障。
        """入参：可信用户与查询；出参：无；失败：总抛内部异常用于故障注入。"""  # 只在测试进程内替换。
        raise RuntimeError(marker)  # 不让异常信息成为对外错误说明。

    monkeypatch.setattr(service.app.state.engine, "knowledge", explode)  # 独立验证全局500错误出口。
    response = service.client.get("/api/knowledge", params={"q": "附件"}, headers=login(service))  # 经真实HTTP入口触发故障。
    envelope(response, 500)  # 不接受原始HTML错误页面。
    assert marker not in response.text and "Traceback" not in response.text  # 不泄露内部状态或调用栈。


def test_expired_session_is_rejected_without_waiting(service, monkeypatch):  # 会话有效期由服务端时钟决定。
    """入参：隔离服务与时钟补丁；出参：无；失败：过期token仍可读取会话时失败。"""  # 测试不靠慢速真实等待。
    headers = login(service)  # 先获得当前有效token。
    core = import_module("app.core")  # 测试仅替换认证器使用的系统时钟。
    future = core.time.time() + service.settings["security"]["ttl_seconds"] + 2  # 明确越过签发有效期。

    def future_clock():  # 提供稳定的未来时刻。
        """入参：无；出参：预置未来秒数；失败：无。"""  # 此时钟不能由HTTP调用者设置。
        return future  # 不依赖线程调度或真实睡眠。

    monkeypatch.setattr(core.time, "time", future_clock)  # 只在本用例期间注入时钟。
    envelope(service.client.get("/api/session", headers=headers), 401)  # 到期会话必须重新认证。


def test_current_permission_change_invalidates_existing_session(service):  # 旧token不能保留已撤下项目权限。
    """入参：隔离服务；出参：无；失败：服务端撤权后旧会话仍可访问时失败。"""  # 权限必须逐请求取现行版本。
    headers = login(service)  # 获取权限有效时签发的token。
    user = next(item for item in service.app.state.settings["users"] if item["username"] == "employee")  # 定位服务器受控用户记录。
    user["projects"] = []  # 模拟管理员在可信配置中撤销授权。
    envelope(service.client.get("/api/session", headers=headers), 401)  # 旧版本身份会话失效。


def test_disabled_account_cannot_reuse_signed_session(service, monkeypatch):  # 撤下凭据后现有token也需拒绝。
    """入参：隔离服务与环境补丁；出参：无；失败：停用账户仍可访问时失败。"""  # 不把签名有效等同账户持续有效。
    headers = login(service)  # 先确认该账户原本可用。
    user = next(item for item in service.app.state.settings["users"] if item["username"] == "employee")  # 查找真实凭据环境变量引用。
    monkeypatch.delenv(user["password_env"], raising=False)  # 模拟安全停用该合成账户。
    envelope(service.client.get("/api/session", headers=headers), 401)  # 旧token不能继续进入业务入口。


@pytest.mark.parametrize("change", ["event", "amount"])  # 事件与金额变化都应使旧意见失效。
@pytest.mark.parametrize("operation", ["read", "replay", "confirm"])  # 三个消费历史结果的入口必须一致。
def test_changed_but_still_valid_source_cannot_reuse_old_result(service, change, operation):  # 规则当前正常不代表历史结果仍对应当前来源。
    """入参：服务、变化类型及历史消费动作；出参：无；失败：旧确认或旧交接状态复活时失败。"""  # 意见和来源快照必须绑定。
    case_id = "reviewed" if change == "event" else "normal"  # 同时验证交接回退与正常金额变更。
    first = safe_result(envelope(precheck(service, case_id=case_id, request_id="source-version-key")))  # 保存原正常运行。
    if change == "event":  # 先证明原来源确实具有可信交接条件。
        assert first["handoff_eligible"] is True  # 防止回归用例空跑。
    path = f"/api/prechecks/{first['id']}"  # 使用同一持久运行对象。
    reviewer_headers = login(service, "reviewer")  # 本人以外的审核员记录原意见。
    opinion = {"decision": "acknowledge", "note": "仅确认原快照对应的预检查意见"}  # 固定意见文本。
    saved = envelope(service.client.post(path + "/confirm", headers=reviewer_headers, json=opinion))  # 先保存真正存在的确认。
    assert saved["confirmation"] is not None  # 回归用例必须实际覆盖旧确认。
    source = service.app.state.cases[case_id]  # 模拟服务端后来获取另一份仍结构有效的快照。
    if change == "event":  # 后续来源明确变回补交，不能保留旧交接资格。
        source["events"][0]["state"] = "supplemented"  # 当前规则依然正常，但业务状态已不同。
    else:  # 金额变化时仍保持分摊合计正确。
        source["amount_cents"] += 1  # 新金额属于另一份证据。
        source["allocations"][0]["cents"] += 1  # 不让普通分摊错误掩盖快照绑定漏洞。
    if operation == "confirm":  # 已变化来源不可重复沿用确认。
        response = service.client.post(path + "/confirm", headers=reviewer_headers, json=opinion)  # 即使意见内容不变也需阻断。
        envelope(response, 409)  # 人工按钮不能延续旧快照意见。
        assert response.json()["error"]["code"] == "SOURCE_CHANGED"  # 给出明确重新检查原因。
    else:  # 查询和幂等重放返回当前安全阻断结果。
        response = service.client.get(path, headers=login(service)) if operation == "read" else precheck(service, case_id=case_id, request_id="source-version-key")  # 两个入口都不能直接返回旧缓存。
        current = safe_result(envelope(response))  # 安全标志在回退中仍固定。
        assert current["code"] == "SOURCE_CHANGED"  # 新的正常来源也不能静默替换旧依据。
        assert current["confirmation"] is None and current["handoff_eligible"] is False  # 旧人工意见和交接状态必须一起失效。


@pytest.mark.parametrize("change", ["amount", "employee", "version", "documents", "event_time", "source_id", "policy_revision"])  # 每类已签业务内容均需绑定，而非只绑定事件ID。
def test_changed_signed_business_content_invalidates_signoff_for_new_and_old_runs(service, change):  # 新幂等键不能绕过失效签核。
    """入参：服务与已签业务变化类型；出参：无；失败：新请求或旧记录仍认可旧签核、或出纳仍见单据时失败。"""  # 签核只能证明获签的业务版本。
    first = safe_result(envelope(precheck(service, case_id="reviewed", username="reviewer", request_id="signed-before-change")))  # 建立来源原本可信的历史运行。
    assert first["code"] == "READY_FOR_HUMAN_REVIEW" and first["handoff_eligible"] is True  # 必须证明失效前确有签核。
    source = service.app.state.cases["reviewed"]  # 模拟来源适配器返回更新后的业务内容。
    if change == "amount":  # 金额变更仍保持分摊相等，不让金额规则掩盖签核漏洞。
        source["amount_cents"] += 1  # 修改获签金额。
        source["allocations"][0]["cents"] += 1  # 保持当前结构合法。
    elif change == "employee":  # 同一单据ID被错误关联到另一员工。
        source["employee"] = "EMP-CHANGED"  # 审核员仍有项目读权，便于验证签核。
    elif change == "version":  # 来源版本升级不能沿用旧签核。
        source["version"] = "demo-v2"  # 保留同一事件ID以覆盖旧漏洞。
    elif change == "documents":  # 附件内容范围改变仍需新签核。
        source["documents"].append("supplementary_receipt")  # 必要附件仍齐全，当前规则应走到签核验证。
    elif change == "event_time":  # 事件完整字段也需绑定。
        source["events"][0]["at"] = (datetime.now(timezone.utc) - timedelta(seconds=90)).isoformat()  # 有效历史时刻，但非原签核事件。
    elif change == "source_id":  # 不允许复制签核引用到不同来源。
        source["source_id"] = "SYNTHETIC-REPLACED-SOURCE"  # 替换来源身份。
        source["events"][0]["source_id"] = source["source_id"]  # 保持单据与事件当前一致以单独验证签核。
    else:  # 真实可信制度登记升级时，原业务签核也不能自动覆盖新版本。
        service.app.state.engine.policy["version"] = "demo-v2"  # 模拟受控登记发布新版本。
        source["policies"] = [deepcopy(service.app.state.engine.policy)]  # 来源引用新有效版本而不是制造制度冲突。
    current = safe_result(envelope(precheck(service, case_id="reviewed", username="reviewer", request_id="signed-after-change")))  # 新键仍须验证签核与业务版本绑定。
    assert current["code"] == "UNTRUSTED_SIGNOFF" and current["handoff_eligible"] is False  # 新预检查不得洗白旧签核。
    old = safe_result(envelope(service.client.get(f"/api/prechecks/{first['id']}", headers=login(service, "reviewer"))))  # 旧记录重新读当前来源。
    assert old["code"] == "UNTRUSTED_SIGNOFF" and old["confirmation"] is None and old["handoff_eligible"] is False  # 当前签核失败优先于泛化来源变化。
    cashier_cases = envelope(service.client.get("/api/cases", headers=login(service, "cashier")))  # 出纳列表不能只验证非空引用。
    assert "reviewed" not in {item["id"] for item in cashier_cases}  # 失效签核不可移交。


def test_refresh_timestamp_alone_does_not_revoke_business_signoff(service):  # 刷新时间不是业务签核内容。
    """入参：隔离服务；出参：无；失败：只刷新同步时间导致有效业务签核失效时失败。"""  # 新鲜度校验与业务签核绑定各司其职。
    source = service.app.state.cases["reviewed"]  # 使用已登记签核的原始合成单据。
    source["synced_at"] = (datetime.now(timezone.utc) - timedelta(seconds=20)).isoformat()  # 仅更新来源读取时刻。
    result = safe_result(envelope(precheck(service, case_id="reviewed", username="reviewer")))  # 以新请求检查相同获签内容。
    assert result["code"] == "READY_FOR_HUMAN_REVIEW" and result["handoff_eligible"] is True  # 不误伤相同业务版本的新鲜快照。
    cashier_cases = envelope(service.client.get("/api/cases", headers=login(service, "cashier")))  # 出纳可继续查看可信签核。
    assert "reviewed" in {item["id"] for item in cashier_cases}  # 防止签核指纹错误包括同步时间。
