import type { Source, SourceId } from "../types.ts";
import { claudeCode } from "./claude-code.ts";

export const SOURCES: Record<SourceId, Source> = {
  "claude-code": claudeCode,
};
