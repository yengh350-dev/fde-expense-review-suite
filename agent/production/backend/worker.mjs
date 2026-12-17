import {
  HttpError,
  cents,
  checks,
  date,
  memberRoles,
  reviewPriority,
  statuses,
  text,
} from "./rules.mjs";
import { similarInvoice } from "./duplicate.mjs";
import {
  enableOwnerPassword,
  localUser,
  passwordAction,
  updateLocalAccount,
  usernameInput,
} from "./accounts.mjs";

const MAX_FILE = 10 * 1024 * 1024;
const ID = /^[a-f0-9-]{36}$/;
const safeHeaders = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "same-origin",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
};
const now = () => new Date().toISOString();
const uuid = () => crypto.randomUUID();
const sql = (db, statement, ...values) => db.prepare(statement).bind(...values);
const rows = async (db, statement, ...values) =>
  (await sql(db, statement, ...values).all()).results;
const one = (db, statement, ...values) => sql(db, statement, ...values).first();
const json = (data, status = 200, headers = {}) =>
  Response.json(data, { status, headers: { ...safeHeaders, ...headers } });
const demand = (condition, status, message) => {
  if (!condition) throw new HttpError(status, message);
};

async function payload(req) {
  demand(
    req.headers.get("Content-Type")?.split(";")[0] === "application/json",
    415,
    "请求格式必须为 JSON。",
  );
  let value;
  try {
    value = JSON.parse(new TextDecoder().decode(await readLimited(req, 32768)));
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(400, "无法读取请求内容。");
  }
  demand(
    value && typeof value === "object" && !Array.isArray(value),
    400,
    "请求数据格式不正确。",
  );
  return value;
}

async function readLimited(req, limit) {
  demand(
    Number(req.headers.get("Content-Length") || 0) <= limit,
    413,
    "请求超过大小限制。",
  );
  if (!req.body) return new Uint8Array(0);
  const reader = req.body.getReader();
  const parts = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limit) {
        await reader.cancel();
        throw new HttpError(413, "请求超过大小限制。");
      }
      parts.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const data = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    data.set(part, offset);
    offset += part.byteLength;
  }
  return data;
}

async function user(req, env) {
  const existing = await localUser(req, env);
  if (existing) return existing;
  demand(!env.PASSWORD_ONLY, 401, "请先登录。");
  // Sites Dispatch terminates sign-in and supplies these identity headers.
  const id = req.headers.get("oai-authenticated-user-id");
  const email = req.headers
    .get("oai-authenticated-user-email")
    ?.trim()
    .toLowerCase();
  demand(id && email, 401, "请先登录。");
  demand(env.EXPENSE_OWNER_EMAIL, 503, "管理员身份尚未配置。");
  if (email === env.EXPENSE_OWNER_EMAIL.trim().toLowerCase()) {
    const account = await one(
      env.DB,
      "SELECT username FROM local_accounts WHERE principal_id=?",
      id,
    );
    return {
      id,
      name: "系统管理员",
      role: "admin",
      department: "",
      auth: "site",
      owner: true,
      username: account?.username,
    };
  }
  let record = await one(
    env.DB,
    "SELECT * FROM members WHERE email = ? AND active = 1",
    email,
  );
  demand(record, 403, "此账号尚未开通工作台权限，请联系管理员。");
  if (!record.identity_id) {
    record =
      (await one(
        env.DB,
        "UPDATE members SET identity_id = ? WHERE email = ? AND active = 1 AND identity_id IS NULL RETURNING *",
        id,
        email,
      )) ??
      (await one(
        env.DB,
        "SELECT * FROM members WHERE email = ? AND active = 1",
        email,
      ));
  }
  demand(
    record?.identity_id === id,
    403,
    "该成员身份已绑定，请联系管理员核对。",
  );
  return {
    id,
    name: record.name,
    role: record.role,
    department: record.department,
    auth: "site",
  };
}

function scope(actor) {
  if (actor.role === "admin") return ["c.status <> 'draft'", []];
  if (actor.role === "reviewer")
    return ["c.department = ? AND c.status <> 'draft'", [actor.department]];
  demand(actor.role === "employee", 403, "此角色无权查看报销单。");
  return ["c.owner_id = ?", [actor.id]];
}

