export type SourceId = "claude-code";

export interface Tokens {
  input: number;
  output: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
  cacheRead: number;
}

export type Speed = "standard" | "fast";

/** One billed model call inside an API response: an entry of usage.iterations, or the top-level usage when it has none. */
export interface Attempt {
  model: string;
  tokens: Tokens;
  speed: Speed;
}

export interface UsageEvent {
  source: SourceId;
  eventId: string;
  ts: Date;
  sessionId: string;
  /** The model that produced the message. */
  model: string;
  cwd: string;
  repo: string | null;
  branch: string | null;
  /** All attempts summed. */
  tokens: Tokens;
  attempts: Attempt[];
  /** inference_geo "us", which costs 1.1x on Claude 4.6 and later. */
  usOnly: boolean;
  webSearches: number;
  costUsd: number;
  /** Attempts the price table can't price, named like "claude-mystery-9" or "claude-opus-4-6 fast". Empty when fully priced. */
  unpriced: string[];
}

/** What a source adapter emits: everything except the fields later pipeline steps fill in. */
export type RawEvent = Omit<UsageEvent, "repo" | "costUsd" | "unpriced">;

export interface ParsedFile {
  events: RawEvent[];
  malformedLines: number;
}

export interface Source {
  discover(): string[];
  /** With `branch`, only the events logged on that git branch. */
  parse(path: string, branch?: string): ParsedFile;
}
