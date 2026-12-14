import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { load } from "../src/pipeline.ts";
import { buildReceipt, END, modelName, parseReceipt, renderSection, START, upsertSection, type ReceiptMode } from "../src/receipt.ts";
import { SOURCES } from "../src/sources/index.ts";

process.env.CLAUDE_CONFIG_DIR = fileURLToPath(new URL("fixtures/claude", import.meta.url));

/** The fixture branch acme:feat-x: one Opus 4.6 message split over three log rows, then Opus 5.5 in fast mode, a mystery model and Haiku 4.5. */
const featX = () => load(Object.values(SOURCES), null, "acme").events.filter((e) => e.branch === "feat-x");
const receipt = (mode: ReceiptMode = "cost") => buildReceipt(featX(), mode, "9.9.9");

// Priced by hand from the fixtures and API list prices.
const OPUS = (100 * 5 + 1000 * 25 + 10_000 * 0.5) / 1e6;
const FAST_OPUS = 8 * 1.25;
const HAIKU = (2000 * 5) / 1e6;

test("a branch's receipt totals its deduped usage", () => {
  const r = receipt();
  assert.equal(r.mode, "cost");
  if (r.mode !== "cost") return;
  assert.equal(r.costUsd, Math.round((OPUS + FAST_OPUS + HAIKU) * 1e4) / 1e4);
  assert.equal(r.messages, 4);
  assert.equal(r.sessions, 1);
  assert.deepEqual(r.tokens, { input: 100, output: 3050, cacheWrite5m: 1_000_000, cacheWrite1h: 0, cacheRead: 10_000 });
  assert.equal(r.firstTs, "2026-11-02T10:00:00.000Z");
  assert.equal(r.lastTs, "2026-11-02T10:10:00.000Z");
  assert.equal(r.activeMinutes, 10);
  assert.equal(r.agenttab, "9.9.9");
  assert.deepEqual(
    r.models.map((m) => [m.model, m.messages]),
    [
      ["claude-opus-5-5", 1],
      ["claude-opus-4-6", 1],
      ["claude-haiku-4-5", 1],
      ["claude-mystery-9", 1],
    ],
  );
  assert.equal(r.models[0]!.share, Math.round((FAST_OPUS / (OPUS + FAST_OPUS + HAIKU)) * 1000) / 1000);
});

test("the visible line reads cost, messages, tokens, top model, cache hits and active time", () => {
  const lines = renderSection(receipt()).split("\n");
  assert.equal(lines[0], START);
  assert.equal(lines[1], "**Agent tab:** $10.04 · 4 messages · 1M tokens · Opus 5.5 · 1% cache hits · 10m active");
  assert.match(lines[2]!, /receipt by \[agenttab\]\(https:\/\/github\.com\/vitungq\/agenttab\)/);
  assert.equal(lines.at(-1), END);
  const table = lines.slice(lines.indexOf("| Model | Messages | Tokens | Cost | Share |"), lines.indexOf("| Model | Messages | Tokens | Cost | Share |") + 6);
  assert.deepEqual(table, [
    "| Model | Messages | Tokens | Cost | Share |",
    "| :-- | --: | --: | --: | --: |",
    "| Opus 5.5 | 1 | 1M | $10.00 | >99% |",
    "| Opus 4.6 | 1 | 11.1k | $0.03 | <1% |",
    "| Haiku 4.5 | 1 | 2k | $0.01 | <1% |",
    "| Mystery 9 | 1 | 50 | $0.00 | 0% |",
  ]);
});

test("active time leaves out idle gaps", () => {
  const [first, ...rest] = featX();
  const later = { ...first!, eventId: "late", ts: new Date("2026-11-02T14:00:00Z") };
  assert.equal(buildReceipt([first!, ...rest, later], "cost", "x").activeMinutes, 10);
});

