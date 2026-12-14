import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { matchingLines, parseTranscript } from "../src/sources/claude-code.ts";

/** One assistant row as Claude Code logs it, with `usage` as given. */
const row = (usage: object, model = "claude-opus-5-5", extra: object = {}) =>
  JSON.stringify({
    type: "assistant",
    timestamp: "2026-12-10T10:00:00Z",
    sessionId: "s",
    cwd: "/x",
    gitBranch: "feat-x",
    requestId: "req_1",
    message: { id: "msg_1", model, usage },
    ...extra,
  });

const only = (text: string) => {
  const { events, malformedLines } = parseTranscript(text);
  assert.equal(events.length, 1);
  return { ...events[0]!, malformedLines };
};

test("an iteration that repeats the top-level usage is counted once, as real logs write it", () => {
  const usage = { input_tokens: 3, output_tokens: 529, cache_read_input_tokens: 15522, cache_creation_input_tokens: 5473 };
  const breakdown = { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 5473 };
  const e = only(row({ ...usage, cache_creation: breakdown, speed: "standard", iterations: [{ ...usage, cache_creation: breakdown, type: "message" }] }));
  assert.deepEqual(e.tokens, { input: 3, output: 529, cacheRead: 15522, cacheWrite5m: 0, cacheWrite1h: 5473 });
  assert.equal(e.attempts.length, 1);
});

test("a compaction iteration, which the top-level usage leaves out, is counted", () => {
  const e = only(
    row({
      input_tokens: 23000,
      output_tokens: 1000,
      iterations: [
        { type: "compaction", input_tokens: 180000, output_tokens: 3500 },
        { type: "message", input_tokens: 23000, output_tokens: 1000 },
      ],
    }),
  );
  assert.equal(e.tokens.input, 203000);
  assert.equal(e.tokens.output, 4500);
  assert.deepEqual(
    e.attempts.map((a) => a.model),
    ["claude-opus-5-5", "claude-opus-5-5"],
  );
});

test("after a refusal fallback, each attempt is priced as the model that ran it, and a decline with no output is left out", () => {
  const before = only(
    row(
      {
        input_tokens: 412,
        output_tokens: 264,
        iterations: [
          { type: "message", model: "claude-fable-5", input_tokens: 535, output_tokens: 0 },
          { type: "fallback_message", model: "claude-opus-4-8", input_tokens: 412, output_tokens: 264 },
        ],
      },
      "claude-opus-4-8",
    ),
  );
  assert.equal(before.model, "claude-opus-4-8");
  assert.deepEqual(
    before.attempts.map((a) => [a.model, a.tokens.input, a.tokens.output]),
    [["claude-opus-4-8", 412, 264]],
  );

  const midStream = only(
    row(
      {
        input_tokens: 412,
        output_tokens: 264,
        iterations: [
          { type: "message", model: "claude-fable-5", input_tokens: 535, output_tokens: 80 },
          { type: "fallback_message", model: "claude-opus-4-8", input_tokens: 412, output_tokens: 264 },
        ],
      },
      "claude-opus-4-8",
    ),
  );
  assert.deepEqual(
    midStream.attempts.map((a) => [a.model, a.tokens.output]),
    [
      ["claude-fable-5", 80],
      ["claude-opus-4-8", 264],
    ],
  );
});

test("fast mode, US-only inference and web searches are read from usage", () => {
  const e = only(row({ output_tokens: 10, speed: "fast", inference_geo: "us", server_tool_use: { web_search_requests: 2, web_fetch_requests: 5 } }));
  assert.equal(e.attempts[0]!.speed, "fast");
  assert.equal(e.usOnly, true);
  assert.equal(e.webSearches, 2);
});

test("unknown fields, unknown row types, missing usage fields and junk iterations don't break a row", () => {
  const text = [
    JSON.stringify({ type: "brand-new-row-type", usage: { input_tokens: 5 } }),
    row({ output_tokens: 7, iterations: [null, 3, { type: "message" }], novel: { nested: true } }, "claude-opus-5-5", { futureField: [1, 2] }),
  ].join("\n");
  const e = only(text);
  assert.equal(e.tokens.output, 7);
  assert.equal(e.malformedLines, 0);
});

test("the streaming reader finds every line across chunk boundaries, keeps bad bytes out of JSON, and skips overlong lines", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "agenttab-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "s.jsonl");
  const usage = { input_tokens: 1, output_tokens: 2 };
  const good = row(usage);
  const other = row(usage).replace("msg_1", "msg_2").replace("feat-x", "main");
  const bytes = Buffer.concat([
    Buffer.from(`${good}\n`),
    Buffer.from([0xff, 0xfe, 0x0a]), // a line of bytes that aren't UTF-8
    Buffer.from(`{"type":"user","message":{"content":"${"x".repeat(500)}"}}\n`),
    Buffer.from(`${row(usage).replace("msg_1", "msg_3")}\r\n`), // a CRLF line
    Buffer.from(`${other}\n`),
    Buffer.from(good.slice(0, -5)), // a truncated last line, no newline
  ]);
  writeFileSync(path, bytes);
  for (const chunkSize of [1, 7, 64, 1 << 20]) {
    const lines = [...matchingLines(path, [Buffer.from('"usage"')], chunkSize)];
    assert.equal(lines.length, 4, `chunk ${chunkSize}`);
    const parsed = parseTranscript(lines.filter((l) => l !== null).join("\n"));
    assert.deepEqual(parsed.events.map((e) => e.eventId), ["msg_1:req_1", "msg_3:req_1", "msg_2:req_1"]);
    assert.equal(parsed.malformedLines, 1);
  }
  const onBranch = [...matchingLines(path, [Buffer.from('"usage"'), Buffer.from(JSON.stringify("main"))], 7)];
  assert.equal(onBranch.length, 1);
  assert.deepEqual([...matchingLines(path, [Buffer.from('"usage"')], 16, 100)].filter((l) => l === null).length, 5);
});

test("a branch filter keeps only that branch's rows, with slashes and non-ASCII names", () => {
  const usage = { output_tokens: 1 };
  const text = [
    row(usage, "claude-opus-5-5", { gitBranch: "feat/ünï-ブランチ" }),
    row(usage, "claude-opus-5-5", { gitBranch: "feat/ünï", requestId: "req_2" }),
  ].join("\n");
  assert.deepEqual(parseTranscript(text, "feat/ünï-ブランチ").events.length, 1);
});
