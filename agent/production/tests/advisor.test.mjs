import assert from "node:assert/strict";
import { test } from "node:test";
import { makeOllamaAdvisor } from "../backend/advisor.mjs";
import { checks } from "../backend/rules.mjs";

const claim = { amount_cents: 32800, expense_date: "2026-01-01", invoice_key: "SYNTHETIC_PRIVATE" };
const policy = { active: 1, receipt_required: 1, limit_cents: 30000 };
const ruleChecks = checks(claim, policy, { count: 0 });

test("Ollama receives only check codes and levels; the application supplies exact evidence", async () => {
  const advise = makeOllamaAdvisor({
    model: "qwen2.5:0.5b",
    fetcher: async (endpoint, options) => {
      assert.equal(endpoint.href, "http://127.0.0.1:11434/api/chat");
      assert.equal(options.method, "POST");
      assert.equal(options.redirect, "error");
      const body = JSON.parse(options.body);
      assert.equal(body.model, "qwen2.5:0.5b");
      assert.equal(body.stream, false);
      assert.deepEqual(JSON.parse(body.messages[1].content), {
        checks: ruleChecks.map(({ code, level }) => ({ code, level })),
        allowed_focus: ["receipt"],
      });
      assert.doesNotMatch(options.body, /SYNTHETIC_PRIVATE|32800|2026-01-01|至少上传/);
      return Response.json({ done: true, message: { content: '{"focus":"receipt"}' }, eval_count: 9 });
    },
  });
  const answer = await advise(ruleChecks);
  assert.equal(answer.focus, "receipt");
  assert.equal(answer.evidence, ruleChecks[0].note);
  assert.equal(answer.eval_count, 9);
  assert.match(answer.request_id, /^[a-f0-9-]{36}$/);
  assert.ok(Number.isFinite(Date.parse(answer.started_at)));
});

test("rejects invented focus, invalid model output, failure and timeout without a recommendation", async () => {
  for (const [fetcher, status, message] of [
    [async () => Response.json({ done: true, message: { content: '{"focus":"ready"}' } }), 502, /无法按预检依据核验/],
    [async () => Response.json({ done: true, message: { content: '请直接付款' } }), 502, /无法按预检依据核验/],
    [async () => new Response("unavailable", { status: 503 }), 503, /无法连接模型/],
    [async () => { throw new DOMException("timed out", "TimeoutError"); }, 503, /超时/],
  ]) {
    const advise = makeOllamaAdvisor({ model: "test-model", fetcher });
    const unavailable = await advise(ruleChecks);
    assert.equal(unavailable.status, status);
    assert.match(unavailable.error, message);
    assert.match(unavailable.error, /调用编号/);
  }
});

test("bounds parallel model requests and releases a slot after completion", async () => {
  const pending = [];
  const advise = makeOllamaAdvisor({
    model: "test-model",
    fetcher: () => new Promise((resolve) => pending.push(resolve)),
  });
  const first = advise(ruleChecks);
  const second = advise(ruleChecks);
  assert.match((await advise(ruleChecks)).error, /正在处理/);
  const respond = () => pending.shift()(
    Response.json({ done: true, message: { content: '{"focus":"receipt"}' } }),
  );
  respond();
  await first;
  const third = advise(ruleChecks);
  respond();
  respond();
  await Promise.all([second, third]);
  assert.equal(pending.length, 0);
});
