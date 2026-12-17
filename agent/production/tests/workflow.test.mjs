import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { makeWorker } from "../backend/worker.mjs";
import { cents, checks } from "../backend/rules.mjs";

const worker = makeWorker({
  "/": { type: "text/html", body: () => "<h1>工作台</h1>" },
});
const owner = ["admin1", "owner@example.invalid"];
const employee = ["employee1", "employee@example.invalid"];
const reviewer = ["reviewer1", "reviewer@example.invalid"];
const other = ["employee2", "other@example.invalid"];
const outsider = ["reviewer2", "outsider@example.invalid"];
const evidence = Uint8Array.of(0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x0a);

function setup() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  sqlite.exec(
    readFileSync(
      new URL("../drizzle/0000_expense_workspace.sql", import.meta.url),
      "utf8",
    ),
  );
  sqlite.exec(
    readFileSync(
      new URL("../drizzle/0001_password_accounts.sql", import.meta.url),
      "utf8",
    ),
  );
  sqlite.exec(readFileSync(new URL("../drizzle/0002_review_priority.sql", import.meta.url), "utf8"));
  const objects = new Map();
  const env = {
    EXPENSE_OWNER_EMAIL: owner[1],
    DB: {
      prepare(query) {
        const stmt = sqlite.prepare(query);
        return {
          bind(...args) {
            return {
              async first() {
                return stmt.get(...args) || null;
              },
              async all() {
                return { results: stmt.all(...args) };
              },
              run() {
                return { meta: { changes: Number(stmt.run(...args).changes) } };
              },
            };
          },
        };
      },
      async batch(statements) {
        sqlite.exec("BEGIN IMMEDIATE");
        try {
          const out = statements.map((statement) => statement.run());
          sqlite.exec("COMMIT");
          return out;
        } catch (error) {
          sqlite.exec("ROLLBACK");
          throw error;
        }
      },
    },
    BUCKET: {
      async put(key, value) {
        objects.set(key, value);
      },
      async delete(key) {
        objects.delete(key);
      },
      async get(key) {
        return objects.has(key) ? { body: objects.get(key) } : null;
      },
    },
  };
  async function call(
    route,
    { method = "GET", as, body, origin = "https://work.test", cookie } = {},
  ) {
    const headers = new Headers({ Origin: origin });
    if (cookie) headers.set("Cookie", cookie);
    if (as) {
      headers.set("oai-authenticated-user-id", as[0]);
      headers.set("oai-authenticated-user-email", as[1]);
    }
    if (body instanceof Uint8Array) headers.set("X-Filename", "receipt.pdf");
    else if (body) {
      headers.set("Content-Type", "application/json");
      body = JSON.stringify(body);
    }
    const response = await worker.fetch(
      new Request(`https://work.test${route}`, { method, headers, body }),
      env,
    );
    const result = response.headers
      .get("content-type")
      ?.includes("application/json")
      ? await response.json()
      : new Uint8Array(await response.arrayBuffer());
    return { status: response.status, result, headers: response.headers };
  }
  return { call, env, objects, sqlite };
}

test("initial workspace is empty and restricts APIs to enrolled identities", async () => {
  const { call } = setup();
  assert.equal((await call("/")).status, 200);
  assert.equal((await call("/api/health")).status, 200);
  assert.equal((await call("/api/claims")).status, 401);
  assert.equal((await call("/api/session", { as: employee })).status, 403);
  assert.deepEqual((await call("/api/categories", { as: owner })).result, []);
  assert.deepEqual((await call("/api/claims", { as: owner })).result, []);
  assert.equal(
    (
      await call("/api/members", {
        as: owner,
        method: "POST",
        origin: "https://elsewhere.test",
        body: {},
      })
    ).status,
    403,
  );
});

