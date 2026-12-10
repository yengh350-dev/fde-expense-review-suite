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
  return { call, objects, sqlite };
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
    0,
    true,
    false,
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
