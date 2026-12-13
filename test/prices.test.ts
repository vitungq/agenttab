import assert from "node:assert/strict";
import { test } from "node:test";
import { costUsd, rateFor } from "../src/prices.ts";
import type { Tokens } from "../src/types.ts";

const none: Tokens = { input: 0, output: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0 };
const opus46 = rateFor("claude-opus-4-6")!;

test("5m cache writes cost 1.25x input and 1h cache writes cost 2x input", () => {
  assert.equal(costUsd(opus46, { ...none, cacheWrite5m: 1_000_000 }, "standard"), 6.25);
  assert.equal(costUsd(opus46, { ...none, cacheWrite1h: 1_000_000 }, "standard"), 10);
});

test("fast mode doubles every rate", () => {
  const tokens: Tokens = { input: 1_000_000, output: 1_000_000, cacheWrite5m: 1_000_000, cacheWrite1h: 1_000_000, cacheRead: 1_000_000 };
  assert.equal(costUsd(opus46, tokens, "standard"), 5 + 25 + 6.25 + 10 + 0.5);
  assert.equal(costUsd(opus46, tokens, "fast"), 2 * (5 + 25 + 6.25 + 10 + 0.5));
});

test("model ids match the longest listed prefix, ignoring date and context suffixes", () => {
  assert.equal(rateFor("claude-opus-5-5")?.input, 4);
  assert.equal(rateFor("claude-opus-5")?.input, 5);
  assert.equal(rateFor("claude-sonnet-4-6-20260115")?.input, 3);
  assert.equal(rateFor("claude-opus-4-6[1m]")?.input, 5);
  assert.equal(rateFor("claude-fable-5-2")?.cacheRead, 0.2);
});

test("unknown models get no price rather than a guess", () => {
  assert.equal(rateFor("claude-sonnet-5-7"), undefined);
  assert.equal(rateFor("claude-mystery-9"), undefined);
  assert.equal(rateFor("gpt-5"), undefined);
});