async function claimFor(db, actor, id) {
  const [condition, args] = scope(actor);
  const claim = await one(
    db,
    `SELECT c.*, t.group_name, t.name AS category_name
    FROM claims c JOIN categories t ON t.id = c.category_id WHERE c.id = ? AND (${condition})`,
    id,
    ...args,
  );
  demand(claim, 404, "找不到该报销单。");
  return claim;
}

function editAllowed(claim, actor) {
  demand(
    actor.role === "employee" && claim.owner_id === actor.id,
    403,
    "只有申请人可修改此单据。",
  );
  demand(
    ["draft", "returned"].includes(claim.status),
    409,
    "该单据当前不可修改。",
  );
}

async function caseFields(db, body) {
  const title = text(body.title, "报销标题", 100);
  const project = text(body.project, "项目或成本中心", 80);
  const merchant = text(body.merchant, "商户或收款方", 120);
  const invoice = text(body.invoice ?? "", "票据编号", 80, false);
  const notes = text(body.notes ?? "", "费用说明", 1000, false);
  const expenseDate = date(body.expense_date, "费用日期");
  const amount = cents(body.amount);
  demand(amount > 0, 422, "报销金额必须大于零。");
  const category = await one(
    db,
    "SELECT * FROM categories WHERE id = ? AND active = 1",
    text(body.category_id, "费用分类", 36),
  );
  demand(category, 422, "请选择一个启用的费用分类。");
  return [
    project,
    title,
    expenseDate,
    category.id,
    amount,
    merchant,
    invoice,
    invoice
      .normalize("NFKC")
      .toUpperCase()
      .replace(/[\s-]+/gu, ""),
    notes,
  ];
}

async function evaluate(db, claim, policy) {
  const evidence = await one(
    db,
    `SELECT COUNT(*) AS count,
    EXISTS(SELECT 1 FROM claims x WHERE x.id <> ? AND x.invoice_key = ? AND x.invoice_key <> '' AND x.status IN ('pending','approved')) AS invoice_duplicate,
    EXISTS(SELECT 1 FROM attachments a JOIN attachments b ON a.digest = b.digest
           JOIN claims x ON x.id = b.claim_id WHERE a.claim_id = ? AND b.claim_id <> ? AND x.status IN ('pending','approved')) AS file_duplicate
    FROM attachments WHERE claim_id = ?`,
    claim.id,
    claim.invoice_key,
    claim.id,
    claim.id,
    claim.id,
  );
  if (!evidence.invoice_duplicate && !evidence.file_duplicate && claim.invoice_key.length >= 8) {
    const candidates = await rows(
      db,
      `SELECT merchant, invoice_key FROM claims
      WHERE department = ? AND category_id = ? AND amount_cents = ?
        AND expense_date BETWEEN date(?, '-2 days') AND date(?, '+2 days')
        AND id <> ? AND status IN ('pending','approved') AND invoice_key <> ''
      ORDER BY ABS(julianday(expense_date) - julianday(?)), expense_date DESC, id LIMIT 120`,
      claim.department, claim.category_id, claim.amount_cents, claim.expense_date, claim.expense_date, claim.id, claim.expense_date,
    );
    evidence.similar_duplicate = similarInvoice(claim, candidates);
  }
  return checks(claim, policy, evidence);
}

const currentCategory = (db, claim) =>
  one(db, "SELECT * FROM categories WHERE id = ?", claim.category_id);

async function liveChecks(db, claim, category) {
  if (!["draft", "returned", "pending"].includes(claim.status)) return undefined;
  const policy = claim.status === "pending"
    ? JSON.parse(claim.policy_json)
    : category ?? await currentCategory(db, claim);
  return evaluate(db, claim, policy);
}

function canRequestAdvice(actor, claim) {
  if (actor.role === "reviewer") return claim.status === "pending";
  return actor.role === "employee" &&
    claim.owner_id === actor.id &&
    ["draft", "returned", "pending"].includes(claim.status);
}

