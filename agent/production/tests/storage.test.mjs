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
