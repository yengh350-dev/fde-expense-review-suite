const root = document.querySelector("#app");
const state = {
  view: "claims",
  filter: "",
  query: "",
  category: "",
  offset: 0,
  before: 0,
  seq: 0,
  from: "",
  to: "",
  overviewFrom: "",
  overviewTo: "",
  queueSort: "review_priority",
};
const statuses = {
  draft: "草稿",
  pending: "待审核",
  returned: "待补充",
  approved: "已通过",
  rejected: "已驳回",
};
const roles = {
  employee: "员工",
  reviewer: "审核员",
  auditor: "审计员",
  admin: "管理员",
};
const actions = {
  create: "创建",
  edit: "修改",
  attach: "上传附件",
  remove_attachment: "移除附件",
  submit: "提交审核",
  withdraw: "撤回单据",
  approve: "通过",
  approved: "通过",
  returned: "退回补充",
  rejected: "驳回",
  category_config: "更新分类",
  member_config: "更新成员",
};
const currencies = new Intl.NumberFormat("zh-CN", {
  style: "currency",
  currency: "CNY",
});
const paths = {
  overview: "M4 20h16M7 17v-4m5 4V7m5 10v-7",
  claims: "M7 3h7l4 4v14H6V3h1m6 0v5h5M9 12h6m-6 4h6",
  categories: "M3 5h7l2 2h9v12H3zm0 5h18",
  members:
    "M16 20v-2c0-2-2-3-5-3s-5 1-5 3v2m9-11a4 4 0 1 1-8 0 4 4 0 0 1 8 0zm3 6c2 0 3 1 3 3v2",
  audit: "M6 4h12v17H6zM9 8h6m-6 4h6m-6 4h6",
  empty: "M5 4h10l4 4v12H5zm9 0v5h5M8 14h8m-8 3h5",
};
const money = (value) => currencies.format(value / 100);
const short = (value) =>
  String(value || "")
    .slice(0, 8)
    .toUpperCase();
const timestamp = (value) =>
  new Date(value).toLocaleString("zh-CN", { hour12: false });