async function reviewAdvice(req, env, actor, claim) {
  demand(canRequestAdvice(actor, claim), 403, "当前角色或单据状态不能生成复核建议。");
  demand(env.advise, 503, "当前部署未启用模型复核建议。");
  const { version } = await payload(req);
  demand(version === claim.version, 409, "单据已变更，请刷新后重试。");
  const before = await liveChecks(env.DB, claim);
  const result = await env.advise(before);
  if (result.error) throw new HttpError(result.status, result.error);
  const currentActor = await user(req, env);
  const current = await claimFor(env.DB, currentActor, claim.id);
  demand(
    canRequestAdvice(currentActor, current) && current.version === version &&
      JSON.stringify(await liveChecks(env.DB, current)) === JSON.stringify(before),
    409,
    "单据或预检依据已更新，请刷新后重新生成建议。",
  );
  return json(result);
}

async function workflow(db, req, actor, claim, action) {
  const body = await payload(req);
  demand(body.version === claim.version, 409, "单据已变更，请刷新后重试。");
  const timestamp = now();
  if (action === "withdraw") {
    demand(
      actor.role === "employee" && actor.id === claim.owner_id,
      403,
      "只有申请人可以撤回单据。",
    );
    demand(claim.status === "pending", 409, "只有待审核的单据可以撤回。");
    const updated = await one(
      db,
      `UPDATE claims SET status='draft', version=version+1, policy_json=NULL, checks_json=NULL, review_rank=0,
      event_action='withdraw',event_actor=?,updated_at=? WHERE id=? AND version=? AND status='pending' RETURNING id,version,status`,
      actor.id,
      timestamp,
      claim.id,
      claim.version,
    );
    demand(updated, 409, "单据已被处理或变更，请刷新。");
    return json(updated);
  }
  if (action === "submit") {
    editAllowed(claim, actor);
    const policy = await one(
      db,
      "SELECT * FROM categories WHERE id = ? AND active = 1",
      claim.category_id,
    );
    demand(policy, 422, "费用分类已停用，请修改为启用的分类后提交。");
    const results = await evaluate(db, claim, policy);
    demand(
      !results.some((item) => item.level === "block"),
      422,
      results
        .filter((item) => item.level === "block")
        .map((item) => item.note)
        .join(" "),
    );
    const updated = await one(
      db,
      `UPDATE claims SET status = 'pending', version = version + 1, policy_json = ?,
      checks_json = ?, review_rank = ?, event_action = 'submit', event_actor = ?, updated_at = ?
      WHERE id = ? AND version = ? AND EXISTS (SELECT 1 FROM categories WHERE id = ? AND version = ? AND active = 1)
      RETURNING id, version, status`,
      JSON.stringify(policy),
      JSON.stringify(results),
      reviewPriority(results),
      actor.id,
      timestamp,
      claim.id,
      claim.version,
      policy.id,
      policy.version,
    );
    demand(updated, 409, "单据或分类规则已更新，请刷新后重试。");
    return json(updated);
  }
  demand(
    actor.role === "reviewer" && actor.id !== claim.owner_id,
    403,
    "仅同部门审核员可处理，且不得审核本人单据。",
  );
  demand(claim.status === "pending", 409, "该单据已经处理。");
  const decision = body.decision;
  demand(
    ["approved", "returned", "rejected"].includes(decision),
    422,
    "请选择有效的审核决定。",
  );
  const outcome = await evaluate(db, claim, JSON.parse(claim.policy_json));
  const warning = outcome.some((item) => item.level === "warn");
  const note = text(
    body.note ?? "",
    "审核说明",
    1000,
    decision !== "approved" || warning,
  );
  const updated = await one(
    db,
    `UPDATE claims SET status = ?, decision_note = ?, checks_json = ?, review_rank = ?, version = version + 1,
    event_action = ?, event_actor = ?, updated_at = ? WHERE id = ? AND version = ? AND status = 'pending' RETURNING id, version, status`,
    decision,
    note,
    JSON.stringify(outcome),
    reviewPriority(outcome),
    decision,
    actor.id,
    timestamp,
    claim.id,
    claim.version,
  );
  demand(updated, 409, "此单据已由其他人处理，请刷新。");
  return json(updated);
}

