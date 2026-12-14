import type { Attempt } from "./types.ts";

/** Where every number below comes from, and the day it was last checked against that page. */
export const PRICE_SOURCE = {
  url: "https://platform.claude.com/docs/en/about-claude/pricing",
  also: [
    "https://platform.claude.com/docs/en/build-with-claude/fast-mode",
    "https://platform.claude.com/docs/en/manage-claude/data-residency",
    "https://platform.claude.com/docs/en/build-with-claude/refusals-and-fallback",
  ],
  checked: "2026-12-13",
} as const;

/** USD per million tokens, Anthropic first-party API list prices, as the pricing page prints them. */
export interface Rates {
  input: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
  cacheRead: number;
  output: number;
}

export interface ModelPrice {
  id: string;
  name: string;
  rates: Rates;
  /** A request whose prompt (input, cache reads and cache writes) is over `prompt` tokens pays these rates, output included. */
  longContext?: { prompt: number; rates: Rates };
  /** usage.speed "fast". Cache prices keep their multipliers on top. `until` is the last day fast mode ran on the model. */
  fast?: { input: number; output: number; until?: string };
  /** inference_geo "us" costs 1.1x, on Claude 4.6 and later. */
  usOnly: boolean;
}

/** $10 per 1,000 searches, on top of tokens. Web fetch costs only its tokens. */
export const WEB_SEARCH_USD = 0.01;
export const US_ONLY_MULTIPLIER = 1.1;

const rates = (input: number, cacheWrite5m: number, cacheWrite1h: number, cacheRead: number, output: number): Rates => ({
  input,
  cacheWrite5m,
  cacheWrite1h,
  cacheRead,
  output,
});

