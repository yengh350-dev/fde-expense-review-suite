import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { makeWorker } from "../backend/worker.mjs";
import { openStorage } from "../storage.mjs";

test("standalone storage bootstraps once and retains accounts and private files", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "expense-workspace-"));
  let storage;
  t.after(async () => {
    storage?.close();
    await rm(directory, { recursive: true, force: true });
  });

  const code = randomBytes(12).toString("hex");
  storage = openStorage(directory, createHash("sha256").update(code).digest("hex"));
  const worker = makeWorker({});
  const origin = "https://workspace.test";
  const call = (path, options) =>
    worker.fetch(new Request(origin + path, options), {
      ...storage,
      PASSWORD_ONLY: true,
    });

  assert.equal((await call("/api/health")).status, 200);
  const activation = await call("/api/auth/activate", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ username: "admin", code, password: "a private test passphrase" }),
  });
  assert.equal(activation.status, 200);
  const cookie = activation.headers.get("Set-Cookie").split(";")[0];
  const key = `${crypto.randomUUID()}/${crypto.randomUUID()}`;
  const receipt = Uint8Array.of(37, 80, 68, 70, 45);
  await storage.BUCKET.put(key, receipt);
  storage.close();
  storage = null;

  storage = openStorage(directory);
  const session = await call("/api/session", { headers: { Cookie: cookie } });
  assert.equal(session.status, 200);
  assert.equal((await session.json()).role, "admin");
  const claims = await call("/api/claims", { headers: { Cookie: cookie } });
  assert.deepEqual(await claims.json(), []);
  assert.deepEqual(new Uint8Array((await storage.BUCKET.get(key)).body), receipt);
  await storage.BUCKET.delete(key);
  assert.equal(await storage.BUCKET.get(key), null);
});

test("a new digest replaces an expired bootstrap invitation while preserving an activated admin", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "expense-invite-recovery-"));
  let storage;
  t.after(async () => {
    storage?.close();
    await rm(directory, { recursive: true, force: true });
  });
  const digest = (code) => createHash("sha256").update(code).digest("hex");
  const original = randomBytes(12).toString("hex");
  const replacement = randomBytes(12).toString("hex");
  storage = openStorage(directory, digest(original));
  const account = () => storage.DB.prepare(
    "SELECT digest, invite_digest, invite_expires FROM local_accounts WHERE username = 'admin'",
  ).bind().first();
  await storage.DB.prepare("UPDATE local_accounts SET invite_expires = 0 WHERE username = 'admin'").bind().run();
  storage.close();
  storage = openStorage(directory, digest(original));
  assert.equal((await account()).invite_expires, 0);
  storage.close();
  storage = openStorage(directory, digest(replacement));
  const current = await account();
  assert.equal(current.invite_digest, digest(replacement));
  assert.ok(current.invite_expires > Date.now() / 1000);

  const origin = "https://workspace.test";
  const worker = makeWorker({});
  const activate = (code) => worker.fetch(
    new Request(origin + "/api/auth/activate", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({ code, username: "admin", password: "a private test passphrase" }),
    }),
    { ...storage, PASSWORD_ONLY: true },
  );
  assert.equal((await activate(original)).status, 401);
  assert.equal((await activate(replacement)).status, 200);
  const activated = await account();
  storage.close();
  storage = openStorage(directory, digest(original));
  assert.deepEqual(await account(), activated);
  assert.equal(activated.invite_digest, null);
});

test("upgrades an existing queue without creating extra audit entries", async (t) => {
  const { DatabaseSync } = await import("node:sqlite");
  const { readFileSync } = await import("node:fs");
  const directory = await mkdtemp(join(tmpdir(), "expense-queue-upgrade-"));
  let storage;
  t.after(async () => {
    storage?.close();
    await rm(directory, { recursive: true, force: true });
  });
  const legacy = new DatabaseSync(join(directory, "workspace.sqlite"));
  for (const name of ["0000_expense_workspace", "0001_password_accounts"]) {
    legacy.exec(readFileSync(new URL(`../drizzle/${name}.sql`, import.meta.url), "utf8"));
  }
  legacy.exec("PRAGMA user_version = 2");
  legacy.exec("INSERT INTO categories(id,group_name,name,receipt_required) VALUES ('cat','测试','交通',0)");
  legacy.prepare(`INSERT INTO claims(id,owner_id,owner_name,department,project,title,expense_date,
    category_id,amount_cents,merchant,invoice,invoice_key,notes,status,policy_json,checks_json,
    event_action,event_actor,created_at,updated_at)
    VALUES ('old','employee','演示员工','测试','演示','旧单','2026-01-01','cat',100,'商户',
      '票据','票据','','pending',?,?,'submit','employee','2026-01-01','2026-01-01')`).run(
    JSON.stringify({ version: 1 }),
    JSON.stringify([{ rule: "票据去重", level: "warn", note: "重复线索" }]),
  );
  legacy.close();
  storage = openStorage(directory, createHash("sha256").update("synthetic invite").digest("hex"));
  assert.equal((await storage.DB.prepare("SELECT review_rank FROM claims WHERE id = 'old'").bind().first()).review_rank, 3);
  assert.equal((await storage.DB.prepare("SELECT COUNT(*) AS n FROM audit WHERE object_id = 'old'").bind().first()).n, 1);
});
