import assert from "node:assert/strict";
import { test } from "node:test";
import { price } from "../src/pipeline.ts";
import { attemptCost, PRICES, priceFor } from "../src/prices.ts";
import type { Attempt, RawEvent, Speed, Tokens } from "../src/types.ts";

const none: Tokens = { input: 0, output: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0 };
const million: Tokens = { input: 1e6, output: 1e6, cacheWrite5m: 1e6, cacheWrite1h: 1e6, cacheRead: 1e6 };
const DEC = new Date("2026-12-13T12:00:00Z");
const cost = (model: string, tokens: Partial<Tokens>, speed: Speed = "standard", at = DEC, usOnly = false) =>
  attemptCost({ model, tokens: { ...none, ...tokens }, speed }, at, usOnly);
const close = (actual: number | undefined, expected: number) => assert.ok(Math.abs(actual! - expected) < 1e-9, `${actual} != ${expected}`);

test("every row follows the pricing page's multipliers: writes 1.25x and 2x input, reads 0.1x except where the page says", () => {
  const reads: Record<string, number> = {
    "claude-fable-5-2": 0.025,
    "claude-mythos-5-2": 0.025,
    "claude-fable-5-1": 0.025,
    "claude-mythos-5-1": 0.025,
    "claude-opus-5-5": 0.05,
    "claude-sonnet-5-5": 0.05,
  };
  for (const { id, rates, longContext } of PRICES) {
    for (const r of [rates, ...(longContext ? [longContext.rates] : [])]) {
      close(r.cacheWrite5m, r.input * 1.25);
      close(r.cacheWrite1h, r.input * 2);
      close(r.cacheRead, r.input * (reads[id] ?? 0.1));
    }
  }
});

test("a million of each token kind costs the listed prices", () => {
  close(cost("claude-opus-5-5", million), 4 + 20 + 5 + 8 + 0.2);
  close(cost("claude-fable-5-1", { cacheRead: 1e6 }), 0.25);
  close(cost("claude-mythos-5-2", { input: 1e6, output: 1e6 }), 8 + 40);
});

test("a Haiku 5.5 prompt over 100,000 tokens, cache included, pays the higher prices for the whole request", () => {
  close(cost("claude-haiku-5-5", { input: 1000, cacheRead: 99_000, output: 1e6 }), (1000 * 0.1 + 99_000 * 0.01) / 1e6 + 0.5);
  close(cost("claude-haiku-5-5", { input: 1000, cacheRead: 99_000, cacheWrite1h: 1, output: 1e6 }), (1000 * 0.5 + 99_000 * 0.05 + 1) / 1e6 + 2.5);
});

test("fast mode uses the fast prices, with cache multipliers on top, only where and while the page lists them", () => {
  close(cost("claude-opus-5-5", million, "fast"), 2 * (4 + 20 + 5 + 8 + 0.2));
  close(cost("claude-fable-5-2", { input: 1e6, output: 1e6 }, "fast"), 16 + 80);
  close(cost("claude-opus-4-8", { output: 1e6 }, "fast", new Date("2026-11-30T23:00:00Z")), 50);
  assert.equal(cost("claude-opus-4-8", { output: 1e6 }, "fast", new Date("2026-12-01T00:00:00Z")), undefined);
  assert.equal(cost("claude-sonnet-4-6", { output: 1e6 }, "fast"), undefined);
});

test("US-only inference costs 1.1x on Claude 4.6 and later, and nothing more before", () => {
  close(cost("claude-opus-4-6", { output: 1e6 }, "standard", DEC, true), 25 * 1.1);
  close(cost("claude-opus-5-5", { output: 1e6 }, "fast", DEC, true), 40 * 1.1);
  close(cost("claude-haiku-4-5", { output: 1e6 }, "standard", DEC, true), 5);
});

test("web searches cost $10 per 1,000 on top of tokens, and an unpriced attempt is listed rather than guessed", () => {
  const attempts: Attempt[] = [
    { model: "claude-opus-5-5", tokens: { ...none, output: 1e6 }, speed: "standard" },
    { model: "claude-mystery-9", tokens: { ...none, output: 1e6 }, speed: "standard" },
    { model: "claude-sonnet-4-6", tokens: { ...none, output: 1e6 }, speed: "fast" },
  ];
  const event: RawEvent & { repo: null } = {
    source: "claude-code",
    eventId: "e",
    ts: DEC,
    sessionId: "s",
    model: "claude-opus-5-5",
    cwd: "",
    repo: null,
    branch: null,
    tokens: none,
    attempts,
    usOnly: false,
    webSearches: 3,
  };
  const priced = price(event);
  close(priced.costUsd, 20 + 0.03);
  assert.deepEqual(priced.unpriced, ["claude-mystery-9", "claude-sonnet-4-6 fast"]);
});

test("model ids match the longest listed id, ignoring dates, context tags and provider prefixes", () => {
  assert.equal(priceFor("claude-opus-5-5")?.id, "claude-opus-5-5");
  assert.equal(priceFor("claude-opus-5")?.id, "claude-opus-5");
  assert.equal(priceFor("claude-sonnet-4-6-20260115")?.id, "claude-sonnet-4-6");
  assert.equal(priceFor("claude-opus-4-6[1m]")?.id, "claude-opus-4-6");
  assert.equal(priceFor("us.anthropic.claude-sonnet-4-5-20250929-v1:0")?.id, "claude-sonnet-4-5");
  assert.equal(priceFor("claude-haiku-4-5@20251001")?.id, "claude-haiku-4-5");
  assert.equal(priceFor("claude-opus-4-1-20250805")?.id, "claude-opus-4-1");
  assert.equal(priceFor("claude-opus-4-20250514")?.id, "claude-opus-4");
  assert.equal(priceFor("claude-mythos-5-1")?.id, "claude-mythos-5-1");
});

test("unlisted models get no price rather than a guess", () => {
  for (const model of ["claude-sonnet-5-7", "claude-mystery-9", "claude-3-5-haiku-20241022", "claude-mythos-preview", "gpt-5"]) {
    assert.equal(priceFor(model), undefined, model);
  }
});