function mediaType(data) {
  const starts = (...bytes) =>
    bytes.every((byte, offset) => data[offset] === byte);
  if (starts(0x25, 0x50, 0x44, 0x46, 0x2d)) return "application/pdf";
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))
    return "image/png";
  throw new HttpError(415, "附件仅支持有效的 PDF、JPG 或 PNG 文件。");
}

async function upload(req, env, actor, claim) {
  editAllowed(claim, actor);
  let filename;
  try {
    filename = decodeURIComponent(req.headers.get("x-filename") ?? "");
  } catch {
    throw new HttpError(422, "附件名称无效。");
  }
  const name = text(filename.replace(/[\\/]/g, "_"), "附件名称", 160);
  const data = await readLimited(req, MAX_FILE);
  const mime = mediaType(data);
  const digest = Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", data)),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
  const id = uuid();
  const key = `${claim.id}/${id}`;
  const stamp = now();
  await env.BUCKET.put(key, data);
  try {
    const result = await env.DB.batch([
      sql(
        env.DB,
        `INSERT INTO attachments(id, claim_id, name, mime, bytes, digest, uploaded_at)
        SELECT ?, id, ?, ?, ?, ?, ? FROM claims WHERE id = ? AND owner_id = ? AND status IN ('draft','returned')
        AND (SELECT COUNT(*) FROM attachments WHERE claim_id = ?) < 8
        AND NOT EXISTS (SELECT 1 FROM attachments WHERE claim_id = ? AND digest = ?)`,
        id,
        name,
        mime,
        data.byteLength,
        digest,
        stamp,
        claim.id,
        actor.id,
        claim.id,
        claim.id,
        digest,
      ),
      sql(
        env.DB,
        `UPDATE claims SET version = version + 1, updated_at = ?, event_action = 'attach', event_actor = ?
        WHERE id = ? AND EXISTS (SELECT 1 FROM attachments WHERE id = ?)`,
        stamp,
        actor.id,
        claim.id,
        id,
      ),
    ]);
    demand(
      result[0].meta.changes === 1,
      409,
      "该附件已存在、单据状态已变更或已达到 8 份附件上限。",
    );
  } catch (err) {
    try {
      const persisted = await one(env.DB, "SELECT id FROM attachments WHERE id = ?", id);
      if (!persisted) await env.BUCKET.delete(key);
    } catch {
      console.error("expense_attachment_cleanup_pending", { key });
    }
    throw err;
  }
  return json({ id }, 201);
}

