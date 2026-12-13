export type SourceId = "claude-code";

export interface Tokens {
  input: number;
  output: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
  cacheRead: number;
}

export type Speed = "standard" | "fast";

export interface UsageEvent {
  source: SourceId;
  eventId: string;
  ts: Date;
  sessionId: string;
  model: string;
  cwd: string;
  repo: string | null;
  branch: string | null;
  tokens: Tokens;
  speed: Speed;
  costUsd: number;
}

/** What a source adapter emits: everything except the fields later pipeline steps fill in. */
export type RawEvent = Omit<UsageEvent, "repo" | "costUsd">;

export interface ParsedFile {
  events: RawEvent[];
  malformedLines: number;
}

export interface Source {
  discover(): string[];
  parse(path: string): ParsedFile;
}
