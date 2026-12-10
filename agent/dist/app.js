"use strict"; // 使用严格模式，避免隐式全局变量。
const state = { demo: false, token: "", user: null, page: "cases", cases: [], selected: "", result: null, query: "", busy: false, generation: 0, requestIds: new Map(), demoRuns: new Map(), demoKeys: new Map(), demoAudit: [], noticeTimer: null }; // 会话和演示记录仅保存在内存，不写浏览器存储。
const roles = { employee: { name: "林亦舟", subject: "EMP001", label: "员工 · 林亦舟", projects: ["PRJ001"] }, reviewer: { name: "唐映秋", subject: "REV001", label: "审核员 · 唐映秋", projects: ["PRJ001"] }, cashier: { name: "叶书", subject: "CASH001", label: "出纳 · 叶书", projects: ["PRJ001"] }, auditor: { name: "傅景", subject: "AUD001", label: "制度审计 · 傅景", projects: ["PRJ001"] }, admin: { name: "演示管理员", subject: "ADMIN001", label: "管理员 · 演示管理员", projects: [] }, technician: { name: "秦芮", subject: "TECH001", label: "技术 · 秦芮", projects: [] }, lead: { name: "顾明岚", subject: "LEAD001", label: "业务牵头 · 顾明岚", projects: [] } }; // 这些是显式模拟身份，不是生产授权。
const sampleTitles = { normal: "普通差旅单", missing: "缺少附件", allocation: "跨项目分摊", policy: "制度版本冲突", stale: "数据快照过期", foreign: "其他员工单据", reviewed: "已有可信演示复核", forged: "伪造复核引用" }; // 八种情境与后端夹具标识一致。
const scenarioLabels = { normal: "附件齐全 · 待预检查", missing: "缺件情境", allocation: "分摊边界情境", policy: "制度冲突情境", stale: "来源时效情境", foreign: "本人权限情境", reviewed: "可信合成签核情境", forged: "签核真实性情境" }; // 情境标签不提前声称规则已经执行。
const codeLabels = { READY_FOR_HUMAN_REVIEW: "等待人工意见", MISSING_DATA: "缺少必要材料", ALLOCATION_CONFLICT: "分摊冲突已阻断", POLICY_CONFLICT: "制度冲突已阻断", STALE_SOURCE: "来源过期已阻断", EVENT_CONFLICT: "签核或事件冲突", UNTRUSTED_SIGNOFF: "签核来源不可信", SOURCE_CHANGED: "来源变化已阻断" }; // 规则代码与业务可读文案分开。
const stateLabels = { submitted: "已提交", supplemented: "已补交", initial_checked: "已初审", reviewed: "已有演示复核", unknown: "未核验" }; // 补交不会被展示成复核或付款。
const stepLabels = { passed: "已通过", blocked: "已阻断", failed: "失败", pending: "待人工", skipped: "未执行" }; // 轨迹状态始终有文字说明。
const demoStartedAt = Date.now(); // 合成快照相对进入页面的时间构建，避免固定日期失效。
const knowledgeItems = [ // 合成知识与后端受控制度保持一致，不冒充客户原文。
  { id: "K001", title: "差旅附件清单", text: "境内普通差旅预检查需要项目编码、发票和出差申请；缺项交唐映秋补核。", version: "demo-v1", effective: "2026-01-01T00:00:00Z", source_id: "SYNTHETIC-POLICY-001", relates: ["K002", "K003"] }, // 附件条款保留可追溯来源。
  { id: "K002", title: "金额与分摊边界", text: "金额使用整数分；分摊必须合计相等且只属于本单项目，跨项目转人工，不自动分配。", version: "demo-v1", effective: "2026-01-01T00:00:00Z", source_id: "SYNTHETIC-POLICY-001", relates: ["K001", "K003"] }, // 金额以整数分核对。
  { id: "K003", title: "人工确认与可信交接", text: "补交和初审不等于复核；只有可信演示签核可供交接查看，预检查意见确认不产生审批或付款。", version: "demo-v1", effective: "2026-01-01T00:00:00Z", source_id: "SYNTHETIC-POLICY-001", relates: ["K001"] }, // 人工意见与业务审批明确分开。
]; // 知识条目结束。
/** 入参：标签、类名和文本；出参：安全的 DOM 元素；失败：无效标签由浏览器抛错。 */
function element(tag, className = "", textValue = "") { // 统一使用 textContent，避免输入被解释成 HTML。
  const node = document.createElement(tag); if (className) node.className = className; if (textValue !== "") node.textContent = String(textValue); return node; // 仅在静态代码中选择标签与样式。
} // 元素工具结束。
/** 入参：图标名称；出参：不含交互的 SVG 图标；失败：未知名称使用单据图标。 */
function icon(name) { // 图标路径是项目手写常量，不接受外部标记。
  const paths = { document: "M6 3h8l4 4v14H6z M14 3v5h4 M9 12h6 M9 16h6", cases: "M4 5h16v15H4z M8 3v4 M16 3v4 M4 10h16 M8 14h3 M8 17h6", book: "M3 4h7l2 2 2-2h7v15h-7l-2 2-2-2H3z M12 6v15", audit: "M5 3h14v18H5z M8 8h8 M8 12h8 M8 16h4", shield: "M12 3l8 3v6c0 5-8 9-8 9s-8-4-8-9V6z M8 12l3 3 5-6", check: "M5 12l4 4 10-10", login: "M9 3h11v18H9 M3 12h11 M10 8l4 4-4 4", search: "M17 17l4 4 M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0" }; // 单一笔画系统服务导航与状态。
  const node = document.createElementNS("http://www.w3.org/2000/svg", "svg"); node.setAttribute("viewBox", "0 0 24 24"); node.setAttribute("class", "icon"); node.setAttribute("aria-hidden", "true"); const path = document.createElementNS("http://www.w3.org/2000/svg", "path"); path.setAttribute("d", paths[name] || paths.document); node.append(path); return node; // 禁止图标被读屏重复朗读。
} // 图标工具结束。
/** 入参：动作、文案与样式；出参：原生按钮；失败：无业务异常。 */
function button(action, label, style = "", iconName = "") { // 事件委托只读取静态动作标识。
  const node = element("button", "button " + style); node.type = "button"; node.dataset.action = action; if (iconName) node.append(icon(iconName)); node.append(document.createTextNode(label)); return node; // 文案永远作为文本插入。
} // 按钮工具结束。
/** 入参：无；出参：项目品牌元素；失败：无业务异常。 */
function brand() { // 保留原平台青绿品牌与中文用途。
  const node = element("div", "brand"); const mark = element("div", "brand-mark"); mark.append(icon("document")); const copy = element("div"); copy.append(element("strong", "", "报销审核协作"), element("span", "", "澄岳研究院 · 合成训练")); node.append(mark, copy); return node; // 品牌不包含未验证的生产主张。
} // 品牌构建结束。
/** 入参：字符串或数字；出参：人民币金额；失败：非法金额显示未提供。 */
function money(cents) { // 金额输入必须为整数分。
  return Number.isSafeInteger(cents) ? new Intl.NumberFormat("zh-CN", { style: "currency", currency: "CNY" }).format(cents / 100) : "未提供"; // 不通过浮点输入猜补业务金额。
} // 金额格式化结束。
/** 入参：ISO 时间；出参：本地可读时间；失败：非法时间保留原始文本。 */
function dateText(value) { // 页面按访问者设备时区显示并注明本地时间。
  const date = new Date(value); return Number.isNaN(date.getTime()) ? String(value || "未提供") : date.toLocaleString("zh-CN", { hour12: false }) + "（本地）"; // 原始时间仍可在来源结果中复核。
} // 时间格式化结束。
/** 入参：消息和是否为错误；出参：无；失败：页面缺少提示区时静默跳过。 */
function notify(message, error = false) { // 反馈不改变业务状态。
  const node = document.getElementById("notice"); if (!node) return; clearTimeout(state.noticeTimer); node.textContent = message; node.className = "notice" + (error ? " error" : ""); node.hidden = false; state.noticeTimer = setTimeout(hideNotice, 6500); // 延迟隐藏不影响用户完成任务。
} // 提示工具结束。
/** 入参：无；出参：无；失败：提示区不存在时跳过。 */
function hideNotice() { const node = document.getElementById("notice"); if (node) node.hidden = true; } // 定时器只负责清除视觉提示。
/** 入参：标题和说明；出参：可读空态；失败：无业务异常。 */
function emptyState(title, description, compact = false) { // 空态说明继续操作的条件。
  const node = element("div", "empty-state" + (compact ? " compact" : "")); node.append(element("h3", "", title), element("p", "", description)); return node; // 不用伪数据填补权限和网络失败。
} // 空态工具结束。
/** 入参：错误码和文案；出参：标准 Error；失败：无额外异常。 */
function problem(code, message) { const error = new Error(message); error.code = code; return error; } // 统一保留后端错误码以便排查。
/** 入参：API 路径、方法与可选 JSON；出参：统一接口 data；失败：抛出可读错误，不切换模拟。 */
async function request(path, method = "GET", payload = null) { // 真实会话只请求同源 API，防止令牌发往任意地址。
  if (state.demo) return demoRequest(path, method, payload); const generation = state.generation; // 真实请求绑定当前会话代次。
  const headers = { "Content-Type": "application/json" }; if (state.token) headers.Authorization = "Bearer " + state.token; let response; // 令牌只保存在本页内存。
  try { response = await fetch("/api" + path, { method, headers, body: payload === null ? undefined : JSON.stringify(payload), signal: AbortSignal.timeout(12000), cache: "no-store", credentials: "omit" }); } catch (error) { throw problem("CONNECTION_FAILED", "无法连接 FastAPI 后端，请先在本地启动服务；也可返回入口主动选择合成演示。"); } // 网络失败不能伪装成成功结果。
  let data; try { data = await response.json(); } catch (error) { throw problem("INVALID_RESPONSE", "当前站点未返回 API 结构；静态演示网址不包含 FastAPI 后端。"); } // 非 JSON 响应保持真实失败。
  if (!response.ok || data.ok !== true) { const code = data.error?.code || "REQUEST_FAILED"; if (response.status === 401 && state.token && generation === state.generation) { resetSession(); renderEntry(); } throw problem(code, data.error?.msg || "请求未完成，请检查服务与权限后重试。"); } return data.data; // 失效会话立即清除，禁止继续展示受保护内容。
} // API 请求工具结束。
/** 入参：无；出参：无；失败：无业务异常；清除全部会话派生数据，防止跨模式携带结果。 */
function resetSession() { state.generation++; state.demo = false; state.token = ""; state.user = null; state.page = "cases"; state.cases = []; state.selected = ""; state.result = null; state.query = ""; state.busy = false; state.requestIds.clear(); state.demoRuns.clear(); state.demoKeys.clear(); state.demoAudit.length = 0; clearTimeout(state.noticeTimer); hideNotice(); } // 登出、会话失效和进入新模式共用同一清理边界。
/** 入参：无；出参：无；失败：DOM 构造异常由浏览器报告。 */
function renderEntry() { // 本地站点的首页和退出后的页面共用入口。
  const root = document.getElementById("app"); root.replaceChildren(); const entry = element("main", "entry"); entry.id = "main"; entry.append(brand()); const grid = element("div", "entry-grid"); const copy = element("section", "entry-copy"); copy.append(element("h1", "", "让每一步报销预检查，都有据可查。"), element("p", "", "核对缺项、制度版本与单据状态，把需要判断的地方交给具名审核员。这里演示的是流程与边界，不是自动审批。")); // 首屏用具体任务说明产品。
  const proof = element("div", "entry-proof"); for (const text of ["确定性规则核对，来源与版本逐项保留", "身份与项目先授权，异常即停止建议", "人工确认预检查意见，不审批、不付款"]) { const row = element("p"); row.append(icon("check"), element("span", "", text)); proof.append(row); } copy.append(proof); // 能力清单只表达已经实现的范围。
  const hostedDemo = document.body.dataset.siteMode === "demo";
  const panel = element("section", "entry-panel"); panel.setAttribute("aria-label", hostedDemo ? "合成数据演示" : "选择演示或本地服务"); panel.append(element("h2", "", "查看合成数据演示"), element("p", "muted small", "无需账户。运算与记录仅在当前页面内存中运行，未连接 FastAPI，也不具备真实用户权限。"), button("enter-demo", "进入浏览器合成演示", "primary", "login"), element("p", "field-note", "刷新即清除记录，请勿输入真实报销信息。"));
  if (!hostedDemo) {
    panel.append(element("div", "divider", "或登录本地 FastAPI"));
    const form = element("form"); form.id = "login-form"; const username = field("用户名", "username", "text", "例如 reviewer"); username.input.autocomplete = "username"; const password = field("密码", "password", "password", "启动脚本生成的演示密码"); password.input.autocomplete = "current-password"; const submit = button("", "登录本地服务"); submit.type = "submit"; form.append(username.node, password.node, submit); const error = element("p", "form-error"); error.id = "login-error"; error.setAttribute("role", "alert"); form.append(error); panel.append(form); // 登录表单只在本地入口显示。
  }
  grid.append(copy, panel); entry.append(grid, element("footer", "entry-foot", "报销审核协作智能体 MVP · 仅使用合成训练数据 · 模型调用关闭 · 真实 ERP / SSO / 审批 / 付款尚未接入")); root.append(entry);
} // 入口渲染结束。
/** 入参：标签、名称、类型和占位；出参：标签容器和输入；失败：无业务异常。 */
function field(label, name, type = "text", placeholder = "") { // 每个输入具有可读的持久标签。
  const node = element("label", "field", label); const input = element("input"); input.name = name; input.type = type; input.placeholder = placeholder; input.required = true; input.maxLength = type === "password" ? 256 : 80; node.append(input); return { node, input }; // 使用原生约束作为第一层交互校验。
} // 表单字段工具结束。
/** 入参：无；出参：无；失败：异常交由事件处理器提示。 */
function renderShell() { // 登录与切换演示身份后重建公共框架。
  const root = document.getElementById("app"); root.replaceChildren(); const shell = element("div", "shell"); const sidebar = element("aside", "sidebar"); sidebar.append(brand()); const navigation = element("nav"); navigation.setAttribute("aria-label", "主导航"); const entries = [["cases", "报销预检查", "cases"], ["knowledge", "知识库", "book"], ["audit", "脱敏审计", "audit"], ["boundaries", "系统边界", "shield"]]; for (const entry of entries) { const item = button("navigate", entry[1], "", entry[2]); item.className = "nav-button"; item.dataset.page = entry[0]; if (entry[0] === state.page) item.setAttribute("aria-current", "page"); navigation.append(item); } sidebar.append(navigation); // 导航链接的当前状态可被读屏识别。
  const note = element("div", "sidebar-note"); note.append(element("strong", "", "只读预检查 · 人工确认"), element("p", "", "意见记录不会改变原单状态，系统始终保留人工责任。"), element("span", "", "模型调用：关闭")); sidebar.append(note); const wrap = element("div", "main-wrap"); const bar = element("header", "topbar"); bar.append(element("span", "", "澄岳研究院 / 境内普通差旅")); const account = element("div", "account"); // 重要业务边界固定在工作台结构内。
  if (state.demo) { const label = element("label", "small", "演示身份 "); const select = element("select", "role-select"); select.id = "demo-role"; select.setAttribute("aria-label", "切换演示身份，非真实授权"); for (const role of Object.keys(roles)) { const option = element("option", "", roles[role].label); option.value = role; option.selected = role === state.user.role; select.append(option); } label.append(select); account.append(label); } else account.append(element("span", "", state.user.name + " · " + (roles[state.user.role]?.label.split(" · ")[0] || state.user.role))); account.append(button("logout", state.demo ? "退出演示" : "退出登录", "quiet")); bar.append(account); wrap.append(bar); // 真实会话不提供客户端角色选择。
  const banner = element("div", "mode-banner" + (state.demo ? "" : " live")); banner.append(icon("shield"), element("span", "", state.demo ? "浏览器合成演示 · 运算与记录只在本页内存中，未连接 FastAPI；身份切换仅用于演示。" : "本地 FastAPI · 合成数据与服务端权限校验，尚未接入真实业务系统。")); wrap.append(banner); const main = element("main"); main.id = "main"; main.tabIndex = -1; wrap.append(main, element("footer", "footer", "合成训练数据 · 规则解释非模型生成 · 不审批、不付款、不写 ERP")); shell.append(sidebar, wrap); root.append(shell); // 模式状态在任何页面都持续可见。
} // 工作台公共框架结束。
/** 入参：标题和说明；出参：当前主内容区；失败：主区缺失时由调用者恢复入口。 */
function pageHeading(title, description) { // 所有页面共享清楚的标题层级。
  const main = document.getElementById("main"); main.replaceChildren(); const heading = element("div", "page-heading"); const copy = element("div"); copy.append(element("h1", "", title), element("p", "", description)); heading.append(copy, element("span", "scope-label", "合成项目 PRJ001")); main.append(heading); return main; // 范围标签只代表演示数据。
} // 页面标题工具结束。
/** 入参：无；出参：Promise<void>；失败：显示错误和恢复动作，不生成假数据。 */
async function loadPage() { // 每次加载以代次令牌防止旧请求覆盖新身份页面。
  const generation = ++state.generation; renderShell(); const title = { cases: ["报销预检查", "核对缺项与制度依据，保留每一步的判断。"], knowledge: ["知识库", "检索合成制度条款，核对来源、版本与关系。"], audit: ["脱敏审计", "查看最小化操作索引，不展示密码、附件或备注正文。"], boundaries: ["系统边界", "明确当前能做什么，以及哪些工作仍需真实项目验证。"] }[state.page]; const main = pageHeading(title[0], title[1]); // 页面文字不依赖服务器返回的 HTML。
  if (state.page === "boundaries") { renderBoundaries(main); return; } main.append(emptyState("正在读取", "正在校验当前身份可访问的合成数据。")); // 载入期间不显示上一身份的数据。
  try { if (state.page === "cases") { const cases = await request("/cases"); if (generation !== state.generation) return; state.cases = cases; if (!cases.some(isSelectedCase)) { state.selected = cases[0]?.id || ""; state.result = null; } renderCases(main); } else if (state.page === "knowledge") { const results = await Promise.all([request("/knowledge?q=" + encodeURIComponent(state.query)), request("/knowledge/graph")]); if (generation !== state.generation) return; renderKnowledge(main, results[0], results[1]); } else { const rows = await request("/audit"); if (generation !== state.generation) return; renderAudit(main, rows); } } catch (error) { if (generation !== state.generation || !state.user) return; pageHeading(title[0], title[1]).append(emptyState(error.code === "DENIED" ? "当前角色没有调阅权限" : "数据尚未读取", error.message)); notify(error.message, true); } // 权限和网络失败始终保留真实状态。
} // 页面加载结束。
/** 入参：单据摘要；出参：是否为当前选择；失败：无业务异常。 */
function isSelectedCase(item) { return item.id === state.selected; } // 命名谓词便于复用与审查。
/** 入参：主内容元素；出参：无；失败：缺少可见单据时展示权限空态。 */
function renderCases(main) { // 列表由服务端已授权摘要或明确演示模式提供。
  while (main.children.length > 1) main.lastChild.remove(); if (!state.cases.length) { main.append(emptyState("当前身份没有可读取的单据", "管理员、技术、审计和业务牵头不因角色名称自动获得单据正文权限。可在相应导航查看已授权功能。")); return; } const workspace = element("div", "workspace"); const list = element("aside", "case-list"); const heading = element("div", "list-heading"); heading.append(element("h2", "", "合成单据"), element("span", "small muted", state.cases.length + " 笔可见")); list.append(heading); const items = element("div", "case-items"); // 不向用户透露未授权单据数量。
  for (const item of state.cases) { const row = element("button", "case-button"); row.type = "button"; row.dataset.action = "select-case"; row.dataset.caseId = item.id; row.setAttribute("aria-pressed", String(item.id === state.selected)); row.append(element("span", "case-title", item.title)); const meta = element("span", "case-meta"); meta.append(element("span", "", item.employee), element("span", "amount", money(item.amount_cents))); row.append(meta, element("span", "case-hint", scenarioLabels[item.scenario] || "合成训练情境")); items.append(row); } list.append(items); workspace.append(list); const detail = element("section", "detail"); detail.id = "case-detail"; detail.setAttribute("aria-live", "polite"); workspace.append(detail); main.append(workspace); renderDetail(detail); // 一处详情面板保持内容连贯。
} // 单据列表渲染结束。
/** 入参：详情容器；出参：无；失败：选择失效时展示空态。 */
function renderDetail(detail) { // 每次更新只重建业务详情，避免导航失焦。
  detail.replaceChildren(); const item = state.cases.find(isSelectedCase); if (!item) { detail.append(emptyState("请选择单据", "从左侧选择一笔已授权的合成单据。")); return; } const top = element("div", "detail-top"); const title = element("div"); title.append(element("h2", "", item.title), element("span", "mono muted", "SYN-" + item.id.toUpperCase() + " · 明确标记为合成数据")); const newRound = state.result?.code === "SOURCE_CHANGED"; const run = button(newRound ? "new-run" : "run", state.busy ? "正在执行预检查…" : newRound ? "按当前来源新建预检查" : state.result ? "重新核对当前来源" : "运行预检查", "primary", "check"); run.disabled = state.busy || !["employee", "reviewer"].includes(state.user.role); top.append(title, run); detail.append(top); // 角色无权运行时控件禁用，后端仍独立校验。
  const meta = element("dl", "meta-grid"); const fields = [["报销金额", money(item.amount_cents)], ["员工编码", item.employee], ["授权项目", item.project], ["来源状态", stateLabels[item.observed_state] || item.observed_state], ["快照同步时间", dateText(item.synced_at)], ["执行方式", "确定性规则 · 无模型调用"]]; for (const entry of fields) { const group = element("div"); group.append(element("dt", "", entry[0]), element("dd", entry[0] === "报销金额" ? "amount" : "", entry[1])); meta.append(group); } detail.append(meta); // 补交和演示签核状态不被升级为通过。
  if (!state.result) { detail.append(emptyState("尚未运行预检查", "点击“运行预检查”，依次核验权限、来源时效、制度版本、材料分摊和事件签核；任何异常都会停止建议。", true)); if (state.user.role === "cashier") detail.append(element("p", "safety-line", "出纳只能查看具备可信合成复核的交接单，不能代替审核员执行预检查或审批。")); return; } renderResult(detail, state.result); // 只有返回的真实运行结果才进入轨迹与来源。
} // 单据详情渲染结束。
/** 入参：详情容器和运行结果；出参：无；失败：不完整可选字段显示为空，不构造推断。 */
function renderResult(detail, result) { // 规则输出保持只读，任何生成解释不能覆盖结果。
  const ready = result.code === "READY_FOR_HUMAN_REVIEW"; const head = element("div", "section-head"); head.append(element("h3", "", "预检查结果"), element("span", "pill " + (ready ? "warning" : "danger"), codeLabels[result.code] || result.code)); detail.append(head, element("p", "result-summary", result.explanation), element("p", "small muted", "人工责任人：" + (result.owner || "待明确") + (result.duplicate ? " · 已复用同一幂等结果，并重新核对来源" : ""))); // 正常结果也明确需要人工，而非显示批准。
  if (result.missing?.length) { const list = element("ul", "findings"); const labels = { invoice: "缺少发票", travel_application: "缺少出差申请", project_code: "缺少项目编码", malformed_source: "来源结构或时间格式异常" }; for (const key of result.missing) list.append(element("li", "", labels[key] || String(key))); detail.append(list); } const stepsHead = element("div", "section-head"); stepsHead.append(element("h3", "", "Harness 执行轨迹"), element("span", "small muted", "顺序执行 · 异常即停")); detail.append(stepsHead); const steps = element("ol", "steps"); let index = 0; for (const step of result.steps || []) { const row = element("li", "step"); const copy = element("div"); copy.append(element("strong", "", step.name), element("p", "", step.detail)); row.append(element("span", "step-index", ++index), copy, element("span", "step-state " + step.state, stepLabels[step.state] || step.state)); steps.append(row); } detail.append(steps); // 不渲染虚构的进度或未执行步骤通过状态。
  const refsHead = element("div", "section-head"); refsHead.append(element("h3", "", "依据与版本"), element("span", "small muted", (result.source_refs || []).length + " 条引用")); detail.append(refsHead); const refs = element("ul", "evidence-list"); for (const ref of result.source_refs || []) { const row = element("li"); row.append(element("strong", "mono", ref.source_id), element("span", "", "版本 " + ref.version + " · 字段 " + ref.field + (ref.effective ? " · 生效 " + ref.effective.slice(0, 10) : ""))); refs.append(row); } if (!refs.children.length) refs.append(element("li", "muted", "当前结果没有可返回的授权来源，不猜补依据。")); detail.append(refs, element("p", "safety-line", "业务写入：未执行 · 自动批准：否 · 仍需人工负责"), element("p", "mono muted small", "运行编号：" + result.id)); // 运行标识可用于核验，不包含密钥。
  if (ready) renderConfirmation(detail, result); // 任何已阻断结果都不展示可确认按钮。
} // 结果渲染结束。
/** 入参：详情与结果；出参：无；失败：无权限时仅展示原因。 */
function renderConfirmation(detail, result) { // 人工确认只记录预检查意见，不能伪造财务签核。
  const section = element("section", "confirmation"); section.append(element("h3", "", "人工意见确认")); if (result.confirmation) { const box = element("div", "confirmed"); box.append(element("p", "", result.confirmation.decision === "return" ? "已记录退回核对意见" : "已记录预检查意见确认"), element("p", "small muted", result.confirmation.by + " · " + dateText(result.confirmation.at)), element("p", "small", result.confirmation.note || "未填写补充备注")); section.append(box, element("p", "safety-line", "原单状态未改变；意见确认不等于报销审批、可信业务复核或付款。")); detail.append(section); return; } section.append(element("p", "", "仅授权审核员可记录对他人单据的预检查意见；确认后仍须按原业务流程处理。")); // 界面说明与后端规则同时卡住权限。
  if (state.user.role !== "reviewer") { section.append(element("p", "muted small", "当前身份不能确认意见。演示时可切换为审核员后重新运行同一单据。")); detail.append(section); return; } const form = element("form"); form.id = "confirm-form"; const label = element("label", "field", "意见备注（可选，最多 300 字）"); const note = element("textarea"); note.name = "note"; note.maxLength = 300; note.placeholder = "仅填写合成演示意见，不输入真实姓名、账户或敏感附件内容。"; label.append(note); const actions = element("div", "form-actions"); const acknowledge = button("", "确认预检查意见", "primary"); acknowledge.type = "submit"; acknowledge.name = "decision"; acknowledge.value = "acknowledge"; const sendBack = button("", "退回继续核对", "danger"); sendBack.type = "submit"; sendBack.name = "decision"; sendBack.value = "return"; acknowledge.disabled = state.busy; sendBack.disabled = state.busy; actions.append(acknowledge, sendBack); form.append(label, actions); section.append(form); detail.append(section); // 确认只发送枚举决策与备注，不上传签核凭证。
} // 人工意见界面结束。
/** 入参：主区、检索结果和关系图；出参：无；失败：无匹配时显示可恢复空态。 */
function renderKnowledge(main, items, graph) { // 原文、版本和关系双端均由可见结果构造。
  while (main.children.length > 1) main.lastChild.remove(); const panel = element("section", "panel"); const search = element("form", "search"); search.id = "knowledge-search"; const label = element("label", "field", "检索制度条款"); const input = element("input"); input.name = "query"; input.value = state.query; input.maxLength = 200; input.placeholder = "例如：附件、分摊、人工确认"; const submit = button("", "检索依据", "primary", "search"); submit.type = "submit"; label.append(input); search.append(label, submit); panel.append(search); if (!items.length) panel.append(emptyState("未找到可用依据", "尝试“附件”“分摊”或清空关键词；当前角色没有项目授权时不会返回条款。")); // 无命中不编造回答。
  for (const item of items) { const row = element("article", "knowledge-row"); row.append(element("h3", "", item.title), element("p", "", item.text), element("small", "", item.id + " · " + item.source_id + " · " + item.version + " · 生效 " + item.effective.slice(0, 10)), element("small", "", "关键词匹配分：" + item.score + " · 合成制度原文，非模型生成")); panel.append(row); } main.append(panel); const relations = element("section", "panel"); relations.append(element("h2", "", "条款关系索引"), element("p", "muted small", "关系由受控条款登记提供，不是模型推断；只展示当前身份可访问的节点与关系。")); if (!graph.nodes.length) { relations.append(emptyState("没有授权关系节点", "项目授权为空时，不返回知识节点或关联边。")); main.append(relations); return; } const layout = element("div", "graph-layout"); const nodes = element("ul", "graph-nodes"); const labels = {}; for (const node of graph.nodes) { labels[node.id] = node.label; const row = element("li", "", node.label); row.append(element("small", "", node.id + " · 制度条款")); nodes.append(row); } const rows = []; for (const edge of graph.edges) rows.push([labels[edge.from] || edge.from, edge.label, labels[edge.to] || edge.to]); layout.append(nodes, dataTable(["来源条款", "关系", "关联条款"], rows)); relations.append(layout); main.append(relations); // 文字关系表比不可辨认的小型网络图更适合核验。
} // 知识库渲染结束。
/** 入参：列名和二维数据；出参：含可滚动区域的原生表格；失败：无业务异常。 */
function dataTable(columns, rows, className = "") { // 所有单元格值始终按纯文本输出。
  const wrapper = element("div", "table-wrap"); const table = element("table", className); const head = element("thead"); const header = element("tr"); for (const column of columns) { const cell = element("th", "", column); cell.scope = "col"; header.append(cell); } head.append(header); const body = element("tbody"); for (const values of rows) { const row = element("tr"); for (const value of values) row.append(element("td", "", value)); body.append(row); } table.append(head, body); wrapper.append(table); return wrapper; // 表头范围支持屏幕阅读器。
} // 通用表格工具结束。
/** 入参：主区与审计行；出参：无；失败：空记录时说明如何产生索引。 */
function renderAudit(main, rows) { // 不展示完整员工身份、备注、附件或令牌。
  while (main.children.length > 1) main.lastChild.remove(); const panel = element("section", "panel"); const head = element("div", "section-head"); head.append(element("h2", "", "操作索引"), button("refresh", "刷新记录")); panel.append(head, element("p", "small muted", state.demo ? "以下为本页内存中的模拟审计，刷新页面后清空；摘要仅供界面演示，不具备生产审计证明力。" : "以下来自本地 SQLite 的脱敏索引；未接入正式生产日志留存系统。")); if (!rows.length) panel.append(emptyState("尚无可显示的操作记录", "先以员工或审核员运行预检查，再切换到制度审计、管理员或技术角色查看。")); else { const values = []; for (const row of rows) values.push([dateText(row.at), String(row.actor_hash).slice(0, 16) + "…", row.action, row.run_id, codeLabels[row.code] || row.code]); panel.append(dataTable(["时间", "主体摘要", "动作", "运行编号", "结果"], values, "audit-table")); } main.append(panel); // 页面只裁短展示摘要，接口仍保留完整摘要。
} // 审计渲染结束。
/** 入参：主区；出参：无；失败：无业务异常。 */
function renderBoundaries(main) { // 将真实能力边界放入产品任务，而不是隐藏在交付说明。
  const panel = element("section", "panel"); panel.append(element("h2", "", "当前已实现")); const implemented = element("ul", "boundary-list"); for (const text of ["单项目组、境内普通差旅的确定性预检查，覆盖缺件、金额分摊、制度版本、来源时效和可信合成签核。", "本地 FastAPI 根据服务端配置验证身份与项目；员工、审核员、出纳、审计、技术、管理员和业务牵头具有不同边界。", "Harness 顺序轨迹、有出处的合成条款检索与关系索引、人工意见记录、SQLite 幂等和脱敏审计。", "此线上网址仅部署原生前端；主动进入浏览器演示后才执行模拟。FastAPI 后端需要在本地独立启动。", "每个结果固定为不自动批准、仍需人工、未写业务系统；人工确认仅是预检查意见。"]) implemented.append(element("li", "", text)); panel.append(implemented); main.append(panel); const limits = element("section", "panel"); limits.append(element("h2", "", "真实项目上线前仍需完成")); const list = element("ul", "boundary-list"); for (const text of ["真实制度原文、客户数据授权、字段映射、刷新时刻表、正式角色授权和独立用户验收。", "企业 SSO、ERP/OA 只读适配、真实可信签核、正式留存和删除策略。", "模型调用当前关闭，所有解释均为规则模板；不声称完成生成式 RAG、自动建图或真实模型评估。", "不支持发票验真、自动审批、付款、代签、余额或账户修改、ERP 回写、自动通知，以及向他人仓库提交 Issue 或 PR。", "演示中的“已补交”“已初审”不会被当成复核；演示签核不代表真实业务授权。"]) list.append(element("li", "", text)); limits.append(list); const source = element("p", "source-note", "业务依据：用户指定私有仓库 yengh350-dev/fde-expense-collaboration，固定版本 5e625bfdf9c6f8018119a99311f2d1b6f751e6aa。本项目是其合成报销预检查的工程化 MVP，不代表客户生产已上线或已验收。"); limits.append(source); main.append(limits); // 不展示未验证的业务收益或生产安全承诺。
} // 系统边界渲染结束。
/** 入参：路径、方法和请求体；出参：与 API 同形的数据；失败：模拟权限或状态错误直接抛错。 */
async function demoRequest(path, method, payload) { // 模拟只能在显式演示模式里调用，不能替代真实后端安全。
  const pathname = path.split("?")[0]; if (pathname === "/cases") return demoVisibleCases(); if (pathname === "/knowledge" || pathname === "/knowledge/graph") { const visible = state.user.projects.includes("PRJ001") ? knowledgeItems : []; if (pathname.endsWith("/graph")) { const nodes = []; const edges = []; for (const item of visible) { nodes.push({ id: item.id, label: item.title, type: "clause" }); for (const related of item.relates) edges.push({ from: item.id, to: related, label: "相关依据" }); } return { nodes, edges }; } const query = new URLSearchParams(path.split("?")[1] || "").get("q")?.trim().toLowerCase() || ""; const found = []; for (const item of visible) { const text = (item.title + item.text).toLowerCase(); let score = query ? 0 : 1; if (query && text.includes(query)) score += query.length + 1; for (let index = 0; index + 1 < query.length; index++) if (text.includes(query.slice(index, index + 2))) score += 1; if (score) found.push({ ...item, score }); } found.sort(sortKnowledge); return found; } // 本地检索不发送问题或条款到外部。
  if (pathname === "/audit") { if (!["admin", "auditor", "technician"].includes(state.user.role)) throw problem("DENIED", "当前角色无权读取脱敏审计，请切换到制度审计、管理员或技术角色。"); return state.demoAudit.slice().reverse(); } // 模拟也展现最小权限原则。
  if (pathname === "/prechecks" && method === "POST") { if (!["employee", "reviewer"].includes(state.user.role)) throw problem("DENIED", "当前演示身份不能执行预检查。"); const cases = demoVisibleCases(); const item = cases.find(matchRequestedCase); if (!item) throw problem("DENIED", "无权访问该合成单据。"); const key = state.user.subject + "|" + payload.request_id; const prior = state.demoKeys.get(key); if (prior && prior.case_id !== payload.case_id) throw problem("DUPLICATE_CONFLICT", "同一幂等键不能用于不同单据。"); const result = demoEvaluate(item); if (prior) { result.id = prior.id; result.duplicate = true; result.confirmation = result.code === "READY_FOR_HUMAN_REVIEW" ? prior.confirmation : null; } state.demoKeys.set(key, result); state.demoRuns.set(result.id, result); await demoAudit("precheck", result.id, result.code); return structuredClone(result); /** 入参：候选单据；出参：请求是否匹配；失败：无额外异常。 */ function matchRequestedCase(candidate) { return candidate.id === payload.case_id; } } // 同键重放重新核时效，不新增运行记录。
  if (pathname.startsWith("/prechecks/") && pathname.endsWith("/confirm") && method === "POST") { const id = pathname.split("/")[2]; const stored = state.demoRuns.get(id); if (!stored) throw problem("NOT_FOUND", "该预检查记录不存在。"); if (state.user.role !== "reviewer") throw problem("DENIED", "仅授权审核员可确认预检查意见。"); const item = demoVisibleCases().find(matchStoredCase); if (!item || item.employee === state.user.subject) throw problem("SELF_REVIEW_DENIED", "不能确认本人单据或未授权的单据。"); if (stored.code !== "READY_FOR_HUMAN_REVIEW" || demoEvaluate(item).code !== "READY_FOR_HUMAN_REVIEW") throw problem("NOT_CONFIRMABLE", "当前来源已阻断，不能确认意见。"); if (stored.confirmation) { if (stored.confirmation.by !== state.user.subject || stored.confirmation.decision !== payload.decision || stored.confirmation.note !== payload.note) throw problem("CONFIRMATION_CONFLICT", "该预检查已有不同意见，不能覆盖。"); return structuredClone(stored); } stored.confirmation = { by: state.user.subject, decision: payload.decision, note: payload.note, at: new Date().toISOString() }; stored.steps.push({ name: "预检查意见确认", state: "passed", detail: "已记录人工意见，原单状态、审批和付款均未改变" }); await demoAudit("confirm_opinion", id, payload.decision); return structuredClone(stored); /** 入参：候选单据；出参：已存运行是否匹配；失败：无额外异常。 */ function matchStoredCase(candidate) { return candidate.id === stored.case_id; } } // 所有确认仍只是浏览器内存中的模拟记录。
  throw problem("UNSUPPORTED_ACTION", "该操作不在浏览器合成演示范围。"); // 未实现接口不能返回虚构成功。
} // 显式模拟路由结束。
/** 入参：两个知识项；出参：稳定排序值；失败：无业务异常。 */
function sortKnowledge(first, second) { return second.score - first.score || first.id.localeCompare(second.id); } // 同分按稳定条款 ID 排序。
/** 入参：无；出参：当前演示身份可见摘要；失败：无项目权限返回空数组。 */
function demoVisibleCases() { // 浏览器模拟权限仅用于体验，不能当生产访问控制。
  const visible = []; const role = state.user.role; if (!["employee", "reviewer", "cashier"].includes(role)) return visible; for (const id of Object.keys(sampleTitles)) { if (role === "employee" && id === "foreign") continue; if (role === "cashier" && id !== "reviewed") continue; visible.push({ id, title: sampleTitles[id], employee: id === "foreign" ? "EMP002" : "EMP001", project: "PRJ001", amount_cents: 128000, observed_state: ["reviewed", "forged"].includes(id) ? "reviewed" : "supplemented", scenario: id, synced_at: new Date(demoStartedAt - (id === "stale" ? 86400000 : 60000)).toISOString() }); } return visible; // 不能从管理员身份推导正文权限。
} // 演示单据过滤结束。
/** 入参：可访问的合成单据；出参：固定安全标记的运行结果；失败：异常来源返回阻断结果。 */
function demoEvaluate(item) { // 模拟规则顺序与服务端一致，且不处理任意用户上传单据。
  const result = { id: crypto.randomUUID(), case_id: item.id, code: "READY_FOR_HUMAN_REVIEW", explanation: "字段预检查完成，仍需人工确认意见；不代表报销通过或付款。", owner: "唐映秋", missing: [], source_refs: [], steps: [{ name: "身份与项目授权", state: "passed", detail: "已按当前模拟身份过滤单据；此步骤不提供真实生产鉴权" }], observed_state: "unknown", handoff_eligible: false, duplicate: false, approved: false, human_required: true, business_write_performed: false, evaluated_at: new Date().toISOString(), confirmation: null }; // 固定禁止自动批准和业务写入。
  result.steps.push({ name: "读取合成快照", state: "passed", detail: "读取本页内置合成数据，未连接 FastAPI 或 ERP" }); for (const fieldName of ["project_code", "documents", "events", "policies"]) result.source_refs.push({ source_id: "SYNTHETIC-ERP-" + item.id, version: "demo-v1", field: fieldName }); // 授权之后才提供模拟来源。
  if (Date.now() - new Date(item.synced_at).getTime() > 43200000) return stopDemo(result, "STALE_SOURCE", "合成快照超出受控十二小时窗口，停止建议并交秦芮核对。", "秦芮"); result.steps.push({ name: "来源时效", state: "passed", detail: "快照位于演示的十二小时时效窗口内" }); // 浏览器输入不能放宽时效阈值。
  if (item.id === "policy") return stopDemo(result, "POLICY_CONFLICT", "制度来源或版本不唯一，不能自动选择，交傅景核对。", "傅景"); result.source_refs.push({ source_id: "SYNTHETIC-POLICY-001", version: "demo-v1", field: "trusted_policy", effective: "2026-01-01T00:00:00Z" }); result.steps.push({ name: "可信制度", state: "passed", detail: "合成条款与本页受控演示登记一致，未调用模型推断制度" }); // 依据缺失时禁止继续生成建议。
  if (item.id === "missing") { result.missing = ["invoice"]; return stopDemo(result, "MISSING_DATA", "缺少发票，停止建议并交唐映秋补核。", "唐映秋"); } if (item.id === "allocation") return stopDemo(result, "ALLOCATION_CONFLICT", "出现跨项目分摊，本轮不自动分配，交唐映秋核对。", "唐映秋"); result.steps.push({ name: "缺件与金额分摊", state: "passed", detail: "发票和出差申请齐全，整数分单项目分摊一致；未执行发票验真" }); // 附件类型齐全不等于票据已验真。
  if (item.id === "forged") return stopDemo(result, "UNTRUSTED_SIGNOFF", "复核引用不在可信合成签核登记中，不能因字符串存在而承认复核。", "傅景"); result.observed_state = item.observed_state; result.handoff_eligible = item.id === "reviewed"; result.steps.push({ name: "事件与签核", state: "passed", detail: "只报告来源状态；补交不等于复核，可信合成签核不代表真实业务授权" }, { name: "等待人工确认", state: "pending", detail: "唐映秋确认预检查意见，系统不审批、不付款、不修改原单" }); return result; // 正常结束也保留人工责任。
} // 浏览器确定性评估结束。
/** 入参：结果、代码、原因和责任人；出参：已阻断结果；失败：无业务异常。 */
function stopDemo(result, code, detail, owner) { result.code = code; result.explanation = detail; result.owner = owner; result.steps.push({ name: "安全阻断", state: "blocked", detail }); return result; } // 阻断后不伪造后续通过步骤。
/** 入参：动作、运行编号和代码；出参：Promise<void>；失败：密码学能力不可用时跳过摘要生成并报错。 */
async function demoAudit(action, runId, code) { // 主体使用单向摘要，且明确不具有正式审计证明力。
  const input = new TextEncoder().encode("browser-synthetic|" + state.user.subject); const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", input)); let hash = ""; for (const byte of digest) hash += byte.toString(16).padStart(2, "0"); state.demoAudit.push({ at: new Date().toISOString(), actor_hash: hash, action, run_id: runId, code }); if (state.demoAudit.length > 500) state.demoAudit.shift(); // 不记录原始身份、意见备注或敏感输入。
} // 模拟审计记录结束。
/** 启动新的浏览器演示会话，加载默认审核员工作台。 */
async function enterDemo() {
  resetSession();
  state.demo = true;
  state.user = { ...roles.reviewer, username: "reviewer", role: "reviewer" };
  await loadPage();
}
/** 入参：点击事件；出参：Promise<void>；失败：显示可读原因并恢复按钮。 */
async function handleClick(event) { // 统一事件委托，减少重复绑定和隐式操作。
  const target = event.target.closest("[data-action]"); if (!target || target.disabled) return; const action = target.dataset.action; if (!action || state.busy) return; // 忽略无动作、禁用控件及正在提交时的身份切换。
  try { if (action === "enter-demo") await enterDemo(); else if (action === "logout") { resetSession(); renderEntry(); } else if (action === "navigate") { if (state.busy) return; state.page = target.dataset.page; await loadPage(); document.getElementById("main")?.focus(); } else if (action === "select-case") { if (state.busy) return; state.selected = target.dataset.caseId; state.result = null; renderCases(document.getElementById("main")); } else if (action === "refresh") await loadPage(); else if (action === "run" || action === "new-run") await runPrecheck(action === "new-run"); } catch (error) { notify(error.message || "操作未完成，请重试。", true); } // 任何异常都不触发自动演示降级。
} // 点击分发结束。
/** 入参：是否明确新建一轮；出参：Promise<void>；失败：保留原键用于网络重试，不更改安全边界。 */
async function runPrecheck(newRound = false) { // 同一身份同一单据使用稳定幂等键。
  if (state.busy) return; state.busy = true; const generation = state.generation; const key = state.user.subject + "|" + state.selected; if (newRound) state.requestIds.delete(key); if (!state.requestIds.has(key)) state.requestIds.set(key, crypto.randomUUID()); renderDetail(document.getElementById("case-detail")); try { const result = await request("/prechecks", "POST", { case_id: state.selected, request_id: state.requestIds.get(key), action: "precheck" }); if (generation !== state.generation) return; state.result = result; notify(result.code === "READY_FOR_HUMAN_REVIEW" ? "预检查完成，仍需人工意见确认。" : "已停止建议，请按原因联系人工责任人。"); } catch (error) { if (generation === state.generation) notify(error.message, true); } finally { if (generation === state.generation) { state.busy = false; const detail = document.getElementById("case-detail"); if (detail) renderDetail(detail); } } // 请求期间禁用重复动作，响应过期不覆盖新会话。
} // 预检查提交结束。
/** 入参：表单提交事件；出参：Promise<void>；失败：原地显示错误，不清空用户意见。 */
async function handleSubmit(event) { // 所有表单都阻止默认导航，保持状态可追踪。
  event.preventDefault(); const form = event.target; if (state.busy) return; const generation = state.generation; const values = new FormData(form); if (form.id === "knowledge-search") { state.query = String(values.get("query") || "").trim(); await loadPage(); return; } state.busy = true; const controls = form.querySelectorAll("button"); for (const control of controls) control.disabled = true; // 请求期间阻止并发提交同一动作。
  try { if (form.id === "login-form") { const result = await request("/auth/login", "POST", { username: String(values.get("username") || "").trim(), password: String(values.get("password") || "") }); if (generation !== state.generation) return; form.reset(); resetSession(); state.token = result.token; state.user = result.user; await loadPage(); } else if (form.id === "confirm-form") { const decision = event.submitter?.value || "acknowledge"; const note = String(values.get("note") || "").trim(); const result = await request("/prechecks/" + encodeURIComponent(state.result.id) + "/confirm", "POST", { decision, note }); if (generation !== state.generation) return; state.result = result; state.busy = false; renderDetail(document.getElementById("case-detail")); notify("已记录预检查意见，原单状态与审批付款均未改变。"); } } catch (error) { if (generation !== state.generation) return; if (form.id === "login-form") { const node = document.getElementById("login-error"); if (node) node.textContent = error.message; } else notify(error.message, true); } finally { if (generation === state.generation) state.busy = false; for (const control of controls) control.disabled = false; } // 失败保留意见文本，密码不落库或输出。
} // 表单提交结束。
/** 入参：控件变更事件；出参：Promise<void>；失败：提示当前页面读取失败。 */
async function handleChange(event) { // 演示身份切换不能影响真实会话。
  if (event.target.id !== "demo-role" || !state.demo) return; if (state.busy) { event.target.value = state.user.role; notify("当前操作尚未完成，请稍后切换身份。"); return; } const role = event.target.value; if (!roles[role]) return; state.user = { ...roles[role], username: role, role }; state.result = null; state.selected = ""; await loadPage(); // 身份变化后丢弃受保护详情，再根据新身份重取可见内容。
} // 演示角色变更结束。
/** 页面启动时，静态部署直达演示，本地 FastAPI 显示登录入口。 */
async function initialize() {
  document.addEventListener("click", handleClick);
  document.addEventListener("submit", handleSubmit);
  document.addEventListener("change", handleChange);
  if (document.body.dataset.siteMode === "demo") {
    await enterDemo();
  } else {
    renderEntry();
  }
} // 初始化结束。
document.addEventListener("DOMContentLoaded", initialize);