async function attachment(req, env, actor, claim, id) {
  const file = await one(
    env.DB,
    "SELECT * FROM attachments WHERE claim_id = ? AND id = ?",
    claim.id,
    id,
  );
  demand(file, 404, "找不到该附件。");
  const key = `${claim.id}/${id}`;
  if (req.method === "DELETE") {
    editAllowed(claim, actor);
    const result = await env.DB.batch([
      sql(
        env.DB,
        "DELETE FROM attachments WHERE id = ? AND claim_id = ? AND EXISTS (SELECT 1 FROM claims WHERE id = ? AND version = ? AND status IN ('draft','returned'))",
        id,
        claim.id,
        claim.id,
        claim.version,
      ),
      sql(
        env.DB,
        `UPDATE claims SET version = version + 1, updated_at = ?, event_action = 'remove_attachment', event_actor = ?
        WHERE id = ? AND version = ? AND changes() = 1`,
        now(),
        actor.id,
        claim.id,
        claim.version,
      ),
    ]);
    demand(result[0].meta.changes === 1, 409, "单据已变更，请刷新。");
    await env.BUCKET.delete(key).catch(() => {
      console.error("expense_attachment_cleanup_pending", { key });
    });
    return json({ id });
  }
  demand(req.method === "GET", 405, "此操作不受支持。");
  const object = await env.BUCKET.get(key);
  demand(object, 404, "附件文件不可用，请联系管理员。");
  return new Response(object.body, {
    headers: {
      ...safeHeaders,
      "Content-Type": "application/octet-stream",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(file.name).replace(/['()*]/g, (char) => "%" + char.charCodeAt(0).toString(16))}`,
    },
  });
}

function claimResult(claim, files, currentChecks) {
  const {
    invoice_key,
    owner_id,
    event_actor,
    event_action,
    policy_json,
    checks_json,
    ...record
  } = claim;
  return {
    ...record,
    attachments: files,
    policy: policy_json ? JSON.parse(policy_json) : null,
    checks: currentChecks ?? (checks_json ? JSON.parse(checks_json) : []),
  };
}

async function manage(req, env, actor, resource, id) {
  const db = env.DB;
  demand(actor.role === "admin", 403, "仅管理员可修改成员和分类。");
  if (resource === "members" && req.method === "GET")
    return json(
      await rows(
        db,
        `SELECT CASE WHEN a.username IS NULL THEN m.email END AS email,
    m.name,m.department,m.role,m.active,a.username,(a.digest IS NOT NULL) AS activated
    FROM members m LEFT JOIN local_accounts a ON a.principal_id=m.identity_id WHERE m.identity_id IS NULL OR m.identity_id<>?
    ORDER BY m.active DESC,m.department,m.name LIMIT 200`,
        actor.id,
      ),
    );
  demand(req.method === "POST", 405, "此操作不受支持。");
  const body = await payload(req);
  if (resource === "members") {
    if (body.username !== undefined) {
      const username = usernameInput(body.username);
      demand(
        memberRoles.includes(body.role) && typeof body.active === "boolean",
        422,
        "请选择有效角色和账号状态。",
      );
      const name = text(body.name, "成员姓名", 80);
      const department = text(
        body.department,
        "部门",
        80,
        ["employee", "reviewer"].includes(body.role),
      );
      const record = await one(
        db,
        "SELECT m.identity_id FROM local_accounts a JOIN members m ON m.identity_id=a.principal_id WHERE a.username=?",
        username,
      );
      demand(
        Boolean(record) === (body.edit === true),
        409,
        "账号状态已变化，请刷新列表。",
      );
      return json(
        await updateLocalAccount(
          db,
          actor,
          { ...body, username, name, department },
          record,
        ),
      );
    }
    const email = text(body.email, "账号邮箱", 254).toLowerCase();
    demand(/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email), 422, "请填写有效邮箱。");
    demand(
      email !== env.EXPENSE_OWNER_EMAIL.trim().toLowerCase(),
      409,
      "初始管理员由部署配置管理。",
    );
    demand(
      memberRoles.includes(body.role) && typeof body.active === "boolean",
      422,
      "请选择有效角色和账号状态。",
    );
    const name = text(body.name, "成员姓名", 80);
    const department = text(
      body.department,
      "部门",
      80,
      ["employee", "reviewer"].includes(body.role),
    );
    await db.batch([
      sql(
        db,
        `INSERT INTO members(email,name,department,role,active) VALUES (?,?,?,?,?) ON CONFLICT(email)
        DO UPDATE SET name=excluded.name, department=excluded.department, role=excluded.role, active=excluded.active`,
        email,
        name,
        department,
        body.role,
        Number(body.active),
      ),
      sql(
        db,
        "INSERT INTO audit(at,actor,action,object_id) VALUES (?,?,?,?)",
        now(),
        actor.id,
        "member_config",
        await hashLabel(email),
      ),
    ]);
    return json({ email });
  }
  const group = text(body.group_name, "一级类目", 60);
  const name = text(body.name, "费用明细类目", 60);
  demand(
    typeof body.receipt_required === "boolean" &&
      typeof body.active === "boolean",
    422,
    "请选择分类状态和附件规则。",
  );
  const limit = body.limit === "" ? null : cents(body.limit);
  if (id)
    demand(
      ID.test(id) && Number.isSafeInteger(body.version),
      422,
      "分类版本不正确。",
    );
  const categoryId = id || uuid();
  const clause = id
    ? sql(
        db,
        `UPDATE OR IGNORE categories SET group_name=?,name=?,limit_cents=?,receipt_required=?,active=?,version=version+1 WHERE id=? AND version=?`,
        group,
        name,
        limit,
        Number(body.receipt_required),
        Number(body.active),
        id,
        body.version,
      )
    : sql(
        db,
        "INSERT OR IGNORE INTO categories(id,group_name,name,limit_cents,receipt_required,active) VALUES (?,?,?,?,?,?)",
        categoryId,
        group,
        name,
        limit,
        Number(body.receipt_required),
        Number(body.active),
      );
  const result = await db.batch([
    clause,
    sql(
      db,
      "INSERT INTO audit(at,actor,action,object_id) SELECT ?,?,?,? WHERE changes() = 1",
      now(),
      actor.id,
      "category_config",
      categoryId,
    ),
  ]);
  demand(result[0].meta.changes === 1, 409, "分类已存在或版本已变更，请刷新。");
  return json({ id: categoryId });
}

async function hashLabel(value) {
  const data = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(data), (b) =>
    b.toString(16).padStart(2, "0"),
  )
    .join("")
    .slice(0, 16);
}

