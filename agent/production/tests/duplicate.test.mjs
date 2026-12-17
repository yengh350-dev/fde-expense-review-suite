import assert from "node:assert/strict";
import { test } from "node:test";
import { similarInvoice } from "../backend/duplicate.mjs";
import { checks, reviewPriority } from "../backend/rules.mjs";

test("conservative near matches distinguish transpositions from adjacent serial numbers", () => {
  const original = { merchant: "澄岳－交通服务", invoice_key: "INV2026045812" };
  const samples = [
    ["澄岳 交通服务", "INV2026045821", true, "transposition"],
    ["澄岳交通服务", "INV202604581", true, "one missing character"],
    ["澄岳交通服务", "INV20260458199", false, "two changes"],
    ["澄岳交通服务", "INV2026045813", false, "adjacent serial"],
    ["澄岳交通服务", "INV2026045811", false, "adjacent serial in reverse"],
    ["澄岳交通服务", "INV2026045812", false, "exact match is handled separately"],
    ["不同交通服务", "INV2026045821", false, "different supplier"],
    ["澄岳交通服务", "42", false, "insufficient identifier"],
  ];
  for (const [merchant, invoice_key, expected, label] of samples)
    assert.equal(similarInvoice(original, [{ merchant, invoice_key }]), expected, label);
});

test("priority compares evidence strength and blocks before warnings", () => {
  const claim = { amount_cents: 10000, invoice_key: "SYNTHETIC4812", expense_date: "2026-01-01" };
  const policy = { receipt_required: 1, limit_cents: 20000 };
  const facts = { count: 1 };
  assert.equal(reviewPriority(checks(claim, policy, facts)), 0);
  assert.equal(reviewPriority(checks({ ...claim, invoice_key: "" }, { ...policy, receipt_required: 0 }, { count: 0 })), 1);
  assert.equal(reviewPriority(checks(claim, policy, { ...facts, similar_duplicate: true })), 2);
  assert.equal(reviewPriority(checks(claim, policy, { ...facts, invoice_duplicate: true })), 3);
  assert.equal(reviewPriority(checks(claim, { ...policy, limit_cents: 9000 }, { ...facts, similar_duplicate: true })), 3);
  assert.equal(reviewPriority(checks(claim, policy, { count: 0, invoice_duplicate: true })), 4);
});