const signoutUrl = "/signout-with-chatgpt?return_to=%2F";
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, val] of Object.entries(attrs))
    if (val !== null && val !== undefined) node.setAttribute(key, val);
  node.append(...children.flat());
  return node;
}
function icon(name, size = 20) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  for (const [key, val] of Object.entries({
    viewBox: "0 0 24 24",
    width: size,
    height: size,
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "1.5",
    "stroke-linejoin": "round",
    "stroke-linecap": "round",
    "aria-hidden": "true",
  }))
    svg.setAttribute(key, val);
  const path = document.createElementNS(svg.namespaceURI, "path");
  path.setAttribute("d", paths[name]);
  svg.append(path);
  return svg;
}
function button(label, handler, tone = "") {
  const node = el("button", { class: `button ${tone}`, type: "button" }, label);
  node.addEventListener("click", handler);
  return node;
}
function field(label, name, options = {}) {
  const { tag = "input", value = "", children = [], ...attrs } = options;
  const input = el(tag, { name, ...attrs }, children);
  input.value = value;
  return el("label", { class: "field" }, label, input);
}
function option(value, label) {
  return el("option", { value }, label);
}
function checkbox(label, name, checked = false) {
  const input = el("input", { type: "checkbox", name });
  input.checked = Boolean(checked);
  return el("label", { class: "pill-field" }, input, label);
}
function heading(title, description, action) {
  return el(
    "div",
    { class: "heading" },
    el(
      "div",
      {},
      el("h1", { tabindex: "-1" }, title),
      el("p", {}, description),
    ),
    ...(action ? [action] : []),
  );
}
function panel(...items) {
  return el("section", { class: "panel panel-pad" }, items);
}
function empty(title, info, action) {
  return el(
    "section",
    { class: "empty" },
    icon("empty", 36),
    el("h2", {}, title),
    el("p", {}, info),
    ...(action ? [action] : []),
  );
}
function badge(value) {
  return el("span", { class: `status ${value}` }, statuses[value] || "—");
}
function riskBadge(rank) {
  const labels = ["常规", "依据待补", "需复核", "优先复核", "需补正"];
  const levels = ["pass", "info", "warn", "warn", "block"];
  return el("span", { class: `status ${levels[rank] || "info"}` }, labels[rank] || "待核实");
}
function link(url, label, attrs = {}) {
  return el("a", { href: url, ...attrs }, label);
}
function column(primary, secondary, cls = "") {
  return el(
    "div",
    { class: cls },
    primary,
    ...(secondary ? [el("span", { class: "subline" }, secondary)] : []),
  );
}
function table(headers, records) {
  return el(
    "div",
    { class: "table-wrap" },
    el(
      "table",
      { class: "table" },
      el(
        "thead",
        {},
        el(
          "tr",
          {},
          headers.map((t) => el("th", { scope: "col" }, t)),
        ),
      ),
      el(
        "tbody",
        {},
        records.map((record) =>
          el(
            "tr",
            {},
            record.map((cell) => el("td", {}, cell)),
          ),
        ),
      ),
    ),
  );
}
let toastTimer;
function toast(message, failed = false) {
  const bar = document.querySelector("#toast");
  bar.textContent = message;
  bar.className = failed ? "toast error" : "toast";
  bar.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (bar.hidden = true), 5000);
}
async function api(path, method = "GET", value) {
  const config = { method, credentials: "same-origin", cache: "no-store" };
  if (value !== undefined) {
    config.headers =
      value instanceof File
        ? {
            "X-Filename": encodeURIComponent(value.name),
            "Content-Type": "application/octet-stream",
          }
        : { "Content-Type": "application/json" };
    config.body = value instanceof File ? value : JSON.stringify(value);
  }
  let response;
  try {
    response = await fetch(`/api/${path}`, config);
  } catch {
    throw new Error("无法连接服务，请稍后重试。");
  }
  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error("服务暂时无法返回结果，请稍后重试。");
  }
  if (!response.ok) {
    const error = new Error(data.error || "请求失败。");
    error.status = response.status;
    throw error;
  }
  return data;
}
function form(action, saveLabel, ...fields) {
  const message = el("div", { class: "form-error", role: "alert" });
  const submit = el(
    "button",
    { type: "submit", class: "button primary" },
    saveLabel,
  );
  const node = el(
    "form",
    {},
    el("div", { class: "form-grid" }, fields),
    el("div", { class: "form-actions" }, submit),
    message,
  );
  node.addEventListener("submit", async (event) => {
    event.preventDefault();
    message.textContent = "";
    submit.disabled = true;
    try {
      await action(new FormData(node));
    } catch (err) {
      message.textContent = err.message;
    } finally {
      submit.disabled = false;
    }
  });
  return node;
}
async function runAction(trigger, action) {
  if (trigger.disabled) return;
  trigger.disabled = true;
  try {
    await action();
  } catch (err) {
    toast(err.message, true);
  } finally {
    trigger.disabled = false;
  }
}
const navFor = ({ role }) => [
  ...(["admin", "employee", "reviewer"].includes(role)
    ? [
        [
          "claims",
          role === "employee"
            ? "我的报销"
            : role === "reviewer"
              ? "部门审核"
              : "报销单据",
        ],
      ]
    : []),
  ...(["admin", "employee", "reviewer"].includes(role)
    ? [["overview", "报销总览"]]
    : []),
  ...(["admin"].includes(role)
    ? [
        ["categories", "费用分类"],
        ["members", "成员与权限"],
      ]
    : []),
  ...(["admin", "auditor"].includes(role) ? [["audit", "审计记录"]] : []),
];
function shell() {
  root.className = "shell";
  const nav = el("nav", { "aria-label": "工作台导航" });
  for (const [view, label] of navFor(state.actor)) {
    const item = el(
      "button",
      {
        class: "nav-btn",
        type: "button",
        "aria-current": state.view === view ? "page" : null,
      },
      icon(view),
      label,
    );
    item.addEventListener("click", () => {
      state.offset = 0;
      state.before = 0;
      go(view);
    });
    nav.append(item);
  }
  const sidebar = el(
    "aside",
    { class: "rail" },
    el(
      "div",
      { class: "brand" },
      el("span", { class: "brand-mark", "aria-hidden": "true" }),
      "报销审核",
    ),
    nav,
    el(
      "div",
      { class: "rail-person" },
      el("strong", {}, state.actor.name),
      el(
        "small",
        {},
        [roles[state.actor.role], state.actor.department]
          .filter(Boolean)
          .join(" · "),
      ),
      logout(),
    ),
  );
  const main = el(
    "main",
    { id: "main", class: "work", tabindex: "-1" },
    el(
      "div",
      { class: "topline" },
      el("span", {}, state.actor.demo ? "本机合成演练 / 报销工作台" : "费用管理 / 工作台"),
      el("span", { class: "mobile-person" }, logout()),
    ),
  );
  const content = el(
    "div",
    { "aria-busy": "true" },
    empty("正在读取", "正在连接工作台。"),
  );
  main.append(content);
  root.replaceChildren(sidebar, main);
  return content;
}
function logout() {
  if (state.actor.auth === "site")
    return link(signoutUrl, "退出登录", { target: "_top" });
  const item = el(
    "button",
    { type: "button", class: "text-button logout" },
    "退出登录",
  );
  item.onclick = async () => {
    try {
      await api("auth/logout", "POST");
      location.assign(state.actor.signout_path || signoutUrl);
    } catch (error) {
      toast(error.message, true);
    }
  };
  return item;
}
async function go(view = state.view, id = state.id) {
  state.view = view;
  state.id = id;
  const seq = ++state.seq;
  const content = shell();
  try {
    let nodes;
    if (view === "claims") nodes = await claims();
    else if (view === "overview") nodes = await overview();
    else if (view === "new") nodes = await claimEditor(null);
    else if (view === "edit")
      nodes = await claimEditor(await api(`claims/${id}`));
    else if (view === "detail") nodes = await detail(id);
    else if (view === "categories") nodes = await categories();
    else if (view === "members") nodes = await members();
    else nodes = await audit();
    if (seq !== state.seq) return;
    content.replaceChildren(...nodes);
    content.querySelector("h1")?.focus({ preventScroll: true });
  } catch (err) {
    if (seq === state.seq)
      content.replaceChildren(
        empty(
          "暂时无法读取",
          err.message,
          button("重试", () => go()),
        ),
      );
  } finally {
    if (seq === state.seq) content.setAttribute("aria-busy", "false");
  }
}
async function overview() {
  const params = new URLSearchParams({
    from: state.overviewFrom,
    to: state.overviewTo,
  });
  const result = await api(`overview?${params}`);
  const totals = result.byStatus.reduce(
    (summed, item) => ({
      count: summed.count + item.count,
      cents: summed.cents + item.cents,
    }),
    { count: 0, cents: 0 },
  );
  const filter = el(
    "form",
    { class: "filters" },
    field("费用日期从", "from", { type: "date", value: state.overviewFrom }),
    field("到", "to", { type: "date", value: state.overviewTo }),
    el("button", { class: "button", type: "submit" }, "应用日期"),
  );
  filter.onsubmit = (event) => {
    event.preventDefault();
    const values = new FormData(filter);
    state.overviewFrom = values.get("from");
    state.overviewTo = values.get("to");
    go("overview");
  };
  const summary = el(
    "div",
    { class: "panel-pad overview-summary" },
    el(
      "div",
      {},
      el("span", { class: "small" }, "可见单据"),
      el("strong", { class: "num" }, String(totals.count)),
    ),
    el(
      "div",
      {},
      el("span", { class: "small" }, "申报总额"),
      el("strong", { class: "money" }, money(totals.cents)),
    ),
  );
  const max = Math.max(1, ...result.byCategory.map((item) => item.cents));
  const groups = result.byCategory.length
    ? el(
        "ul",
        { class: "category-bars" },
        result.byCategory.map((item) =>
          el(
            "li",
            {},
            el(
              "div",
              {},
              el("strong", {}, item.group_name),
              el(
                "span",
                { class: "small" },
                `${item.count} 笔 · ${money(item.cents)}`,
              ),
            ),
            el(
              "meter",
              {
                value: item.cents,
                min: 0,
                max,
                "aria-label": `${item.group_name}申报金额`,
              },
              money(item.cents),
            ),
          ),
        ),
      )
    : empty("暂无分类汇总", "当前日期范围没有可统计的报销单。");
  const statusesTable = table(
    ["状态", "笔数", "金额"],
    Object.keys(statuses)
      .filter((key) => key !== "draft" || state.actor.role === "employee")
      .map((key) => {
        const item = result.byStatus.find((row) => row.status === key);
        return [badge(key), String(item?.count || 0), money(item?.cents || 0)];
      }),
  );
  return [
    heading("报销总览", "汇总当前权限范围内的报销单，费用日期可筛选。"),
    el(
      "div",
      { class: "sections" },
      el("section", { class: "panel" }, filter, summary),
      el(
        "div",
        { class: "details" },
        el(
          "section",
          { class: "panel" },
          el("div", { class: "panel-pad" }, el("h2", {}, "按状态")),
          statusesTable,
        ),
        panel(el("h2", {}, "按一级类目"), groups),
      ),
    ),
  ];
}