// Rows in the pricing page's order. Models it doesn't list (Claude 3.x, Mythos Preview) stay unpriced.
export const PRICES: readonly ModelPrice[] = [
  { id: "claude-fable-5-2", name: "Claude Fable 5.2", rates: rates(8, 10, 16, 0.2, 40), fast: { input: 16, output: 80 }, usOnly: true },
  { id: "claude-mythos-5-2", name: "Claude Mythos 5.2", rates: rates(8, 10, 16, 0.2, 40), fast: { input: 16, output: 80 }, usOnly: true },
  { id: "claude-fable-5-1", name: "Claude Fable 5.1", rates: rates(10, 12.5, 20, 0.25, 50), usOnly: true },
  { id: "claude-mythos-5-1", name: "Claude Mythos 5.1", rates: rates(10, 12.5, 20, 0.25, 50), usOnly: true },
  { id: "claude-fable-5", name: "Claude Fable 5", rates: rates(10, 12.5, 20, 1, 50), usOnly: true },
  { id: "claude-mythos-5", name: "Claude Mythos 5", rates: rates(10, 12.5, 20, 1, 50), usOnly: true },
  { id: "claude-opus-5-5", name: "Claude Opus 5.5", rates: rates(4, 5, 8, 0.2, 20), fast: { input: 8, output: 40 }, usOnly: true },
  { id: "claude-opus-5", name: "Claude Opus 5", rates: rates(5, 6.25, 10, 0.5, 25), fast: { input: 10, output: 50 }, usOnly: true },
  {
    id: "claude-opus-4-8",
    name: "Claude Opus 4.8",
    rates: rates(5, 6.25, 10, 0.5, 25),
    fast: { input: 10, output: 50, until: "2026-11-30" },
    usOnly: true,
  },
  { id: "claude-opus-4-7", name: "Claude Opus 4.7", rates: rates(5, 6.25, 10, 0.5, 25), usOnly: true },
  { id: "claude-opus-4-6", name: "Claude Opus 4.6", rates: rates(5, 6.25, 10, 0.5, 25), usOnly: true },
  { id: "claude-opus-4-5", name: "Claude Opus 4.5", rates: rates(5, 6.25, 10, 0.5, 25), usOnly: false },
  { id: "claude-opus-4-1", name: "Claude Opus 4.1", rates: rates(15, 18.75, 30, 1.5, 75), usOnly: false },
  { id: "claude-opus-4", name: "Claude Opus 4", rates: rates(15, 18.75, 30, 1.5, 75), usOnly: false },
  { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", rates: rates(2, 2.5, 4, 0.1, 10), usOnly: true },
  { id: "claude-sonnet-5", name: "Claude Sonnet 5", rates: rates(2, 2.5, 4, 0.2, 10), usOnly: true },
  { id: "claude-sonnet-4-6", name: "Claude Sonnet 4.6", rates: rates(3, 3.75, 6, 0.3, 15), usOnly: true },
  { id: "claude-sonnet-4-5", name: "Claude Sonnet 4.5", rates: rates(3, 3.75, 6, 0.3, 15), usOnly: false },
  { id: "claude-sonnet-4", name: "Claude Sonnet 4", rates: rates(3, 3.75, 6, 0.3, 15), usOnly: false },
  {
    id: "claude-haiku-5-5",
    name: "Claude Haiku 5.5",
    rates: rates(0.1, 0.125, 0.2, 0.01, 0.5),
    longContext: { prompt: 100_000, rates: rates(0.5, 0.625, 1, 0.05, 2.5) },
    usOnly: true,
  },
  { id: "claude-haiku-4-5", name: "Claude Haiku 4.5", rates: rates(1, 1.25, 2, 0.1, 5), usOnly: false },
];

/** A prefix may be followed by a date, a context tag like [1m], or a provider suffix, but not by another version number. */
const SUFFIX_OK = /^[-@:[]/;
const VERSION_CONTINUES = /^-\d{1,2}(?!\d)/;

function matchesPrefix(id: string, prefix: string): boolean {
  if (id === prefix) return true;
  if (!id.startsWith(prefix)) return false;
  const rest = id.slice(prefix.length);
  return SUFFIX_OK.test(rest) && !VERSION_CONTINUES.test(rest);
}

/**
 * The listed model `model` names, by its longest matching id: "claude-sonnet-4-6-20260115",
 * "us.anthropic.claude-opus-4-6[1m]" and "claude-haiku-4-5@20251001" all resolve. Unlisted models get undefined.
 */
export function priceFor(model: string): ModelPrice | undefined {
  const at = model.indexOf("claude-");
  const id = at > 0 ? model.slice(at) : model;
  let best: ModelPrice | undefined;
  for (const price of PRICES) {
    if (matchesPrefix(id, price.id) && (best === undefined || price.id.length > best.id.length)) best = price;
  }
  return best;
}

/** How an attempt the table can't price is listed: its model, plus " fast" in fast mode. */
export const attemptLabel = (attempt: Attempt): string => (attempt.speed === "fast" ? `${attempt.model} fast` : attempt.model);

/** The rates one attempt pays: the long-context tier when its prompt is over the threshold, then fast mode. */
function ratesFor(price: ModelPrice, attempt: Attempt, at: Date): Rates | undefined {
  const t = attempt.tokens;
  const prompt = t.input + t.cacheRead + t.cacheWrite5m + t.cacheWrite1h;
  const base = price.longContext && prompt > price.longContext.prompt ? price.longContext.rates : price.rates;
  if (attempt.speed === "standard") return base;
  const fast = price.fast;
  if (fast === undefined || (fast.until !== undefined && at.toISOString().slice(0, 10) > fast.until)) return undefined;
  const scale = fast.input / base.input;
  return {
    input: fast.input,
    output: fast.output,
    cacheRead: base.cacheRead * scale,
    cacheWrite5m: base.cacheWrite5m * scale,
    cacheWrite1h: base.cacheWrite1h * scale,
  };
}

/** USD for one attempt made at `at`, or undefined when the table has no price for its model and speed. */
export function attemptCost(attempt: Attempt, at: Date, usOnly: boolean): number | undefined {
  const price = priceFor(attempt.model);
  const r = price && ratesFor(price, attempt, at);
  if (price === undefined || r === undefined) return undefined;
  const t = attempt.tokens;
  const perMillion =
    t.input * r.input + t.output * r.output + t.cacheRead * r.cacheRead + t.cacheWrite5m * r.cacheWrite5m + t.cacheWrite1h * r.cacheWrite1h;
  return (perMillion / 1_000_000) * (usOnly && price.usOnly ? US_ONLY_MULTIPLIER : 1);
}
