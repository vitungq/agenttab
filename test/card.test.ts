import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { buildCardData, shareText, shareUrl, type CardData } from "../src/card.ts";
import { load } from "../src/pipeline.ts";
import { SOURCES } from "../src/sources/index.ts";
import type { UsageEvent } from "../src/types.ts";

// Fixture timestamps are UTC; pin the zone so each lands on the same local day everywhere.
process.env.TZ = "UTC";
process.env.CLAUDE_CONFIG_DIR = fileURLToPath(new URL("fixtures/claude", import.meta.url));

const fixtures = () => load(Object.values(SOURCES), null, undefined).events;
const day = (iso: string) => new Date(`${iso}T00:00:00`);
const close = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);

// Priced by hand from the fixtures and API list prices.
// Opus 4.6, then 1M cache-write tokens on Opus 5.5 in fast mode ($8 input, so $10 per 1M 5-minute writes), then Haiku 4.5.
const ACME_NOV_2 = (100 * 5 + 1000 * 25 + 10_000 * 0.5) / 1e6 + 8 * 1.25 + (2000 * 5) / 1e6;
const WIDGET_NOV_3 = (1000 * 4 + 1000 * 20) / 1e6;

test("card totals cover the period, with a bar for every day including days without usage", () => {
  const card = buildCardData(fixtures(), day("2026-11-01"), 7);
  assert.deepEqual(card.period, { first: "2026-11-01", last: "2026-11-07", days: 7 });
  assert.deepEqual(
    card.daily.map((d) => d.day),
    ["2026-11-01", "2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06", "2026-11-07"],
  );
  assert.deepEqual(
    card.daily.map((d) => d.costUsd > 0),
    [false, true, true, false, false, false, false],
  );
  close(card.daily[1]!.costUsd, ACME_NOV_2);
  close(card.daily[2]!.costUsd, WIDGET_NOV_3);
  close(card.costUsd, ACME_NOV_2 + WIDGET_NOV_3);
  assert.equal(card.messages, 5);
  assert.equal(card.outputTokens, 1000 + 50 + 2000 + 1000);
  close(card.cacheHitRate, 10_000 / (1100 + 10_000 + 1_000_000));
  assert.equal(card.topModel, "claude-opus-5-5");
  assert.equal(card.repoCount, 2);
  assert.deepEqual(
    card.topRepos.map((r) => r.name),
    ["acme", "widget"],
  );
});

test("change compares cost with the previous period of the same length", () => {
  const card = buildCardData(fixtures(), day("2026-11-03"), 1);
  close(card.costUsd, WIDGET_NOV_3);
  close(card.change!, WIDGET_NOV_3 / ACME_NOV_2 - 1);
});

test("change is null when the previous period has no usage, and later usage is left out", () => {
  const card = buildCardData(fixtures(), day("2026-11-02"), 1);
  assert.equal(card.change, null);
  close(card.costUsd, ACME_NOV_2);
  assert.deepEqual(
    card.topRepos.map((r) => r.name),
    ["acme"],
  );
});

function spend(repo: string | null, costUsd: number): UsageEvent {
  const tokens = { input: 0, output: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0 };
  return {
    source: "claude-code",
    eventId: `${repo}:${costUsd}`,
    ts: day("2026-12-10"),
    sessionId: "s",
    model: "claude-opus-5-5",
    cwd: "/x",
    repo,
    branch: null,
    tokens,
    attempts: [{ model: "claude-opus-5-5", tokens, speed: "standard" }],
    usOnly: false,
    webSearches: 0,
    costUsd,
    unpriced: [],
  };
}

test("top repos are the three most expensive, and work outside a repo is not a repo", () => {
  const events = [spend("a", 1), spend("b", 4), spend("c", 2), spend("d", 3), spend(null, 9)];
  const card = buildCardData(events, day("2026-12-07"), 7);
  assert.equal(card.repoCount, 4);
  assert.deepEqual(card.topRepos, [
    { name: "b", costUsd: 4 },
    { name: "d", costUsd: 3 },
    { name: "c", costUsd: 2 },
  ]);
});

const week: CardData = {
  period: { first: "2026-12-07", last: "2026-12-13", days: 7 },
  costUsd: 34.9449,
  change: 0.23,
  messages: 457,
  outputTokens: 201_000,
  cacheHitRate: 0.981,
  topModel: "claude-opus-5-5",
  daily: [],
  repoCount: 3,
  topRepos: [],
};

test("share text names the cost, messages and cache hit rate", () => {
  assert.equal(
    shareText(week),
    "My Claude Code tab this week: $34.94 across 457 messages, 98% cache hits. What's yours? npx agenttab",
  );
  assert.equal(
    shareText({ ...week, period: { ...week.period, days: 30 }, costUsd: 1234.5, messages: 12_345 }),
    "My Claude Code tab for the last 30 days: $1,235 across 12,345 messages, 98% cache hits. What's yours? npx agenttab",
  );
});

test("share text fits in a post even for a huge tab", () => {
  const huge = { ...week, period: { ...week.period, days: 3650 }, costUsd: 9_876_543_210.99, messages: 9_876_543_210 };
  assert.ok(shareText(huge).length <= 280, `${shareText(huge).length} chars`);
});

test("the share URL opens an X post with the text URL-encoded", () => {
  const text = shareText(week);
  const url = shareUrl(text);
  assert.ok(url.startsWith("https://x.com/intent/post?text="));
  const query = url.slice(url.indexOf("?text=") + "?text=".length);
  assert.match(query, /^[A-Za-z0-9%\-_.!~*'()]+$/);
  assert.match(query, /^My%20Claude%20Code%20tab%20this%20week%3A%20%2434\.94%20/);
  assert.equal(new URL(url).searchParams.get("text"), text);
});
