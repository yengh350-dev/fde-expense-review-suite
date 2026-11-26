"""FastAPI合成演示接口：鉴权、知识、Harness和人工意见。""" # 所有对外错误统一封装。
import sqlite3 # 识别本地持久化异常并返回安全错误。
from pathlib import Path # 解析同源静态页面位置。
from typing import Literal # 固定业务动作，禁止任意工具调用。
from fastapi import Depends, FastAPI, Header, Query, Request # 仅使用指定Web框架。
from fastapi.exceptions import RequestValidationError # 参数错误也遵守统一响应契约。
from fastapi.responses import JSONResponse # 统一JSON响应。
from fastapi.staticfiles import StaticFiles # 提供原生网页，不增加前端框架。
from pydantic import BaseModel, ConfigDict, Field # 请求体严格拒绝额外字段。
from starlette.exceptions import HTTPException # 同时覆盖404和405。
from .core import AppError, Security, Store, load_settings # 配置、鉴权和事务复用。
from .domain import Engine # Harness规则层与知识检索。


class StrictBody(BaseModel): # 所有POST请求继承严格契约。
    """不接受客户端自报身份、来源、阈值或未定义动作。""" # 拒绝额外字段优先于业务处理。
    model_config = ConfigDict(extra="forbid", strict=True) # 避免类型转换和越权字段被忽略。


class LoginBody(StrictBody): # 登录只接受最小凭据。
    """用户名和密码只用于当前登录校验。""" # 不记录到审计或日志。
    username: str = Field(min_length=1, max_length=80) # 限定账号输入大小。
    password: str = Field(min_length=1, max_length=256) # 限定密码输入大小。


class PrecheckBody(StrictBody): # 预检查不能携带来源数据。
    """单据ID和幂等键均绑定可信会话。""" # action固定只读预检查。
    case_id: str = Field(pattern=r"^[A-Za-z0-9_-]{1,80}$") # 单据标识不接受路径或SQL表达式。
    request_id: str = Field(pattern=r"^[A-Za-z0-9_.:-]{1,128}$") # 幂等键不可为空或无限增长。
    action: Literal["precheck"] = "precheck" # 禁止付款、代签和写入动作。


class ConfirmBody(StrictBody): # 确认仅记录预检查意见。
    """不得上传复核签名或修改单据状态。""" # 与源系统签核分离。
    decision: Literal["acknowledge", "return"] # 同意意见或退回意见均非审批。
    note: str = Field(default="", max_length=300) # 人工备注长度受控。


def success(data): # 所有成功响应统一封装。
    """入参：JSON兼容数据；出参：统一成功字典；失败：序列化由框架处理。""" # 中文函数契约。
    return {"ok": True, "data": data, "error": {"code": "", "msg": ""}} # 成功也保留固定error结构。


def failure(status, code, message): # 所有失败响应统一封装。
    """入参：HTTP状态、错误码和安全文案；出参：JSONResponse；失败：不返回内部异常。""" # 中文函数契约。
    return JSONResponse(status_code=status, content={"ok": False, "data": None, "error": {"code": code, "msg": message}}) # 错误数据必须为null。


