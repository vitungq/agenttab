import type { Speed, Tokens } from "./types.ts";

/** USD per 1M tokens, API list prices. */
export interface Rate {
  input: number;
  output: number;
  cacheRead: number;
}

const opus5: Rate = { input: 5, output: 25, cacheRead: 0.5 };
const fable5: Rate = { input: 10, output: 50, cacheRead: 1 };

export const PRICES: Readonly<Record<string, Rate>> = {
  "claude-fable-5-2": { input: 8, output: 40, cacheRead: 0.2 },
  "claude-fable-5-1": fable5,
  "claude-fable-5": fable5,
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2 },
  "claude-opus-5": opus5,
  "claude-opus-4-8": opus5,
  "claude-opus-4-7": opus5,
  "claude-opus-4-6": opus5,
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1 },
  "claude-sonnet-5": { input: 2, output: 10, cacheRead: 0.2 },
  "claude-sonnet-4-6": { input: 3, output: 15, cacheRead: 0.3 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01 },
  "claude-haiku-4-5": { input: 1, output: 5, cacheRead: 0.1 },
};

const CACHE_WRITE_5M = 1.25;
const CACHE_WRITE_1H = 2;
const SPEED_MULTIPLIER: Record<Speed, number> = { standard: 1, fast: 2 };

/** A prefix may be followed by a date, a context tag like [1m], or a provider suffix, but not by another version number. */
const SUFFIX_OK = /^[-@:[]/;
const VERSION_CONTINUES = /^-\d{1,2}(?!\d)/;

function matchesPrefix(id: string, prefix: string): boolean {
  if (id === prefix) return true;
  if (!id.startsWith(prefix)) return false;
  const rest = id.slice(prefix.length);
  return SUFFIX_OK.test(rest) && !VERSION_CONTINUES.test(rest);
}

export function rateFor(model: string): Rate | undefined {
  const at = model.indexOf("claude-");
  const id = at > 0 ? model.slice(at) : model;
  let best: string | undefined;
  for (const prefix of Object.keys(PRICES)) {
    if (matchesPrefix(id, prefix) && (best === undefined || prefix.length > best.length)) best = prefix;
  }
  return best === undefined ? undefined : PRICES[best];
}

export function costUsd(rate: Rate, tokens: Tokens, speed: Speed): number {
  const perMillion =
    tokens.input * rate.input +
    tokens.output * rate.output +
    tokens.cacheRead * rate.cacheRead +
    tokens.cacheWrite5m * rate.input * CACHE_WRITE_5M +
    tokens.cacheWrite1h * rate.input * CACHE_WRITE_1H;
  return (perMillion / 1_000_000) * SPEED_MULTIPLIER[speed];
}
