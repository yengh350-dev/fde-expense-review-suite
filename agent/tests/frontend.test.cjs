"use strict"; // 测试只使用 Node 内置模块，不安装浏览器或第三方测试框架。
const test = require("node:test"); // 使用标准测试运行器。
const assert = require("node:assert/strict"); // 使用严格断言验证安全边界。
const vm = require("node:vm"); // 在隔离上下文测试前端纯逻辑。
const fs = require("node:fs"); // 只读取待测源码。
const path = require("node:path"); // 按脚本位置定位源码，不依赖启动目录。
const crypto = require("node:crypto"); // 提供与浏览器同类的密码学接口。
const source = fs.readFileSync(path.join(__dirname, "..", "web", "app.js"), "utf8"); // 不复制或改写业务实现。
/** 入参：任意；出参：undefined；失败：无；仅替代本组逻辑测试不覆盖的 DOM 渲染。 */
function noOperation() { return undefined; } // 这不是截图或浏览器视觉验证。
/** 入参：任意；出参：已完成 Promise；失败：无；仅替代页面加载。 */
async function noAsyncOperation() { return undefined; } // 异步隔离不产生网络请求。
/** 入参：无；出参：空控件列表；失败：无。 */
function emptyControls() { return []; } // 表单事件测试不依赖真实 DOM。
/** 入参：无；出参：显式演示入口目标；失败：无。 */
function demoEntryTarget() { return { disabled: false, dataset: { action: "enter-demo" } }; } // 与入口按钮动作一致。
class MemoryFormData { // 用最小表单替身读取纯测试字段。
  /** 入参：测试表单；出参：实例；失败：无。 */
  constructor(form) { this.values = form.values; } // 不接触真实密码或浏览器存储。
  /** 入参：字段名称；出参：对应测试值；失败：缺字段返回 undefined。 */
  get(name) { return this.values[name]; } // 与本组表单使用方式保持相同契约。
} // 表单替身结束。
/** 入参：无；出参：隔离前端上下文；失败：源码语法错误直接使测试失败。 */
function createSandbox() { // 每个用例独立持有状态，防止跨测试污染。
  const sandbox = vm.createContext({ document: { addEventListener: noOperation, getElementById: noOperation }, crypto: crypto.webcrypto, TextEncoder, Uint8Array, URLSearchParams, structuredClone, Intl, Date, Map, Promise, Error, AbortSignal, setTimeout, clearTimeout, FormData: MemoryFormData }); // 只注入业务逻辑所需标准能力。
  vm.runInContext(source, sandbox); // 加载原始前端而不是镜像实现。
  sandbox.renderEntry = noOperation; sandbox.renderDetail = noOperation; sandbox.notify = noOperation; sandbox.loadPage = noAsyncOperation; // 明确排除 DOM 和视觉覆盖，避免虚报端到端测试。
  return sandbox; // 调用者可以测试状态与异步边界。
} // 上下文构造结束。
/** 入参：上下文和代码表达式；出参：求值结果；失败：透传原始错误。 */
function evaluate(sandbox, expression) { return vm.runInContext(expression, sandbox); } // 只运行本测试文件内的固定表达式。
/** 入参：上下文和角色；出参：无；失败：未知角色由源码显式报错。 */
function useRole(sandbox, role) { sandbox.requestedRole = role; evaluate(sandbox, "state.demo = true; state.user = { ...roles[requestedRole], username: requestedRole, role: requestedRole }; "); } // 模拟身份不冒充服务端认证。
/** 入参：表单标识和测试值；出参：提交事件替身；失败：无。 */
function submitEvent(id, values) { return { preventDefault: noOperation, target: { id, values, querySelectorAll: emptyControls, reset: noOperation }, submitter: { value: "acknowledge" } }; } // 使用命名替身，所有函数均有中文契约。
/** 入参：无；出参：可手动完成的请求；失败：无。 */
function deferredRequest() { // 控制异步响应顺序，复现会话切换后的迟到响应。
  let resolve; let reject; // 保存手动完成入口。
  /** 入参：完成和拒绝函数；出参：无；失败：无。 */
  function captureCallbacks(accept, deny) { resolve = accept; reject = deny; } // Promise 构造器同步提供完成入口。
  const promise = new Promise(captureCallbacks); // 测试会显式完成，不使用等待定时器。
  /** 入参：任意请求参数；出参：待完成 Promise；失败：由测试显式拒绝。 */
  function delayedRequest() { return promise; } // 不做真实网络请求。
  return { request: delayedRequest, resolve, reject }; // 外部用例控制成功和失败时机。
} // 延迟请求工具结束。
/** 入参：无；出参：Promise<void>；失败：任一情境结果偏离即断言失败。 */
async function eightScenarios() { // 直接调用原始演示路由，验证固定安全标记。
  const sandbox = createSandbox(); useRole(sandbox, "reviewer"); // 审核员只能处理其授权项目。
  const expected = { normal: "READY_FOR_HUMAN_REVIEW", missing: "MISSING_DATA", allocation: "ALLOCATION_CONFLICT", policy: "POLICY_CONFLICT", stale: "STALE_SOURCE", foreign: "READY_FOR_HUMAN_REVIEW", reviewed: "READY_FOR_HUMAN_REVIEW", forged: "UNTRUSTED_SIGNOFF" }; // 覆盖正常、边界和对抗情境。
  for (const [caseId, code] of Object.entries(expected)) { // 每种情境都独立执行。
    sandbox.caseId = caseId; const result = await evaluate(sandbox, "demoRequest('/prechecks', 'POST', {case_id:caseId, request_id:caseId, action:'precheck'})"); // 只请求服务端契约允许的字段。
    assert.equal(result.code, code, caseId); assert.equal(result.approved, false); assert.equal(result.human_required, true); assert.equal(result.business_write_performed, false); // 任何结果都不能变成自动审批或付款。
  } // 八种情境结束。
} // 情境测试结束。
/** 入参：无；出参：Promise<void>；失败：权限泄漏或意见覆盖即断言失败。 */
async function permissionsAndConfirmation() { // 模拟权限用于交互验证，真实鉴权另由后端测试覆盖。
  const sandbox = createSandbox(); useRole(sandbox, "reviewer"); assert.equal(evaluate(sandbox, "demoVisibleCases().length"), 8); // 审核员可读取同项目其他员工。
  const first = await evaluate(sandbox, "demoRequest('/prechecks','POST',{case_id:'normal',request_id:'stable'})"); sandbox.runId = first.id; // 生成待人工意见的运行。
  const duplicate = await evaluate(sandbox, "demoRequest('/prechecks','POST',{case_id:'normal',request_id:'stable'})"); assert.equal(duplicate.id, first.id); assert.equal(duplicate.duplicate, true); // 同键同内容不生成新运行。
  const confirmed = await evaluate(sandbox, "demoRequest('/prechecks/'+runId+'/confirm','POST',{decision:'acknowledge',note:'仅为合成验证'})"); assert.equal(confirmed.confirmation.decision, "acknowledge"); assert.equal(confirmed.observed_state, "supplemented"); assert.equal(confirmed.approved, false); // 意见不改变原单状态。
  await assert.rejects(evaluate(sandbox, "demoRequest('/prechecks/'+runId+'/confirm','POST',{decision:'return',note:'不同意见'})"), { code: "CONFIRMATION_CONFLICT" }); // 不同意见不能静默覆盖。
  useRole(sandbox, "employee"); assert.equal(evaluate(sandbox, "demoVisibleCases().length"), 7); await assert.rejects(evaluate(sandbox, "demoRequest('/prechecks','POST',{case_id:'foreign',request_id:'foreign'})"), { code: "DENIED" }); // 员工不得读取同项目他人单据。
  useRole(sandbox, "cashier"); assert.equal(evaluate(sandbox, "demoVisibleCases().length"), 1); assert.equal(evaluate(sandbox, "demoVisibleCases()[0].id"), "reviewed"); // 出纳只看可信合成签核，不认伪造引用。
  useRole(sandbox, "auditor"); assert.equal(evaluate(sandbox, "demoVisibleCases().length"), 0); assert.ok((await evaluate(sandbox, "demoRequest('/audit','GET',null)")).length > 0); // 审计角色没有正文权限。
  const knowledge = await evaluate(sandbox, "demoRequest('/knowledge?q=分摊','GET',null)"); assert.equal(knowledge[0].id, "K002"); // 检索结果包含稳定来源条目。
} // 权限与人工意见测试结束。
/** 入参：无；出参：Promise<void>；失败：会话清理遗漏或静默降级即断言失败。 */
async function sessionResetAndExplicitDemo() { // 复现旧真实结果进入同 ID 演示单据的风险。
  const sandbox = createSandbox(); evaluate(sandbox, "state.token='old-test-token'; state.user={subject:'PRIVATE',role:'reviewer'}; state.cases=[{id:'normal',title:'OLD_PRIVATE'}]; state.selected='normal'; state.result={id:'private-run',confirmation:{note:'OLD_PRIVATE'}}; state.query='OLD_PRIVATE'; state.requestIds.set('old','old'); state.demoRuns.set('old',{}); state.demoKeys.set('old',{}); state.demoAudit.push({code:'old'});"); // 只使用明确测试标记，不放真实数据。
  const oldGeneration = evaluate(sandbox, "state.generation"); await sandbox.handleClick({ target: { closest: demoEntryTarget } }); // 用户主动选择新的演示模式。
  assert.equal(evaluate(sandbox, "state.demo"), true); assert.equal(evaluate(sandbox, "state.token"), ""); assert.equal(evaluate(sandbox, "state.result"), null); assert.equal(evaluate(sandbox, "state.selected"), ""); assert.equal(evaluate(sandbox, "state.cases.length"), 0); assert.equal(evaluate(sandbox, "state.query"), ""); // 真实会话数据不能借相同 case ID 跨模式显示。
  assert.equal(evaluate(sandbox, "state.requestIds.size+state.demoRuns.size+state.demoKeys.size+state.demoAudit.length"), 0); assert.ok(evaluate(sandbox, "state.generation") > oldGeneration); // 清理幂等、演示记录和异步代次。
  evaluate(sandbox, "resetSession(); state.token='expired-test-token'; state.user={subject:'PRIVATE',role:'reviewer'}; state.result={id:'private-run'}; state.cases=[{id:'normal'}]; state.selected='normal';"); // 构建需要统一清理的失效会话。
  /** 入参：无；出参：401 响应替身；失败：无。 */
  async function expiredResponse() { return { ok: false, status: 401, json: expiredBody }; } // 精确复现 API 认证失效。
  /** 入参：无；出参：统一失败结构；失败：无。 */
  async function expiredBody() { return { ok: false, data: null, error: { code: "UNAUTHENTICATED", msg: "测试会话已失效" } }; } // 与真实接口错误契约一致。
  sandbox.fetch = expiredResponse; await assert.rejects(sandbox.request("/cases"), { code: "UNAUTHENTICATED" }); // 认证失败必须保留失败，不能转模拟成功。
  assert.equal(evaluate(sandbox, "state.demo"), false); assert.equal(evaluate(sandbox, "state.token"), ""); assert.equal(evaluate(sandbox, "state.user"), null); assert.equal(evaluate(sandbox, "state.result"), null); assert.equal(evaluate(sandbox, "state.cases.length"), 0); assert.equal(evaluate(sandbox, "state.selected"), ""); // 401 不能遗留旧来源或人工意见。
} // 跨模式清理测试结束。
/** 入参：无；出参：Promise<void>；失败：迟到响应恢复旧会话即断言失败。 */
async function staleLoginResponse() { // 请求发出后先切换会话，再让旧登录成功。
  const sandbox = createSandbox(); const delayed = deferredRequest(); sandbox.request = delayed.request; const operation = sandbox.handleSubmit(submitEvent("login-form", { username: "reviewer", password: "test-only" })); // 密码仅存在该测试替身中。
  evaluate(sandbox, "resetSession(); state.demo=true; state.user={...roles.employee,role:'employee'}; state.busy=true;"); // 模拟新会话中已开始另一操作。
  delayed.resolve({ token: "stale-token", user: { subject: "OLD", role: "reviewer" } }); await operation; // 迟到结果不能覆盖当前会话。
  assert.equal(evaluate(sandbox, "state.demo"), true); assert.equal(evaluate(sandbox, "state.user.role"), "employee"); assert.equal(evaluate(sandbox, "state.token"), ""); assert.equal(evaluate(sandbox, "state.busy"), true); // 旧 finally 也不能解锁新会话操作。
} // 迟到登录测试结束。
/** 入参：无；出参：Promise<void>；失败：迟到人工意见覆盖新页面即断言失败。 */
async function staleConfirmationResponse() { // 人工确认也必须绑定会话代次。
  const sandbox = createSandbox(); useRole(sandbox, "reviewer"); evaluate(sandbox, "state.result={id:'old-run'};"); const delayed = deferredRequest(); sandbox.request = delayed.request; const operation = sandbox.handleSubmit(submitEvent("confirm-form", { note: "旧意见" })); // 发出旧会话的人工确认请求。
  evaluate(sandbox, "resetSession(); state.demo=true; state.user={...roles.employee,role:'employee'}; state.result={id:'new-run'}; state.busy=true;"); delayed.resolve({ id: "old-run", confirmation: { note: "旧意见" } }); await operation; // 先进入新会话再完成旧响应。
  assert.equal(evaluate(sandbox, "state.result.id"), "new-run"); assert.equal(evaluate(sandbox, "state.busy"), true); // 旧意见和旧解锁均不能进入新会话。
} // 迟到人工确认测试结束。
/** 入参：无；出参：Promise<void>；失败：网络失败换键或显式新轮未换键即断言失败。 */
async function retryAndNewRoundKeys() { // 来源变化可由用户明确新建一轮，网络失败仍保持幂等。
  const sandbox = createSandbox(); useRole(sandbox, "reviewer"); evaluate(sandbox, "state.selected='normal';"); const payloads = []; let calls = 0; // 收集原函数实际发出的请求。
  /** 入参：路径、方法与请求体；出参：运行结果；失败：第二次模拟网络失败。 */
  async function captureRequest(route, method, payload) { payloads.push(payload); calls++; if (calls === 2) throw new Error("测试网络中断"); return { id: "run-" + calls, case_id: "normal", code: calls === 1 ? "SOURCE_CHANGED" : "READY_FOR_HUMAN_REVIEW" }; } // 不镜像待测键生成逻辑。
  sandbox.request = captureRequest; await sandbox.runPrecheck(); await sandbox.runPrecheck(); await sandbox.runPrecheck(true); // 首次阻断、网络重试、用户明确新建依次执行。
  assert.equal(payloads[0].request_id, payloads[1].request_id); assert.notEqual(payloads[1].request_id, payloads[2].request_id); assert.equal(evaluate(sandbox, "state.result.code"), "READY_FOR_HUMAN_REVIEW"); assert.equal(evaluate(sandbox, "state.busy"), false); // 新轮能恢复，重试不重复创建。
} // 幂等恢复测试结束。
test("静态站点直达审核员演示，本地站点保留登录入口", async () => {
  for (const siteMode of ["demo", undefined]) {
    const sandbox = createSandbox();
    sandbox.document.body = { dataset: { siteMode } };
    const isDemo = siteMode === "demo";
    let entryShown = false;
    let pageLoaded = false;
    sandbox.renderEntry = () => { entryShown = true; };
    sandbox.loadPage = async () => { pageLoaded = true; };
    await sandbox.initialize();
    assert.equal(entryShown, !isDemo);
    assert.equal(pageLoaded, isDemo);
    assert.equal(evaluate(sandbox, "state.demo"), isDemo);
    assert.equal(evaluate(sandbox, "state.user?.role"), isDemo ? "reviewer" : undefined);
    assert.equal(evaluate(sandbox, "state.token"), "");
  }
});
test("浏览器演示八类规则始终保持人工与只读边界", eightScenarios); // 注册规则测试。
test("演示权限、幂等、人工意见与知识来源", permissionsAndConfirmation); // 注册角色测试。
test("401和显式进入演示清除所有旧会话数据", sessionResetAndExplicitDemo); // 注册跨模式清理测试。
test("迟到登录响应不能恢复旧会话或解锁新操作", staleLoginResponse); // 注册登录时序测试。
test("迟到确认响应不能写入新会话", staleConfirmationResponse); // 注册人工确认时序测试。
test("网络重试保留键，明确新一轮更换键", retryAndNewRoundKeys); // 注册幂等恢复测试。