function claimFilters(actor, params) {
  const [permission, args] = scope(actor);
  const status = params.get("status") || "";
  const search = (params.get("q") || "").slice(0, 100);
  const category = (params.get("category") || "").slice(0, 36);
  const from = params.get("from") ? date(params.get("from"), "起始日期") : "";
  const to = params.get("to") ? date(params.get("to"), "截止日期") : "";
  demand(!status || statuses.includes(status), 422, "单据状态无效。");
  demand(!from || !to || from <= to, 422, "起始日期不能晚于截止日期。");
  return {
    condition: `${permission} AND (? = '' OR c.status=?) AND (? = '' OR c.category_id=?)
      AND (? = '' OR c.expense_date>=?) AND (? = '' OR c.expense_date<=?)
      AND (? = '' OR instr(lower(c.title || ' ' || c.project || ' ' || c.merchant || ' ' || c.id),lower(?))>0)`,
    args: [
      ...args,
      status,
      status,
      category,
      category,
      from,
      from,
      to,
      to,
      search,
      search,
    ],
  };
}

const listSelect = `SELECT c.id,c.title,c.owner_name,c.department,c.project,c.amount_cents,c.status,c.expense_date,c.updated_at,c.review_rank,
  t.name AS category_name,t.group_name FROM claims c JOIN categories t ON t.id=c.category_id`;

function csvValue(value) {
  const raw = String(value ?? "");
  const safe =
    /^\s*[=+\-@]/u.test(raw) || /^[\t\r\n]/u.test(raw) ? "'" + raw : raw;
  return '"' + safe.replaceAll('"', '""') + '"';
}

async function exportClaims(db, actor, params) {
  const { condition, args } = claimFilters(actor, params);
  const list = await rows(
    db,
    `${listSelect} WHERE ${condition} ORDER BY c.updated_at DESC,c.id LIMIT 5001`,
    ...args,
  );
  demand(list.length <= 5000, 422, "台账超过 5,000 条，请缩小日期范围再导出。");
  const labels = {
    draft: "草稿",
    pending: "待审核",
    returned: "待补充",
    approved: "已通过",
    rejected: "已驳回",
  };
  const values = [
    [
      "单据编号",
      "标题",
      "申请人",
      "部门",
      "项目或成本中心",
      "一级类目",
      "明细",
      "金额（人民币元）",
      "费用日期",
      "状态",
    ],
    ...list.map((row) => [
      row.id,
      row.title,
      row.owner_name,
      row.department,
      row.project,
      row.group_name,
      row.category_name,
      (row.amount_cents / 100).toFixed(2),
      row.expense_date,
      labels[row.status],
    ]),
  ];
  return new Response(
    "\uFEFF" +
      values.map((row) => row.map(csvValue).join(",")).join("\r\n") +
      "\r\n",
    {
      headers: {
        ...safeHeaders,
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="expense-ledger.csv"',
      },
    },
  );
}

