// Compares agenttab with ccusage, per local day and model, on this machine's Claude Code logs.
// Usage: node scripts/crosscheck-ccusage.ts [ccusage.json]
// Without a file it runs `npx -y ccusage@latest claude daily --json --breakdown`; ccusage is never installed here.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { load } from "../src/pipeline.ts";
import { localDay } from "../src/report.ts";
import { SOURCES } from "../src/sources/index.ts";

interface Breakdown {
  modelName: string;
  inputTokens: number;
  outputTokens: number;
  cacheCreationTokens: number;
  cacheReadTokens: number;
  cost: number;
}
interface Day {
  period?: string;
  date?: string;
  modelBreakdowns: Breakdown[];
}

const file = process.argv[2];
const raw = file
  ? readFileSync(file, "utf8")
  : execFileSync("npx", ["-y", "ccusage@latest", "claude", "daily", "--json", "--breakdown"], {
      encoding: "utf8",
      env: { ...process.env, CCUSAGE_TELEMETRY_DISABLED: "1" },
      stdio: ["ignore", "pipe", "ignore"],
    });
const theirs = new Map<string, Breakdown>();
for (const day of (JSON.parse(raw) as { daily: Day[] }).daily) {
  for (const b of day.modelBreakdowns) theirs.set(`${day.period ?? day.date} ${b.modelName}`, b);
}

const ours = new Map<string, Breakdown>();
for (const e of load(Object.values(SOURCES), null, undefined).events) {
  const key = `${localDay(e.ts)} ${e.model}`;
  const row = ours.get(key) ?? { modelName: e.model, inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0, cost: 0 };
  row.inputTokens += e.tokens.input;
  row.outputTokens += e.tokens.output;
  row.cacheCreationTokens += e.tokens.cacheWrite5m + e.tokens.cacheWrite1h;
  row.cacheReadTokens += e.tokens.cacheRead;
  row.cost += e.costUsd;
  ours.set(key, row);
}

const zero: Breakdown = { modelName: "", inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0, cost: 0 };
const fields = ["inputTokens", "outputTokens", "cacheCreationTokens", "cacheReadTokens"] as const;
const lines = ["| day | model | input | output | cache write | cache read | tokens | agenttab $ | ccusage $ | Δ$ |", "| :-- | :-- | --: | --: | --: | --: | :-: | --: | --: | --: |"];
let mismatches = 0;
for (const key of [...new Set([...ours.keys(), ...theirs.keys()])].sort()) {
  const a = ours.get(key) ?? zero;
  const b = theirs.get(key) ?? zero;
  const same = fields.every((f) => a[f] === b[f]);
  if (!same) mismatches++;
  const cell = (f: (typeof fields)[number]) => (a[f] === b[f] ? String(a[f]) : `${a[f]} vs ${b[f]}`);
  const [day, model] = key.split(" ");
  lines.push(
    `| ${day} | ${model} | ${fields.map(cell).join(" | ")} | ${same ? "match" : "DIFF"} | ${a.cost.toFixed(4)} | ${b.cost.toFixed(4)} | ${(a.cost - b.cost).toFixed(4)} |`,
  );
}
process.stdout.write(`${lines.join("\n")}\n\n${mismatches} day-model rows with a token difference\n`);
process.exitCode = mismatches === 0 ? 0 : 1;