test("member scoping, private receipts, return and approval, audit and duplicate tracking", async () => {
  const { call, objects } = setup();
  const send = (path, as, body, method = "POST") =>
    call(`/api/${path}`, { method, as, body });
  const get = (path, as) => call(`/api/${path}`, { as });
  for (const [actor, role, department] of [
    [employee, "employee", "财务"],
    [reviewer, "reviewer", "财务"],
    [other, "employee", "财务"],
    [outsider, "reviewer", "研发"],
  ]) {
    const result = await send("members", owner, {
      email: actor[1],
      name: actor[0],
      role,
      department,
      active: true,
    });
    assert.equal(result.status, 200, JSON.stringify(result));
    assert.equal((await get("session", actor)).result.role, role);
  }
  const policy = await send("categories", owner, {
    group_name: "采购",
    name: "办公用品",
    limit: "100.00",
    receipt_required: true,
    active: true,
  });
  assert.equal(policy.status, 200, JSON.stringify(policy));
  const source = {
    title: "=1+1",
    project: "P-1",
    merchant: "Supplier",
    category_id: policy.result.id,
    expense_date: "2026-01-03",
    amount: "101.20",
    invoice: "INV-1",
    notes: "",
  };
  const fresh = await send("claims", employee, source);
  assert.equal(fresh.status, 201, JSON.stringify(fresh));
  const route = `claims/${fresh.result.id}`;
  assert.equal((await get(route, reviewer)).status, 404);
  assert.equal(
    (await send(`${route}/submit`, employee, { version: 1 })).status,
    422,
  );
  const file = await send(`${route}/attachments`, employee, evidence);
  assert.equal(file.status, 201, JSON.stringify(file));
  assert.equal(
    (await send(`${route}/attachments`, employee, evidence)).status,
    409,
  );
  assert.equal(objects.size, 1);
  const fileRoute = `${route}/attachments/${file.result.id}`;
  assert.equal((await get(fileRoute, other)).status, 404);
  assert.equal(
    (await send(fileRoute, employee, undefined, "DELETE")).status,
    200,
  );
  assert.equal(objects.size, 0);
  assert.equal((await get(route, employee)).result.version, 3);
  const reupload = await send(`${route}/attachments`, employee, evidence);
  assert.equal(reupload.status, 201);
  const submitted = await send(`${route}/submit`, employee, { version: 4 });
  assert.equal(submitted.result.status, "pending", JSON.stringify(submitted));
  assert.equal((await get(route, outsider)).status, 404);
  assert.deepEqual(
    (await get(`${route}/attachments/${reupload.result.id}`, reviewer)).result,
    evidence,
  );
  assert.equal(
    (
      await send(`${route}/review`, employee, {
        version: 5,
        decision: "approved",
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await send(`${route}/review`, reviewer, {
        version: 5,
        decision: "approved",
      })
    ).status,
    422,
  );
  assert.equal(
    (
      await send(`${route}/review`, reviewer, {
        version: 5,
        decision: "returned",
        note: "说明待补充",
      })
    ).result.status,
    "returned",
  );
  assert.equal(
    (
      await send(
        route,
        employee,
        { ...source, version: 6, amount: "98.10" },
        "PUT",
      )
    ).status,
    200,
  );
  assert.equal(
    (await send(`${route}/submit`, employee, { version: 7 })).result.status,
    "pending",
  );
  assert.equal(
    (
      await send(`${route}/review`, reviewer, {
        version: 8,
        decision: "approved",
      })
    ).result.status,
    "approved",
  );
  assert.deepEqual(
    (await get(route, employee)).result.history.map((event) => event.decision),
    ["approved", "returned"],
  );
  assert.equal(
    (
      await send(`${route}/review`, reviewer, {
        version: 8,
        decision: "approved",
      })
    ).status,
    409,
  );
  assert.equal((await get("audit", employee)).status, 403);
  const audit = await get("audit", owner);
  assert.equal(
    audit.result.find((x) => x.action === "approved").before_status,
    "pending",
  );
  const duplicate = await send("claims", other, {
    ...source,
    amount: "98.10",
    invoice: "inv 1",
  });
  const info = await get(`claims/${duplicate.result.id}`, other);
  assert.equal(
    info.result.checks.find((x) => x.rule === "票据去重").level,
    "warn",
  );
  assert.equal((await get("session", ["different", employee[1]])).status, 403);
  const duplicateRoute = `claims/${duplicate.result.id}`;
  assert.equal(
    (await send(`${duplicateRoute}/attachments`, other, evidence)).status,
    201,
  );
  assert.equal(
    (await send(`${duplicateRoute}/submit`, other, { version: 2 })).result
      .status,
    "pending",
  );
  assert.equal((await get("overview", reviewer)).result.byCategory[0].count, 2);
  assert.deepEqual((await get("overview", outsider)).result.byStatus, []);
  assert.equal(
    (await get("claims?from=2026-02-01", reviewer)).result.length,
    0,
  );
  assert.equal(
    (await send(`${duplicateRoute}/withdraw`, reviewer, { version: 3 })).status,
    403,
  );
  assert.equal(
    (await send(`${duplicateRoute}/withdraw`, other, { version: 3 })).result
      .status,
    "draft",
  );
  const ledger = await get("claims/export?status=approved", reviewer);
  assert.equal(ledger.status, 200);
  assert.match(ledger.headers.get("content-type"), /text\/csv/);
  const ledgerText = new TextDecoder().decode(ledger.result);
  assert.match(ledgerText, /98\.10.*已通过/);
  assert.ok(ledgerText.includes("\"'=1+1\""));
  const outsideLedger = await get("claims/export", outsider);
  assert.equal(new TextDecoder().decode(outsideLedger.result).trim().split("\r\n").length,1);
});

test("money is exact and business rules use business-local dates", () => {
  assert.equal(cents("119.07"), 11907);
  assert.throws(() => cents("12.009"));
  const policy = { receipt_required: 1, limit_cents: 1000 };
  const output = checks(
    { amount_cents: 1001, expense_date: "2026-12-10", invoice_key: "1" },
    policy,
    { count: 0, invoice_duplicate: true, file_duplicate: false },
    new Date("2026-12-09T16:01:00Z"),
  );
  assert.deepEqual(
    output.map((x) => x.level),
    ["block", "pass", "warn", "warn"],
  );
});

test("owner setup, invitation activation, password sign-in, logout and reset", async () => {
  const { call } = setup();
  const post = (path, body, options = {}) =>
    call("/api/" + path, { method: "POST", body, ...options });
  const password = "a long initial workspace passphrase";
  assert.equal(
    (await post("auth/owner", { username: "adminlocal", password })).status,
    401,
  );
  assert.equal(
    (
      await post(
        "auth/owner",
        { username: "adminlocal", password },
        { as: owner },
      )
    ).status,
    201,
  );
  const admin = await post("auth/login", { username: "adminlocal", password });
  assert.equal(admin.status, 200, JSON.stringify(admin.result));
  const adminCookie = admin.headers.get("Set-Cookie");
  assert.match(adminCookie, /^__Host-expense-session=/);
  assert.match(adminCookie, /; Secure; HttpOnly; SameSite=Lax/);
  const adminSession = adminCookie.split(";")[0];
  assert.equal(
    (await call("/api/session", { cookie: adminSession })).result.role,
    "admin",
  );
  const member = {
    username: "stafflocal",
    name: "员工",
    department: "财务",
    role: "employee",
    active: true,
  };
  const enrollment = await post("members", member, { cookie: adminSession });
  assert.match(enrollment.result.code, /^[a-f0-9-]+$/);
  assert.equal(
    (await post("auth/login", { username: member.username, password })).status,
    401,
  );
  const activation = await post("auth/activate", {
    username: member.username,
    password,
    code: enrollment.result.code,
  });
  assert.equal(activation.status, 200, JSON.stringify(activation.result));
  assert.equal(
    (
      await post("auth/activate", {
        username: member.username,
        password,
        code: enrollment.result.code,
      })
    ).status,
    401,
  );
  const signedIn = await post("auth/login", {
    username: member.username,
    password,
  });
  const session = signedIn.headers.get("Set-Cookie").split(";")[0];
  assert.equal(
    (await call("/api/session", { cookie: session })).result.role,
    "employee",
  );
  assert.equal(
    (await post("auth/logout", null, { cookie: session })).status,
    200,
  );
  assert.equal((await call("/api/claims", { cookie: session })).status, 401);
  const reissue = await post(
    "members",
    { ...member, edit: true, reset: true },
    { cookie: adminSession },
  );
  assert.ok(reissue.result.code);
  assert.equal(
    (await post("auth/login", { username: member.username, password })).status,
    401,
  );
});


test("disabled categories block current drafts and advice cannot override rules or survive stale input", async (t) => {
  const { call, env, sqlite } = setup();
  t.after(() => sqlite.close());
  const send = (route, as, body, method = "POST") =>
    call(`/api/${route}`, { method, as, body });
  const read = (route, as) => call(`/api/${route}`, { as });
  for (const [actor, role] of [[employee, "employee"], [reviewer, "reviewer"]]) {
    assert.equal((await send("members", owner, {
      email: actor[1], name: actor[0], role, department: "测试", active: true,
    })).status, 200);
  }
  const policy = {
    group_name: "测试", name: "交通", limit: "300", receipt_required: false, active: true,
  };
  const category = await send("categories", owner, policy);
  const categoryId = category.result.id;
  const source = {
    title: "合成场景", project: "TEST", merchant: "演示", category_id: categoryId,
    expense_date: "2026-01-01", amount: "328.00", invoice: "TEST-1",
  };
  const draft = await send("claims", employee, source);
  assert.equal(draft.status, 201);
  const path = `claims/${draft.result.id}`;
  assert.equal((await read(path, employee)).result.model_advice, "unavailable");
  assert.equal((await send(`${path}/advice`, employee, { version: 1 })).status, 503);

  await send(`categories/${categoryId}`, owner, { ...policy, active: false, version: 1 });
  assert.equal((await read(path, employee)).result.checks[0].code, "category");
  assert.equal((await send(`${path}/submit`, employee, { version: 1 })).status, 422);
  assert.equal((await send(`${path}/advice`, reviewer, { version: 1 })).status, 404);

  env.advise = async () => ({ status: 503, error: "规则预检仍可使用。" });
  const providerFailure = await send(`${path}/advice`, employee, { version: 1 });
  assert.equal(providerFailure.status, 503);
  assert.match(providerFailure.result.error, /规则预检仍可使用/);
  env.advise = async (items) => ({ focus: items[0].code });
  assert.equal((await read(path, employee)).result.model_advice, "available");
  const blockedAdvice = await send(`${path}/advice`, employee, { version: 1 });
  assert.equal(blockedAdvice.status, 200);
  assert.equal(blockedAdvice.result.focus, "category");
  assert.equal((await read(path, employee)).result.status, "draft");

  env.advise = async () => {
    assert.equal((await send(`categories/${categoryId}`, owner, { ...policy, version: 2 })).status, 200);
    return { focus: "category" };
  };
  const stale = await send(`${path}/advice`, employee, { version: 1 });
  assert.equal(stale.status, 409);
  assert.match(stale.result.error, /预检依据已更新/);

  const submitted = await send(`${path}/submit`, employee, { version: 1 });
  assert.equal(submitted.status, 200);
  assert.equal((await send(`categories/${categoryId}`, owner, { ...policy, active: false, version: 3 })).status, 200);
  env.advise = async () => ({ focus: "limit" });
  const pending = await read(path, reviewer);
  assert.equal(pending.result.status, "pending");
  assert.equal(pending.result.checks.some((item) => item.code === "category"), false);
  assert.equal((await send(`${path}/advice`, reviewer, { version: 2 })).status, 200);
  const noReason = await send(`${path}/review`, reviewer, { version: 2, decision: "approved" });
  assert.equal(noReason.status, 422);
  const confirmed = await send(`${path}/review`, reviewer, {
    version: 2, decision: "approved", note: "人工核对合成票据和费用用途",
  });
  assert.equal(confirmed.result.status, "approved");
  assert.equal((await send(`${path}/advice`, reviewer, { version: 3 })).status, 403);
});

test("scopes the near-match search and keeps priority queue and approved evidence consistent", async (t) => {
  const { call, sqlite } = setup();
  t.after(() => sqlite.close());
  const post = (path, as, body) => call(`/api/${path}`, { method: "POST", as, body });
  const get = (path, as) => call(`/api/${path}`, { as });
  for (const [actor, role, department] of [
    [employee, "employee", "费用测试"], [reviewer, "reviewer", "费用测试"],
    [other, "employee", "另一部门"],
  ]) {
    assert.equal((await post("members", owner, {
      email: actor[1], name: actor[0], role, department, active: true,
    })).status, 200);
  }
  const { result: category } = await post("categories", owner, {
    group_name: "测试", name: "交通", receipt_required: false, limit: "300.00", active: true,
  });
  const sample = {
    title: "标准票据", project: "合成演练", merchant: "澄岳交通服务",
    category_id: category.id, expense_date: "2026-01-01",
    amount: "120.00", invoice: "INV2026045812",
  };
  const stage = async (edited, member = employee) => {
    const created = await post("claims", member, { ...sample, ...edited });
    assert.equal(created.status, 201);
    const path = `claims/${created.result.id}`;
    const submitted = await post(`${path}/submit`, member, { version: 1 });
    assert.equal(submitted.status, 200);
    return path;
  };
  const original = await stage({});
  const crossDept = await stage({ invoice: "INV2026045821" }, other);
  const farDate = await stage({ invoice: "INV2026045819", expense_date: "2026-01-05" });
  const otherAmount = await stage({ invoice: "INV2026045817", amount: "125.00" });
  const nearby = await stage({ title: "票据号相近", invoice: "INV2026045218" });
  const near2 = await stage({ title: "存在一次换位", invoice: "INV2026045182" });
  assert.equal((await get(crossDept, other)).result.review_rank, 0);
  assert.equal((await get(farDate, employee)).result.review_rank, 0);
  assert.equal((await get(otherAmount, employee)).result.review_rank, 0);
  const exact = await stage({ title: "原票据号重复" });
  assert.equal((await get(exact, employee)).result.review_rank, 3);
  assert.equal((await get(nearby, employee)).result.review_rank, 0);
  const risk = await get(near2, reviewer);
  assert.equal(risk.result.review_rank, 2);
  const duplicate = risk.result.checks.find((check) => check.code === "duplicate");
  assert.equal(duplicate.match, "similar");
  assert.doesNotMatch(duplicate.note, /INV2026|费用测试/);

  const ranked = await get("claims?status=pending&sort=review_priority", reviewer);
  assert.deepEqual(ranked.result.map(({ review_rank }) => review_rank), [3, 2, 0, 0, 0, 0]);
  assert.equal((await post(`${near2}/review`, reviewer, { version: 2, decision: "approved" })).status, 422);
  assert.equal((await post(`${near2}/review`, reviewer, {
    version: 2, decision: "approved", note: "已查看合成原票",
  })).status, 200);
  const signed = await get(near2, employee);
  assert.equal(signed.result.history[0].policy_version, 1);
  assert.equal(signed.result.history[0].checks.find((check) => check.code === "duplicate").match, "similar");
  assert.equal((await get(original, employee)).result.review_rank, 0);
});
