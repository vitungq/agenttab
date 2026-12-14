import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test, type TestContext } from "node:test";
import type { CardData } from "../src/card.ts";
import { renderCardSvg } from "../src/card-svg.ts";

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const fixtures = fileURLToPath(new URL("fixtures/claude", import.meta.url));

/** Enough of an XML parser to prove well-formedness: one root, balanced tags, quoted attributes, escaped text. */
function rootOf(xml: string): string {
  const escaped = (text: string) => !/[<&]/.test(text.replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);/gi, ""));
  const tag = /<(\/?)([A-Za-z][\w:.-]*)((?:\s+[\w:.-]+="[^"]*")*)\s*(\/?)>/y;
  const stack: string[] = [];
  let root: string | undefined;
  let at = 0;
  for (;;) {
    const lt = xml.indexOf("<", at);
    const text = xml.slice(at, lt === -1 ? undefined : lt);
    assert.ok(escaped(text), `unescaped text: ${text}`);
    if (stack.length === 0) assert.equal(text.trim(), "", `text outside the root: ${text}`);
    if (lt === -1) break;
    tag.lastIndex = lt;
    const match = tag.exec(xml);
    assert.ok(match, `malformed tag: ${xml.slice(lt, lt + 60)}`);
    const [, close, name, attrs, selfClosing] = match;
    for (const [, value] of attrs!.matchAll(/="([^"]*)"/g)) assert.ok(escaped(value!), `unescaped attribute: ${value}`);
    if (close) assert.equal(stack.pop(), name, `</${name}> closes the wrong element`);
    else {
      if (stack.length === 0) {
        assert.equal(root, undefined, "more than one root element");
        root = name;
      }
      if (!selfClosing) stack.push(name!);
    }
    at = tag.lastIndex;
  }
  assert.deepEqual(stack, [], "unclosed elements");
  return root!;
}

/** What each <text> element reads as, tspans joined. */
const texts = (svg: string) => [...svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)].map((m) => m[1]!.replace(/<[^>]+>/g, ""));

const card: CardData = {
  period: { first: "2026-12-07", last: "2026-12-13", days: 7 },
  costUsd: 34.9449,
  change: 0.23,
  messages: 457,
  outputTokens: 201_000,
  cacheHitRate: 0.981,
  topModel: "claude-opus-5-5",
  daily: [3.2, 0, 8.4, 5.1, 12.4, 2.3, 3.54].map((costUsd, i) => ({ day: `2026-12-${String(7 + i).padStart(2, "0")}`, costUsd })),
  repoCount: 3,
  topRepos: [
    { name: "acme-web", costUsd: 31.2 },
    { name: "R&D <lab>", costUsd: 3.1 },
    { name: "web", costUsd: 0.64 },
  ],
};

test("the card is a well-formed 1200x630 SVG that leads with the cost", () => {
  for (const theme of ["dark", "light"] as const) {
    const svg = renderCardSvg(card, { theme, showRepos: true });
    assert.equal(rootOf(svg), "svg");
    assert.match(svg, /^<svg [^>]*width="1200" height="630"/);
    assert.ok(texts(svg).includes("$34.94"), "headline cost");
    assert.ok(texts(svg).includes("npx agenttab"), "install line");
  }
});

test("repo names stay off the card unless asked for", () => {
  const hidden = renderCardSvg(card, { theme: "dark", showRepos: false });
  assert.ok(texts(hidden).includes("Across 3 repos"));
  for (const leak of ["acme-web", "R&amp;D", "$31.20", "$0.64"]) assert.ok(!hidden.includes(leak), `${leak} leaked`);

  const shown = renderCardSvg(card, { theme: "dark", showRepos: true });
  const line = texts(shown).find((t) => t.startsWith("acme-web"));
  assert.equal(line, "acme-web $31.20 · R&amp;D &lt;lab&gt; $3.10 · web $0.64");
});

function agenttabCard(t: TestContext, ...args: string[]) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "agenttab-card-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const stdout = execFileSync(process.execPath, [cli, "card", "--since", "2026-11-01", ...args], {
    cwd: dir,
    env: { ...process.env, CLAUDE_CONFIG_DIR: fixtures, TZ: "UTC", AGENTTAB_BROWSER: join(dir, "no-browser") },
    encoding: "utf8",
  });
  const [file] = readdirSync(dir);
  return { stdout, dir, file: file!, svg: readFileSync(join(dir, file!), "utf8") };
}

test("agenttab card writes the SVG, then prints its path, the post and an X link to post it", (t) => {
  const { stdout, dir, file, svg } = agenttabCard(t);
  assert.match(file, /^agenttab-card-\d{4}-\d{2}-\d{2}\.svg$/);
  assert.equal(rootOf(svg), "svg");
  assert.ok(texts(svg).includes("$10.06"));

  const [path, , post, , link] = stdout.split("\n");
  assert.equal(path, join(dir, file));
  assert.match(post!, /^My Claude Code tab for the last \d+ days: \$10\.06 across 5 messages, 1% cache hits\. What's yours\? npx agenttab$/);
  assert.equal(new URL(link!.replace(/^Post it: /, "")).searchParams.get("text"), post);
});

test("the card names repos only with --show-repos, and never paths or branches", (t) => {
  const hidden = agenttabCard(t).svg;
  assert.ok(texts(hidden).includes("Across 2 repos"));
  const shown = agenttabCard(t, "--show-repos", "--theme", "light", "--out", "card.svg");
  assert.equal(shown.file, "card.svg");
  assert.ok(texts(shown.svg).some((line) => line.includes("acme") && line.includes("widget")));
  for (const svg of [hidden, shown.svg]) {
    for (const secret of ["nonexistent-agenttab", "feat-x", "feat/login", "tokyo"]) assert.ok(!svg.includes(secret), `${secret} leaked`);
  }
  for (const name of ["acme", "widget"]) assert.ok(!hidden.includes(name), `${name} leaked`);
});

test("a card needs a window with a start", () => {
  assert.throws(
    () => execFileSync(process.execPath, [cli, "card", "--since", "all"], { env: { ...process.env, CLAUDE_CONFIG_DIR: fixtures }, stdio: "pipe" }),
    (error: { status?: number }) => error.status === 2,
  );
});