test("tokens mode keeps every dollar amount out of the section and its payload", () => {
  const section = renderSection(receipt("tokens"));
  assert.doesNotMatch(section, /\$/);
  assert.equal(section.split("\n")[1], "**Agent tab:** 4 messages · 1M tokens · Opus 5.5 · 1% cache hits · 10m active");
  const payload = /<!-- agenttab:data (.*) -->/.exec(section)![1]!;
  assert.doesNotMatch(payload, /cost/i);
  assert.equal(parseReceipt(section)?.mode, "tokens");
});

test("the payload round-trips through the parser and carries no paths or session ids", () => {
  for (const mode of ["cost", "tokens"] as const) {
    const r = receipt(mode);
    const body = upsertSection("Adds login.\r\n", renderSection(r));
    assert.deepEqual(parseReceipt(body), r);
    assert.doesNotMatch(body, /nonexistent-agenttab|worktrees|feat-x|"s1"/);
  }
});

test("a payload that would close its HTML comment is escaped and still parses", () => {
  const r = { ...receipt(), agenttab: "1 --> <b>" };
  const section = renderSection(r);
  assert.equal(section.match(/-->/g)!.length, 3);
  assert.deepEqual(parseReceipt(section), r);
});

test("a body with no payload, a foreign version or a broken payload has no receipt", () => {
  assert.equal(parseReceipt("Just a description."), null);
  assert.equal(parseReceipt('<!-- agenttab:data {"v":2,"mode":"cost"} -->'), null);
  assert.equal(parseReceipt('<!-- agenttab:data {"v":1,"mode":"cost","costUsd":"lots"} -->'), null);
  assert.equal(parseReceipt("<!-- agenttab:data {not json} -->"), null);
});

const section = renderSection(receipt());

test("upsert appends the section to a body without one and leaves the body's text as it was", () => {
  assert.equal(upsertSection("", section), section);
  assert.equal(upsertSection("Adds login.", section), `Adds login.\n\n${section}`);
  assert.equal(upsertSection("Adds login.\n", section), `Adds login.\n\n${section}`);
  assert.equal(upsertSection("Adds login.\n\n", section), `Adds login.\n\n${section}`);
});

test("upsert replaces an existing section in place, keeping the text before and after it", () => {
  const old = `${START}\n**Agent tab:** $0.01 · 1 message\n${END}`;
  const body = `Adds login.\n\n${old}\n\nCloses #3.`;
  assert.equal(upsertSection(body, section), `Adds login.\n\n${section}\n\nCloses #3.`);
});

test("upserting twice gives the same body", () => {
  for (const body of ["", "Adds login.", "Adds login.\r\n\r\n- [x] tests\r\n", `Intro\n${START}\nold\n${END}\nOutro`]) {
    const once = upsertSection(body, section);
    assert.equal(upsertSection(once, section), once);
  }
});

test("upsert keeps a CRLF body's line endings and its text byte for byte", () => {
  const body = "Adds login.\r\n\r\n- [x] tests\r\n";
  const once = upsertSection(body, section);
  assert.ok(once.startsWith(body));
  assert.doesNotMatch(once, /(?<!\r)\n/);
  const replaced = upsertSection(`${once}\r\nTrailing note.\r\n`, renderSection(receipt("tokens")));
  assert.ok(replaced.startsWith(body));
  assert.ok(replaced.endsWith(`${END}\r\nTrailing note.\r\n`));
});

test("a stray start marker without an end is left alone", () => {
  const body = `Notes ${START} pasted by hand`;
  assert.equal(upsertSection(body, section), `${body}\n\n${section}`);
  assert.equal(upsertSection(upsertSection(body, section), section), `${body}\n\n${section}`);
});

test("model ids read as family and version", () => {
  assert.equal(modelName("claude-opus-5-5"), "Opus 5.5");
  assert.equal(modelName("claude-haiku-4-5-20251001"), "Haiku 4.5");
  assert.equal(modelName("claude-opus-5"), "Opus 5");
  assert.equal(modelName("us.anthropic.claude-sonnet-4-6[1m]"), "Sonnet 4.6");
  assert.equal(modelName("gpt-x"), "gpt-x");
});