async function api(req, env, url) {
  const db = env.DB;
  const path = url.pathname.split("/").slice(2);
  const [resource, id, action, attachmentId] = path;
  const method = req.method;
  if (resource === "health" && path.length === 1 && method === "GET") {
    demand(db && env.BUCKET && (env.PASSWORD_ONLY || env.EXPENSE_OWNER_EMAIL), 503, "服务仍在配置。");
    await one(
      db,
      "SELECT EXISTS(SELECT 1 FROM categories), EXISTS(SELECT 1 FROM local_accounts)",
    );
    return json({ status: "ready" });
  }
  if (method !== "GET")
    demand(
      req.headers.get("Origin") === url.origin,
      403,
      "请从工作台发起此操作。",
    );
  if (
    resource === "auth" &&
    path.length === 2 &&
    method === "POST" &&
    ["login", "activate", "logout"].includes(id)
  ) {
    const cookie = await passwordAction(
      req,
      env,
      id,
      id === "logout" ? null : await payload(req),
    );
    return json({ ok: true }, 200, { "Set-Cookie": cookie });
  }
  const actor = await user(req, env);
  if (
    resource === "auth" &&
    id === "owner" &&
    path.length === 2 &&
    method === "POST"
  ) {
    return json(
      { username: await enableOwnerPassword(db, actor, await payload(req)) },
      201,
    );
  }
  if (resource === "session" && path.length === 1 && method === "GET")
    return json(env.PASSWORD_ONLY ? { ...actor, signout_path: "/", demo: Boolean(env.DEMO) } : actor);
  if (resource === "categories" && path.length === 1 && method === "GET") {
    return json(
      await rows(
        db,
        "SELECT * FROM categories WHERE active = 1 OR ? = 'admin' ORDER BY group_name,name LIMIT 500",
        actor.role,
      ),
    );
  }
  if (
    (resource === "members" && path.length === 1) ||
    (resource === "categories" && path.length <= 2)
  )
    return manage(req, env, actor, resource, id);
  if (resource === "audit" && path.length === 1 && method === "GET") {
    demand(
      ["auditor", "admin"].includes(actor.role),
      403,
      "仅审计员和管理员可访问。",
    );
    const before = parseInt(url.searchParams.get("before") ?? "0", 10);
    return json(
      await rows(
        db,
        "SELECT * FROM audit WHERE id < ? ORDER BY id DESC LIMIT 100",
        before > 0 ? before : Number.MAX_SAFE_INTEGER,
      ),
    );
  }
  if (resource === "overview" && path.length === 1 && method === "GET") {
    const { condition, args } = claimFilters(actor, url.searchParams);
    const [byStatus, byCategory] = await Promise.all([
      rows(
        db,
        `SELECT c.status,COUNT(*) AS count,COALESCE(SUM(c.amount_cents),0) AS cents
        FROM claims c WHERE ${condition} GROUP BY c.status`,
        ...args,
      ),
      rows(
        db,
        `SELECT t.group_name,COUNT(*) AS count,COALESCE(SUM(c.amount_cents),0) AS cents
        FROM claims c JOIN categories t ON t.id=c.category_id WHERE ${condition}
        GROUP BY t.group_name ORDER BY cents DESC,t.group_name LIMIT 20`,
        ...args,
      ),
    ]);
    return json({ byStatus, byCategory });
  }
  demand(resource === "claims" && path.length <= 4, 404, "接口不存在。");
  if (id === "export" && path.length === 2 && method === "GET")
    return exportClaims(db, actor, url.searchParams);
  if (!id && method === "GET") {
    const { condition, args } = claimFilters(actor, url.searchParams);
    const offset = Math.max(
      0,
      Math.min(
        100000,
        Number.parseInt(url.searchParams.get("offset"), 10) || 0,
      ),
    );
    const prioritize = actor.role === "reviewer" &&
      url.searchParams.get("status") === "pending" && url.searchParams.get("sort") === "review_priority";
    const pending = prioritize ? " AND c.status = 'pending'" : "";
    const rank = prioritize ? "c.review_rank DESC," : "";
    return json(
      await rows(
        db,
        `${listSelect} WHERE ${condition}${pending} ORDER BY ${rank}c.updated_at DESC,c.id LIMIT 51 OFFSET ?`,
        ...args,
        offset,
      ),
    );
  }
  if (!id && method === "POST") {
    demand(actor.role === "employee", 403, "请使用员工账号创建报销单。");
    const values = await caseFields(db, await payload(req));
    const claimId = uuid();
    const stamp = now();
    await sql(
      db,
      `INSERT INTO claims(id,owner_id,owner_name,department,project,title,expense_date,category_id,amount_cents,merchant,invoice,invoice_key,notes,status,event_action,event_actor,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'draft','create',?,?,?)`,
      claimId,
      actor.id,
      actor.name,
      actor.department,
      ...values,
      actor.id,
      stamp,
      stamp,
    ).run();
    return json({ id: claimId }, 201);
  }
  demand(ID.test(id ?? ""), 404, "单据不存在。");
  const claim = await claimFor(db, actor, id);
  if (!action && method === "GET") {
    const files = await rows(
      db,
      "SELECT id,name,bytes,mime,uploaded_at FROM attachments WHERE claim_id = ? ORDER BY uploaded_at,id",
      id,
    );
    const category = await currentCategory(db, claim);
    const results = await liveChecks(db, claim, category);
    const history = await rows(
      db,
      "SELECT at,decision,note,version,policy_json,checks_json FROM review_history WHERE claim_id = ? ORDER BY version DESC LIMIT 100",
      id,
    );
    return json({
      ...claimResult(claim, files, results),
      checked_at: now(),
      current_category: { version: category.version, active: Boolean(category.active) },
      history: history.map(({ policy_json, checks_json, ...event }) => ({
        ...event,
        policy_version: JSON.parse(policy_json).version,
        checks: JSON.parse(checks_json),
      })),
      model_advice: env.advise && canRequestAdvice(actor, claim) ? "available" : "unavailable",
    });
  }
  if (!action && method === "PUT") {
    editAllowed(claim, actor);
    const body = await payload(req);
    demand(body.version === claim.version, 409, "单据已变更，请刷新。");
    const values = await caseFields(db, body);
    const updated = await one(
      db,
      `UPDATE claims SET project=?,title=?,expense_date=?,category_id=?,amount_cents=?,merchant=?,invoice=?,invoice_key=?,notes=?,
      version=version+1, event_action='edit',event_actor=?,updated_at=? WHERE id=? AND version=? RETURNING id, version`,
      ...values,
      actor.id,
      now(),
      id,
      claim.version,
    );
    demand(updated, 409, "单据已变更，请刷新。");
    return json(updated);
  }
  if (
    path.length === 3 &&
    ["submit", "review", "withdraw"].includes(action) &&
    method === "POST"
  )
    return workflow(db, req, actor, claim, action);
  if (path.length === 3 && action === "advice" && method === "POST")
    return reviewAdvice(req, env, actor, claim);
  if (path.length === 3 && action === "attachments" && method === "POST")
    return upload(req, env, actor, claim);
  if (
    path.length === 4 &&
    action === "attachments" &&
    ID.test(attachmentId || "")
  )
    return attachment(req, env, actor, claim, attachmentId);
  throw new HttpError(405, "此操作不受支持。");
}

export function makeWorker(assets) {
  return {
    async fetch(req, env) {
      const url = new URL(req.url);
      try {
        if (url.pathname.startsWith("/api/")) return await api(req, env, url);
        if (req.method !== "GET") throw new HttpError(405, "此操作不受支持。");
        const asset = Object.hasOwn(assets, url.pathname)
          ? assets[url.pathname]
          : null;
        if (!asset) throw new HttpError(404, "此页面不存在。");
        return new Response(asset.body(), {
          headers: {
            ...safeHeaders,
            "Content-Type": asset.type,
            "Cache-Control":
              url.pathname === "/" ? "no-cache" : "public, max-age=300",
          },
        });
      } catch (err) {
        if (err instanceof HttpError)
          return json({ error: err.message }, err.status);
        console.error("expense_workspace_request_failed", {
          route: url.pathname.split("/").slice(0, 3).join("/"),
          kind: err?.name,
        });
        return json({ error: "服务暂时无法完成请求，请重试。" }, 503);
      }
    },
  };
}
