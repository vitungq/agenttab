import assert from "node:assert/strict";
import { test } from "node:test";
import type { MergedPullRequest } from "../src/prs.ts";
import { renderSection, type Receipt } from "../src/receipt.ts";
import { quantile, renderTeam, TEAM_WAITLIST_URL, teamStats } from "../src/team.ts";
import { sandbox } from "./sandbox.ts";

function receipt(costUsd: number | null): Receipt {
  const core = {
    v: 1 as const,
    agenttab: "0.2.0",
    messages: 10,
    sessions: 1,
    tokens: { input: 10, output: 1000, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 9000 },
    cacheHitRate: 0.9,
    activeMinutes: 30,
    firstTs: "2026-12-01T10:00:00.000Z",
    lastTs: "2026-12-01T10:30:00.000Z",
  };
  const model = { model: "claude-opus-5-5", messages: 10, tokens: 10_010, share: 1 };
  return costUsd === null
    ? { ...core, mode: "tokens", models: [model] }
    : { ...core, mode: "cost", costUsd, models: [{ ...model, costUsd }] };
}

const close = (actual: number | undefined, expected: number) =>
  assert.ok(actual !== undefined && Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);

let next = 100;
function merged(author: string, costUsd: number | null | "none" | "broken"): MergedPullRequest {
  const number = next++;
  const body =
    costUsd === "none"
      ? "Fixes the header."
      : costUsd === "broken"
        ? "Fixes it.\n<!-- agenttab:start -->\n<!-- agenttab:data {broken -->\n<!-- agenttab:end -->"
        : `Fixes #${number}.\r\n\r\n${renderSection(receipt(costUsd))}`;
  return { number, title: `PR ${number}`, author, mergedAt: new Date("2026-12-02T00:00:00Z"), body };
}

const PRS = [
  merged("alice", 1),
  merged("bob", 2),
  merged("bob", 3),
  merged("bob", 4),
  merged("alice", 10),
  merged("carol", null),
  merged("carol", "none"),
  merged("dave", "none"),
  merged("dave", "broken"),
];

test("quantiles interpolate between ranks", () => {
  assert.equal(quantile([1, 2, 3, 4, 10], 0.5), 3);
  close(quantile([1, 2, 3, 4, 10], 0.9), 7.6);
  assert.equal(quantile([1, 2, 3, 4], 0.5), 2.5);
  assert.equal(quantile([5], 0.9), 5);
});

test("team stats read cost per merged PR from receipt payloads in PR bodies", () => {
  const stats = teamStats(PRS);
  assert.equal(stats.merged, 9);
  assert.equal(stats.withReceipt, 6);
  assert.equal(stats.coverage, 6 / 9);
  assert.equal(stats.tokensOnly, 1);
  assert.deepEqual({ ...stats.cost, p90Usd: 0 }, { prs: 5, medianUsd: 3, p90Usd: 0, totalUsd: 20 });
  close(stats.cost?.p90Usd, 7.6);
  assert.deepEqual(stats.byAuthor, [
    { author: "alice", prs: 2, totalUsd: 11, medianUsd: 5.5 },
    { author: "bob", prs: 3, totalUsd: 9, medianUsd: 3 },
  ]);
  assert.deepEqual(
    stats.top.map((p) => [p.author, p.costUsd]),
    [
      ["alice", 10],
      ["bob", 4],
      ["bob", 3],
      ["bob", 2],
      ["alice", 1],
    ],
  );
});

test("with nothing merged there is no cost and no division by zero", () => {
  const stats = teamStats([]);
  assert.equal(stats.coverage, 0);
  assert.equal(stats.cost, null);
  assert.ok(renderTeam(stats, { scope: "acme-web · last 30 days" }).trimEnd().endsWith(TEAM_WAITLIST_URL));
});

test("agenttab team prints cost per merged PR from gh, inside the window, ending with the waitlist", (t) => {
  const box = sandbox(t);
  const recent = new Date(Date.now() - 2 * 86_400_000).toISOString();
  const old = new Date(Date.now() - 90 * 86_400_000).toISOString();
  box.setMerged([
    { number: 7, title: "Add login", body: renderSection(receipt(4.5)), mergedAt: recent, author: { login: "alice" } },
    { number: 8, title: "Fix typo", body: "No receipt here.", mergedAt: recent, author: { login: "bob" } },
    { number: 3, title: "Old work", body: renderSection(receipt(99)), mergedAt: old, author: { login: "alice" } },
  ]);
  const { status, stdout } = box.run("team", "--repo", "acme/acme-web");
  assert.equal(status, 0);
  assert.match(box.ghCalls()[0]!, /^pr list --state merged --json number,title,body,mergedAt,author --limit 200 --repo acme\/acme-web$/);
  assert.match(stdout, /^Agent cost per merged PR · acme\/acme-web · last 30 days$/m);
  assert.match(stdout, /^2 merged PRs, 1 with an agent receipt \(50%\)$/m);
  assert.match(stdout, /median \$4\.50 · p90 \$4\.50 · total \$4\.50/);
  assert.match(stdout, /^#7 {2}\$4\.50 {2}alice {2}Add login$/m);
  assert.doesNotMatch(stdout, /Old work|\$99/);
  assert.equal(stdout.trimEnd().split("\n").at(-1), `Cost per merged PR for your whole team, every week: join the waitlist at ${TEAM_WAITLIST_URL}`);
});