def create_app(config_path=None, database_path=None): # 可重复构建独立测试实例。
    """入参：可选配置和数据库路径；出参：FastAPI应用；失败：配置或密钥错误阻止启动。""" # 中文函数契约。
    settings, database = load_settings(config_path, database_path) # 统一配置入口，工厂参数方便测试。
    security = Security(settings) # 缺密钥不能创建伪安全服务。
    engine = Engine(settings) # 只从服务端构造合成来源。
    store = Store(database, security) # 本地持久化用于幂等与审计。
    application = FastAPI(title=settings["app"]["title"], docs_url=None, redoc_url=None, openapi_url=None) # 避免未包装的默认文档端点。
    application.state.settings = settings # 仅供进程内测试和诊断，不暴露HTTP配置接口。
    application.state.cases = engine.cases # 客户端不能通过接口修改来源。
    application.state.engine = engine # 允许测试检查确定性规则。
    application.state.store = store # 允许验证持久幂等记录。
    application.state.security = security # 仅进程内可见，不返回secret。

    @application.exception_handler(AppError) # 可预期业务错误固定封装。
    async def app_error(request, exc): # 统一返回错误码和安全中文文案。
        """入参：请求和业务异常；出参：统一错误响应；失败：不暴露堆栈。""" # 中文函数契约。
        return failure(exc.status, exc.code, exc.message) # 不输出异常中的敏感上下文。

    @application.exception_handler(PermissionError) # 权限错误不泄露来源。
    async def permission_error(request, exc): # 权限在数据返回前拦截。
        """入参：请求和权限异常；出参：403统一响应；失败：不包含单据来源。""" # 中文函数契约。
        return failure(403, "DENIED", "无权访问该对象或执行该动作") # 不区分不存在与越权单据。

    @application.exception_handler(RequestValidationError) # 拒绝错误类型和额外字段。
    async def validation_error(request, exc): # 不回显原始请求以免泄露密码。
        """入参：请求和参数异常；出参：422统一响应；失败：不回显输入。""" # 中文函数契约。
        return failure(422, "VALIDATION_ERROR", "请求字段、类型或长度不符合接口契约") # 不使用含password的默认详情。

    @application.exception_handler(HTTPException) # 路由和方法错误统一契约。
    async def http_error(request, exc): # 不透出框架内部错误内容。
        """入参：请求和HTTP异常；出参：统一错误响应；失败：使用安全通用文案。""" # 中文函数契约。
        code = {404: "NOT_FOUND", 405: "METHOD_NOT_ALLOWED"}.get(exc.status_code, "HTTP_ERROR") # 常见路由错误稳定编码。
        message = {404: "接口或资源不存在", 405: "该接口不支持此请求方法"}.get(exc.status_code, "请求无法完成") # 统一中文错误。
        return failure(exc.status_code, code, message) # 不返回未包装detail字段。

    @application.exception_handler(sqlite3.Error) # 数据库故障不能伪造业务成功。
    async def database_error(request, exc): # 不暴露本地数据库路径。
        """入参：请求和存储异常；出参：503统一响应；失败：不承诺已保存。""" # 中文函数契约。
        return failure(503, "STORAGE_UNAVAILABLE", "本地审计存储不可用，请保留人工流程并联系秦芮") # 失败转人工。

    @application.exception_handler(Exception) # 兜底异常仍遵守统一结构。
    async def internal_error(request, exc): # 不返回堆栈或凭据。
        """入参：请求和未知异常；出参：500统一响应；失败：安全停止并转人工。""" # 中文函数契约。
        return failure(500, "INTERNAL_ERROR", "系统暂时无法完成预检查，请保留人工流程并联系秦芮") # 不把内部异常变为建议。

    def current_user(authorization: str | None = Header(default=None)): # 使用请求头bearer会话。
        """入参：Authorization头；出参：可信用户；失败：缺失或无效会话返回401。""" # 中文函数契约。
        return security.authenticate(authorization) # 不接收请求体中的身份字段。

    @application.get("/api/health") # 健康检查不需要业务权限。
    def health(): # 只提供无敏感配置的服务状态。
        """入参：无；出参：中文标题、合成模式及来源版本；失败：不返回密钥配置。""" # 中文函数契约。
        return success({"title": settings["app"]["title"], "mode": settings["app"]["mode"], "model_enabled": False, "source_commit": settings["app"]["source_commit"]}) # 明确没有模型调用。

    @application.post("/api/auth/login") # 会话入口仅接受账号密码。
    def login(body: LoginBody, request: Request): # 连接地址不信任转发头。
        """入参：登录体和请求；出参：bearer会话及公开用户；失败：401、422或429。""" # 中文函数契约。
        client = request.client.host if request.client else "local" # 不允许客户端头部绕过限流。
        return success(security.login(body.username, body.password, client)) # 凭据不写审计。

    @application.get("/api/session") # 当前身份由服务端会话恢复。
    def session(user=Depends(current_user)): # 前端无需保存角色权限副本。
        """入参：可信会话用户；出参：公开用户；失败：鉴权失败401。""" # 中文函数契约。
        return success(security.public_user(user)) # 不暴露password_env。

    @application.get("/api/cases") # 返回当前角色可读样本。
    def cases(user=Depends(current_user)): # 本人、项目及出纳签核边界统一过滤。
        """入参：可信用户；出参：可见合成摘要数组；失败：无会话401，无正文权限空数组。""" # 中文函数契约。
        return success(engine.case_summaries(user)) # 管理和审计不能借此读取单据。

    @application.post("/api/prechecks") # 只有只读预检查动作。
    def precheck(body: PrecheckBody, user=Depends(current_user)): # Pydantic拒绝identity和snapshot额外字段。
        """入参：单据ID、幂等键和用户；出参：规则运行；失败：403、409或422。""" # 中文函数契约。
        return success(store.precheck(engine, user, body.case_id, body.request_id)) # 规则结果与审计原子提交。

    @application.get("/api/prechecks/{run_id}") # 查询也必须重新验源。
    def get_precheck(run_id: str, user=Depends(current_user)): # 不直接返回数据库缓存。
        """入参：运行ID和用户；出参：当前安全运行；失败：401、403或404。""" # 中文函数契约。
        return success(store.get(engine, user, run_id)) # 时效和制度失效立即阻断。

    @application.post("/api/prechecks/{run_id}/confirm") # 人工确认是意见记录。
    def confirm(run_id: str, body: ConfirmBody, user=Depends(current_user)): # 禁止代签、审批及上传签核。
        """入参：运行ID、意见和审核员；出参：原运行附意见；失败：403、409或422。""" # 中文函数契约。
        return success(store.confirm(engine, user, run_id, body.decision, body.note)) # 不修改源单状态。

    @application.get("/api/knowledge/graph") # 固定路径在动态检索前声明。
    def knowledge_graph(user=Depends(current_user)): # 关系双端都必须在授权范围。
        """入参：可信用户；出参：授权条款节点与边；失败：401或空图。""" # 中文函数契约。
        return success(engine.graph(user)) # 不泄露隐藏条款关系。

    @application.get("/api/knowledge") # 检索仅使用本地有来源知识。
    def knowledge(q: str = Query(default="", max_length=200), user=Depends(current_user)): # 查询长度受控。
        """入参：关键词和用户；出参：稳定评分及引用数组；失败：401或422，无匹配空数组。""" # 中文函数契约。
        return success(engine.knowledge(user, q)) # 不调用外部模型或搜索服务。

    @application.get("/api/audit") # 脱敏审计独立授权。
    def audit(user=Depends(current_user)): # 只允许审计和技术管理角色。
        """入参：可信用户；出参：脱敏审计索引；失败：401或403。""" # 中文函数契约。
        return success(store.audit_rows(user)) # 不包含员工姓名、密码、令牌、附件及备注。

    web = Path(__file__).resolve().parents[1] / "web" # 前后端同源无需跨域中间件。
    if web.is_dir(): # 测试或精简包没有网页时仍能启动API。
        application.mount("/", StaticFiles(directory=web, html=True), name="web") # 放在API之后，静态页面使用相对/api。
    return application # 工厂返回独立应用和数据库实例。


app = create_app() # uvicorn app.main:app 的标准入口，缺安全配置时拒绝启动。