async function downloadLedger(params) {
  const response = await fetch(`/api/claims/export?${params}`, {
    credentials: "same-origin",
    cache: "no-store",
  });
  if (!response.ok) {
    const data = await response.json();
    throw new Error(data.error || "台账导出失败。");
  }
  downloadBlob(await response.blob(), "expense-ledger.csv");
}
function downloadBlob(data, filename) {
  const url = URL.createObjectURL(data);
  link(url, "下载文件", { download: filename }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function exportEvidence(item) {
  const record = {
    schema: 1,
    exported_at: new Date().toISOString(),
    checked_at: item.checked_at,
    claim: {
      id: item.id,
      version: item.version,
      status: item.status,
      amount_cents: item.amount_cents,
      currency: "CNY",
      expense_date: item.expense_date,
    },
    submitted_policy: item.policy,
    current_category: item.current_category,
    checks: item.checks,
    review_history: item.history,
  };
  downloadBlob(new Blob([JSON.stringify(record, null, 2) + "\n"], {
    type: "application/json",
  }), `expense-evidence-${short(item.id)}.json`);
}
function groupedCategories(list, includeAll = false) {
  const groups = new Map();
  for (const item of list) {
    if (!groups.has(item.group_name)) groups.set(item.group_name, []);
    groups.get(item.group_name).push(option(item.id, item.name));
  }
  return [
    option("", includeAll ? "全部分类" : "请选择分类"),
    ...Array.from(groups, ([label, items]) => el("optgroup", { label }, items)),
  ];
}
async function claims() {
  const reviewQueue = state.actor.role === "reviewer" && state.filter === "pending";
  const params = new URLSearchParams({
    status: state.filter,
    q: state.query,
    category: state.category,
    from: state.from,
    to: state.to,
    offset: state.offset,
    sort: reviewQueue ? state.queueSort : "",
  });
  const [records, list] = await Promise.all([
    api(`claims?${params}`),
    api("categories"),
  ]);
  const mayCreate = state.actor.role === "employee";
  const create = () => button("新建报销单", () => go("new"), "primary");
  const title =
    state.actor.role === "reviewer"
      ? "部门审核"
      : mayCreate
        ? "我的报销"
        : "报销单据";
  const tabs = el(
    "div",
    { class: "tabs", "aria-label": "按状态筛选" },
    ...[
      ["", "全部"],
      ...Object.entries(statuses).filter(
        ([key]) => key !== "draft" || mayCreate,
      ),
    ].map(([value, label]) => {
      const item = el(
        "button",
        {
          class: "tab",
          type: "button",
          "aria-pressed": String(state.filter === value),
        },
        label,
      );
      item.onclick = () => {
        state.filter = value;
        state.offset = 0;
        go("claims");
      };
      return item;
    }),
  );
  const filter = el(
    "form",
    { class: "filters" },
    field("关键词", "query", {
      value: state.query,
      type: "search",
      placeholder: "搜索标题、项目、商户或单号",
      maxlength: 100,
    }),
    field("费用分类", "category", {
      tag: "select",
      value: state.category,
      children: groupedCategories(list, true),
    }),
    field("费用日期从", "from", { type: "date", value: state.from }),
    field("到", "to", { type: "date", value: state.to }),
    ...(reviewQueue ? [field("待办排序", "sort", {
      tag: "select",
      value: state.queueSort,
      children: [option("review_priority", "风险优先"), option("recent", "最近更新")],
    })] : []),
    el("button", { type: "submit", class: "button" }, "筛选"),
  );
  filter.onsubmit = (event) => {
    event.preventDefault();
    const data = new FormData(filter);
    state.query = data.get("query");
    state.category = data.get("category");
    state.from = data.get("from");
    state.to = data.get("to");
    if (reviewQueue) state.queueSort = data.get("sort");
    state.offset = 0;
    go("claims");
  };
  const grid = records.length
    ? table(
        ["报销单", "分类与项目", "金额", "费用日期", "状态", ...(reviewQueue ? ["提交时风险"] : [])],
        records.slice(0, 50).map((item) => {
          const open = el(
            "button",
            { class: "text-button", type: "button" },
            item.title,
          );
          open.onclick = () => go("detail", item.id);
          return [
            column(open, `${short(item.id)} · ${item.owner_name}`),
            column(`${item.group_name} / ${item.category_name}`, item.project),
            el("span", { class: "money" }, money(item.amount_cents)),
            item.expense_date,
            badge(item.status),
            ...(reviewQueue ? [riskBadge(item.review_rank)] : []),
          ];
        }),
      )
    : empty(
        "暂无报销单",
        state.query || state.filter || state.category
          ? "当前筛选条件没有匹配记录。"
          : mayCreate
            ? "新建报销单后即可上传票据、进行预检并提交。"
            : "符合权限的报销单提交后会显示在这里。",
        mayCreate && !state.filter && !state.query && !state.category
          ? create()
          : null,
      );
  const section = el("section", { class: "panel" }, tabs, filter, grid);
  if (state.offset || records.length > 50)
    section.append(
      el(
        "div",
        { class: "pager" },
        ...(state.offset
          ? [
              button("上一页", () => {
                state.offset -= 50;
                go("claims");
              }),
            ]
          : []),
        el("span", { class: "small" }, `第 ${state.offset / 50 + 1} 页`),
        ...(records.length > 50
          ? [
              button("下一页", () => {
                state.offset += 50;
                go("claims");
              }),
            ]
          : []),
      ),
    );
  const setup =
    state.actor.role === "admin" && !list.length
      ? el(
          "div",
          { class: "notice" },
          "首次使用时，先",
          link("#main", "设置费用分类"),
          "，再到「成员与权限」开通员工和审核员。",
        )
      : null;
  if (setup)
    setup.querySelector("a").onclick = (event) => {
      event.preventDefault();
      go("categories", null);
    };
  return [
    heading(
      title,
      reviewQueue
        ? "按提交时风险安排复核顺序。打开单据可查看最新预检依据。"
        : "按状态、费用分类和项目查找单据，打开查看票据和预检结果。",
      el(
        "div",
        { class: "row-actions" },
        ...(records.length
          ? [
              button("导出台账", (event) =>
                runAction(event.currentTarget, () => downloadLedger(params)),
              ),
            ]
          : []),
        ...(mayCreate ? [create()] : []),
      ),
    ),
    ...(setup ? [setup] : []),
    section,
  ];
}
async function claimEditor(claim) {
  const list = (await api("categories")).filter((item) => item.active);
  if (!list.length)
    return [
      heading(
        "新建报销单",
        "当前没有可使用的费用分类。",
        button("返回报销单", () => go("claims")),
      ),
      panel(
        empty("费用分类尚未开通", "请联系管理员配置费用分类后再填写报销。"),
      ),
    ];
  const values = claim || {};
  const edit = form(
    async (data) => {
      const body = Object.fromEntries(data);
      if (claim) body.version = claim.version;
      const result = await api(
        claim ? `claims/${claim.id}` : "claims",
        claim ? "PUT" : "POST",
        body,
      );
      toast(claim ? "已保存修改。" : "草稿已保存，可继续上传附件。");
      await go("detail", result.id);
    },
    claim ? "保存修改" : "保存草稿",
    field("报销标题", "title", {
      value: values.title,
      required: "",
      maxlength: 100,
      placeholder: "简要说明费用用途",
    }),
    field("费用分类", "category_id", {
      tag: "select",
      value: values.category_id || "",
      children: groupedCategories(list),
      required: "",
    }),
    field("费用日期", "expense_date", {
      type: "date",
      value: values.expense_date,
      required: "",
    }),
    field("报销金额（人民币元）", "amount", {
      inputmode: "decimal",
      value: claim ? (claim.amount_cents / 100).toFixed(2) : "",
      required: "",
      placeholder: "保留两位小数",
    }),
    field("项目或成本中心", "project", {
      value: values.project,
      required: "",
      maxlength: 80,
    }),
    field("商户或收款方", "merchant", {
      value: values.merchant,
      required: "",
      maxlength: 120,
    }),
    field("票据编号（选填）", "invoice", {
      value: values.invoice,
      maxlength: 80,
    }),
    field("费用说明（选填）", "notes", {
      tag: "textarea",
      value: values.notes,
      maxlength: 1000,
    }),
  );
  return [
    heading(
      claim ? "编辑报销单" : "新建报销单",
      "先填写业务信息。保存草稿后上传票据，再提交给本部门审核。",
      button("返回", () => go(claim ? "detail" : "claims", claim?.id)),
    ),
    panel(edit),
  ];
}
function modelPanel(item) {
  const status = el("div", { role: "status", class: "model-result" });
  const generate = button("生成复核建议", async (event) => {
    const trigger = event.currentTarget;
    trigger.disabled = true;
    status.textContent = "正在调用模型…";
    try {
      const result = await api(`claims/${item.id}/advice`, "POST", {
        version: item.version,
      });
      status.replaceChildren(
        el("strong", {}, result.rule),
        el("p", {}, result.evidence),
        el("p", {}, result.action),
        el(
          "p",
          { class: "small model-trace" },
          `${result.provider} · ${result.model} · ${(result.duration_ms / 1000).toFixed(2)} 秒`,
          el("br"),
          `时间 ${timestamp(result.started_at)} · 调用编号 ${result.request_id}`,
          ...(result.eval_count === null ? [] : [el("br"), `模型输出 ${result.eval_count} 个词元`]),
        ),
      );
    } catch (error) {
      const message = el("p", { class: "form-error", role: "alert" }, error.message);
      status.replaceChildren(message);
      if (error.status === 409 || error.status === 404) {
        status.append(button("刷新单据", () => go("detail", item.id)));
      }
    } finally {
      trigger.disabled = false;
    }
  });
  return panel(
    el("h2", {}, "模型复核建议"),
    el("p", { class: "small" }, "模型依据预检项目与等级安排核对顺序。审核决定由审核员作出。"),
    el("div", { class: "form-actions" }, generate),
    status,
  );
}

async function detail(id) {
  const item = await api(`claims/${id}`);
  const canEdit =
    state.actor.role === "employee" &&
    ["draft", "returned"].includes(item.status);
  const canReview =
    state.actor.role === "reviewer" && item.status === "pending";
  const canWithdraw =
    state.actor.role === "employee" && item.status === "pending";
  const fields = [
    ["申请人", item.owner_name],
    ["所属部门", item.department],
    ["项目或成本中心", item.project],
    ["分类", `${item.group_name} / ${item.category_name}`],
    ["申报金额", money(item.amount_cents)],
    ["费用日期", item.expense_date],
    ["商户或收款方", item.merchant],
    ["票据编号", item.invoice || "—"],
    ["费用说明", item.notes || "—"],
    ["更新于", timestamp(item.updated_at)],
  ];
  const fileList = item.attachments.length
    ? el(
        "ul",
        { class: "file-list" },
        item.attachments.map((file) =>
          el(
            "li",
            {},
            column(
              link(`/api/claims/${id}/attachments/${file.id}`, file.name),
              `${Math.ceil(file.bytes / 1024)} KB`,
            ),
            ...(canEdit
              ? [
                  button("移除", (event) =>
                    runAction(event.currentTarget, async () => {
                      await api(
                        `claims/${id}/attachments/${file.id}`,
                        "DELETE",
                      );
                      toast("附件已移除。");
                      await go("detail", id);
                    }),
                  ),
                ]
              : []),
          ),
        ),
      )
    : el("p", { class: "small" }, "目前没有上传附件。");
  const upload = canEdit
    ? form(
        async (data) => {
          const file = data.get("file");
          if (!(file instanceof File) || !file.size)
            throw new Error("请先选择票据文件。");
          if (file.size > 10 * 1024 * 1024)
            throw new Error("单个附件最大 10 MB。");
          await api(`claims/${id}/attachments`, "POST", file);
          toast("附件已上传。");
          await go("detail", id);
        },
        "上传附件",
        field("选择票据（PDF、JPG、PNG，单份最大 10 MB）", "file", {
          type: "file",
          accept: "application/pdf,image/jpeg,image/png",
          required: "",
        }),
      )
    : null;
  const board = panel(
    el("h2", {}, "单据信息"),
    el(
      "dl",
      { class: "kv" },
      fields.map(([key, value]) =>
        el("div", {}, el("dt", {}, key), el("dd", {}, value)),
      ),
    ),
  );
  const material = panel(
    el("h2", {}, "票据附件"),
    fileList,
    ...(upload ? [upload] : []),
  );
  const result = panel(
    el("h2", {}, "规则预检"),
    ...(item.policy && item.policy.version !== item.current_category.version
      ? [el(
          "p",
          { class: "notice" },
          `分类已更新至版本 ${item.current_category.version}（${item.current_category.active ? "启用" : "停用"}）。此轮审核依据提交时版本 ${item.policy.version}。`,
        )]
      : []),
    ...(item.policy
      ? [
          el(
            "p",
            { class: "small" },
            `提交时规则 · ${item.policy.group_name} / ${item.policy.name} · 版本 ${item.policy.version}`,
          ),
        ]
      : []),
    el(
      "ul",
      { class: "check-list" },
      item.checks.map((check) =>
        el(
          "li",
          {},
          el("div", {}, el("strong", {}, check.rule), el("p", {}, check.note)),
          el(
            "span",
            { class: `status ${check.level}` },
            { pass: "通过", block: "需补齐", warn: "请核对", info: "待核实" }[
              check.level
            ],
          ),
        ),
      ),
    ),
    ...(canEdit
      ? [
          el(
            "div",
            { class: "form-actions" },
            button(
              "提交审核",
              (event) =>
                runAction(event.currentTarget, async () => {
                  await api(`claims/${id}/submit`, "POST", {
                    version: item.version,
                  });
                  toast("已提交审核。");
                  await go("detail", id);
                }),
              "primary",
            ),
          ),
        ]
      : []),
  );
  const decision = canReview
    ? panel(
        el("h2", {}, "人工审核"),
        form(
          async (data) => {
            await api(`claims/${id}/review`, "POST", {
              ...Object.fromEntries(data),
              version: item.version,
            });
            toast("审核决定已记录。");
            await go("detail", id);
          },
          "确认审核决定",
          field("审核决定", "decision", {
            tag: "select",
            required: "",
            children: [
              option("", "请选择"),
              option("approved", "审核通过"),
              option("returned", "退回补充"),
              option("rejected", "驳回"),
            ],
          }),
          field("审核说明（退回、驳回或带风险通过时必填）", "note", {
            tag: "textarea",
            maxlength: 1000,
          }),
        ),
      )
    : null;
  const history = item.history.length
    ? panel(
        el("h2", {}, "审核历史"),
        el(
          "ul",
          { class: "check-list" },
          item.history.map((event) =>
            el(
              "li",
              {},
              el(
                "div",
                {},
                el("strong", {}, statuses[event.decision]),
                el("p", {}, event.note || "未填写备注"),
                el(
                  "details",
                  { class: "review-evidence" },
                  el("summary", {}, `查看当时依据 · 规则版本 ${event.policy_version ?? "未记录"}`),
                  el("dl", {},
                    event.checks.map(({ rule, note }) =>
                      el("div", {}, el("dt", {}, rule), el("dd", {}, note)),
                    ),
                  ),
                ),
              ),
              el(
                "time",
                { class: "small", datetime: event.at },
                timestamp(event.at),
              ),
            ),
          ),
        ),
      )
    : null;
  const right = el(
    "div",
    { class: "sections" },
    result,
    ...(item.model_advice === "available" ? [modelPanel(item)] : []),
    ...(decision ? [decision] : []),
    ...(history ? [history] : []),
  );
  const previous = item.decision_note
    ? el("p", { class: "notice" }, `审核说明：${item.decision_note}`)
    : null;
  return [
    heading(
      item.title,
      `${short(item.id)} · ${statuses[item.status]}`,
      el(
        "div",
        { class: "row-actions" },
        button("返回列表", () => go("claims")),
        button("导出复核依据", () => exportEvidence(item)),
        ...(canEdit ? [button("编辑单据", () => go("edit", id))] : []),
        ...(canWithdraw
          ? [
              button("撤回到草稿", (event) =>
                runAction(event.currentTarget, async () => {
                  if (
                    !window.confirm(
                      "撤回后单据会返回草稿，并从审核队列移除。确认撤回？",
                    )
                  )
                    return;
                  await api(`claims/${id}/withdraw`, "POST", {
                    version: item.version,
                  });
                  toast("已撤回到草稿。");
                  await go("detail", id);
                }),
              ),
            ]
          : []),
      ),
    ),
    ...(previous ? [previous] : []),
    el(
      "div",
      { class: "details" },
      el("div", { class: "sections" }, board, material),
      right,
    ),
  ];
}
async function categories() {
  const list = await api("categories");
  const selected = list.find((item) => item.id === state.id);
  const edit = form(
    async (data) => {
      const values = Object.fromEntries(data);
      values.active = data.has("active");
      values.receipt_required = data.has("receipt_required");
      if (selected) values.version = selected.version;
      await api(
        selected ? `categories/${selected.id}` : "categories",
        "POST",
        values,
      );
      toast("已保存分类规则。");
      await go("categories", null);
    },
    selected ? "保存规则" : "新增分类",
    field("一级类目", "group_name", {
      value: selected?.group_name,
      required: "",
      maxlength: 60,
      placeholder: "例如差旅、办公或采购",
    }),
    field("费用明细类目", "name", {
      value: selected?.name,
      required: "",
      maxlength: 60,
      placeholder: "由管理员填写",
    }),
    field("单笔限额（人民币元，可留空）", "limit", {
      value:
        selected?.limit_cents != null
          ? (selected.limit_cents / 100).toFixed(2)
          : "",
      inputmode: "decimal",
    }),
    el(
      "div",
      { class: "section" },
      checkbox(
        "提交时要求票据",
        "receipt_required",
        selected?.receipt_required ?? true,
      ),
      checkbox("启用分类", "active", selected?.active ?? true),
    ),
  );
  return [
    heading(
      "费用分类",
      "按一级类目和费用明细管理单笔限额、票据要求与版本。",
      selected ? button("改为新增", () => go("categories", null)) : null,
    ),
    el(
      "div",
      { class: "sections" },
      panel(el("h2", {}, selected ? "编辑分类规则" : "新增费用分类"), edit),
      el(
        "section",
        { class: "panel" },
        list.length
          ? table(
              ["一级类目", "费用明细", "限额", "票据", "状态", "版本", "操作"],
              list.map((item) => [
                item.group_name,
                item.name,
                item.limit_cents === null ? "不限额" : money(item.limit_cents),
                item.receipt_required ? "必需" : "可选",
                item.active ? "启用" : "停用",
                String(item.version),
                button("编辑", () => go("categories", item.id)),
              ]),
            )
          : empty(
              "暂无费用分类",
              "先新增一个分类及其票据规则，员工就可以创建报销单。",
            ),
      ),
    ),
  ];
}
async function members() {
  const list = await api("members");
  const selected = list.find(
    (member) => (member.username || member.email) === state.id,
  );
  const ownerSetup = state.actor.owner
    ? panel(
        el(
          "h2",
          {},
          state.actor.username ? "重设管理员密码" : "设置管理员用户名和密码",
        ),
        form(
          async (data) => {
            const result = await api(
              "auth/owner",
              "POST",
              Object.fromEntries(data),
            );
            state.actor.username = result.username;
            toast("已设置管理员密码。下次可使用用户名和密码登录。");
            await go("members", null);
          },
          state.actor.username ? "重设密码" : "设置管理员账号",
          field("管理员用户名", "username", {
            value: state.actor.username,
            readonly: state.actor.username ? "" : null,
            required: "",
            autocomplete: "username",
            maxlength: 32,
          }),
          field("管理员密码（至少 12 位）", "password", {
            type: "password",
            required: "",
            autocomplete: "new-password",
            minlength: 12,
            maxlength: 128,
          }),
        ),
      )
    : null;
  const edit = form(
    async (data) => {
      const values = Object.fromEntries(data);
      values.active = data.has("active");
      values.reset = data.has("reset");
      values.edit = Boolean(selected);
      const result = await api("members", "POST", values);
      state.invitation = result.code ? result : null;
      toast(result.code ? "已生成一次性激活码。" : "成员权限已保存。");
      await go("members", null);
    },
    selected ? "保存权限" : "开通并生成激活码",
    ...(selected?.email && !selected?.username
      ? [
          field("原账号邮箱", "email", {
            type: "email",
            value: selected.email,
            required: "",
            readonly: "",
            maxlength: 254,
          }),
        ]
      : [
          field("用户名", "username", {
            value: selected?.username,
            required: "",
            readonly: selected ? "" : null,
            maxlength: 32,
            placeholder: "例如 zhangsan",
          }),
        ]),
    field("成员姓名", "name", {
      value: selected?.name,
      required: "",
      maxlength: 80,
    }),
    field("角色", "role", {
      tag: "select",
      value: selected?.role || "employee",
      children: Object.entries(roles).map(([value, label]) =>
        option(value, label),
      ),
    }),
    field("部门（员工与审核员必填）", "department", {
      value: selected?.department,
      maxlength: 80,
    }),
    checkbox("允许此账号访问", "active", selected?.active ?? true),
    ...(selected?.username
      ? [checkbox("重新生成激活码并撤销原密码及会话", "reset")]
      : []),
  );
  const invitation = state.invitation
    ? panel(
        el("h2", {}, "一次性激活码"),
        el("p", {}, `账号 ${state.invitation.username} · 72 小时内有效`),
        el("p", { class: "invite-code" }, state.invitation.code),
        el(
          "p",
          { class: "small" },
          "请将用户名和激活码交给对应成员，由成员在登录页激活并自行设置密码。关闭本页后可重新生成。",
        ),
        button("收起", () => {
          state.invitation = null;
          go("members");
        }),
      )
    : null;
  return [
    heading(
      "成员与权限",
      "员工仅访问本人单据，审核员按部门处理，审计员查操作记录。",
      selected ? button("改为新增", () => go("members", null)) : null,
    ),
    el(
      "div",
      { class: "sections" },
      ...(ownerSetup ? [ownerSetup] : []),
      ...(invitation ? [invitation] : []),
      panel(el("h2", {}, selected ? "调整成员权限" : "开通成员账号"), edit),
      el(
        "section",
        { class: "panel" },
        list.length
          ? table(
              ["姓名", "部门", "角色", "状态", "操作"],
              list.map((item) => [
                column(item.name, item.username || item.email),
                item.department || "—",
                roles[item.role],
                item.active
                  ? item.username && !item.activated
                    ? "待激活"
                    : "启用"
                  : "停用",
                button("调整", () =>
                  go("members", item.username || item.email),
                ),
              ]),
            )
          : empty(
              "暂无其他成员",
              "先指定用户名、部门和角色，再将生成的激活码交给成员。",
            ),
      ),
    ),
  ];
}
async function audit() {
  const events = await api(`audit?before=${state.before}`);
  return [
    heading("审计记录", "按时间查看操作类型、业务编号和状态变化。"),
    el(
      "section",
      { class: "panel" },
      events.length
        ? table(
            ["发生时间", "操作", "操作人编号", "业务编号", "原状态", "新状态"],
            events.map((event) => [
              timestamp(event.at),
              actions[event.action] || event.action,
              short(event.actor),
              short(event.object_id),
              badge(event.before_status),
              badge(event.after_status),
            ]),
          )
        : empty(
            "暂无审计记录",
            "当成员新增、规则修改或单据流转时，会在此处留下记录。",
          ),
      el(
        "div",
        { class: "pager" },
        ...(state.before
          ? [
              button("查看最近", () => {
                state.before = 0;
                go("audit");
              }),
            ]
          : []),
        ...(events.length === 100
          ? [
              button("更早记录", () => {
                state.before = events.at(-1).id;
                go("audit");
              }),
            ]
          : []),
      ),
    ),
  ];
}

const signin = document.querySelector("#signin-form");
const signinMessage = document.querySelector("#signin-message");
const switchMode = document.querySelector("#switch-signin-mode");
const password = signin.elements.password;
const code = signin.elements.code;
const start = signin.querySelector("button[type=submit]");
let activating = false;
switchMode.onclick = () => {
  activating = !activating;
  document.querySelector("#activation-code").hidden = !activating;
  code.required = activating;
  password.autocomplete = activating ? "new-password" : "current-password";
  password.minLength = activating ? 12 : 1;
  start.textContent = activating ? "激活并登录" : "登录";
  switchMode.textContent = activating
    ? "已有账号？返回登录"
    : "首次使用？激活账号";
  signinMessage.textContent = "";
  signin.elements.username.focus();
};
signin.onsubmit = async (event) => {
  event.preventDefault();
  start.disabled = true;
  signinMessage.textContent = "";
  try {
    const data = Object.fromEntries(new FormData(signin));
    await api(activating ? "auth/activate" : "auth/login", "POST", data);
    location.replace("/");
  } catch (error) {
    signinMessage.textContent = error.message;
  } finally {
    start.disabled = false;
  }
};
try {
  state.actor = await api("session");
  if (state.actor.role === "reviewer") state.filter = "pending";
  await go(
    state.actor.owner && !state.actor.username
      ? "members"
      : navFor(state.actor)[0][0],
  );
} catch (error) {
  if (error.status !== 401) signinMessage.textContent = error.message;
}
