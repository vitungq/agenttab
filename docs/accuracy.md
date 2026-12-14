# Accuracy

How agenttab's numbers were checked for 0.3.0. Rerun the checks with the scripts named below.

## Prices

`src/prices.ts` holds each model's five list prices (input, 5-minute cache write, 1-hour cache write, cache read, output) as Anthropic's pricing page prints them, read on 2026-12-13:

- https://platform.claude.com/docs/en/about-claude/pricing (model table, cache multipliers, the Haiku 5.5 tier, web search, US-only inference)
- https://platform.claude.com/docs/en/build-with-claude/fast-mode (fast-mode models and prices)
- https://platform.claude.com/docs/en/manage-claude/data-residency (the 1.1x US-only multiplier)
- https://platform.claude.com/docs/en/build-with-claude/refusals-and-fallback and the compaction pages (`usage.iterations`)

`agenttab prices` prints the table. The rules it applies, each quoted from those pages:

- Cache writes cost 1.25x input for 5 minutes and 2x for 1 hour. Cache reads cost 0.1x input, except 0.025x on Fable and Mythos 5.2 and 5.1, and 0.05x on Opus 5.5 and Sonnet 5.5.
- Claude Haiku 5.5 is the only model with a long-context tier. "A request's prompt length counts all of its input tokens, including cache reads and cache writes." A request over 100,000 tokens pays the higher prices, output included, "even when part of its prompt is a cache hit".
- Fast mode runs on Fable 5.2, Mythos 5.2, Opus 5.5 and Opus 5 at twice the standard prices, and "prompt caching multipliers apply on top of fast mode pricing". Opus 4.8 fast mode ($10 / $50) ended on 2026-11-30. Fast usage on any other model or date is listed as unpriced.
- `inference_geo: "us"` costs 1.1x on Claude 4.6 and later, across every token kind.
- Web search costs $10 per 1,000 searches, read from `usage.server_tool_use.web_search_requests`. Web fetch costs only its tokens.
- `usage.iterations` lists every billed call in a response. The top-level usage "describe[s] only the attempt that produced the returned message", and leaves compaction out. agenttab sums the iterations, each at the rates of the model that ran it. In every log row on the test machine, iterations hold one entry equal to the top-level usage, so nothing is counted twice.

## Deduplication

Claude Code writes one API response as several log rows (thinking, text and each tool call), each repeating the same usage. agenttab counts each response once, keyed on `message.id` and `requestId`. On the test machine's logs, 3,176 usage rows were 1,320 API responses: 1,856 rows were repeats. Summing rows would have counted 2.4x the real usage. Subagent transcripts (`<session>/subagents/*.jsonl`) are read, and `<synthetic>` rows, which Claude Code writes without calling the API, are skipped.

## Cross-check with ccusage

`node scripts/crosscheck-ccusage.ts` runs `npx -y ccusage@latest claude daily --json --breakdown` (ccusage 20.1.3) and compares it with agenttab per local day and model, on the same machine's `~/.claude/projects` (49 files, 87 MB). Run on 2026-12-14:

| day | model | input | output | cache write | cache read | tokens | agenttab $ | ccusage $ |
| :-- | :-- | --: | --: | --: | --: | :-: | --: | --: |
| 2026-10-13 | claude-opus-5-5 | 40 | 5,656 | 74,069 | 762,422 | match | 0.8583 | 0.8583 |
| 2026-11-04 | claude-sonnet-4-6 | 20 | 7,769 | 83,472 | 559,087 | match | 0.7852 | 0.7852 |
| 2026-11-14 | claude-sonnet-4-6 | 20 | 3,216 | 16,468 | 399,290 | match | 0.2669 | 0.2669 |
| 2026-11-15 | claude-opus-5-5 | 406 | 227,959 | 577,726 | 34,810,642 | match | 16.1447 | 16.1447 |
| 2026-11-15 | claude-sonnet-4-6 | 5 | 434 | 9,835 | 54,439 | match | 0.0819 | 0.0819 |
| 2026-12-06 | claude-opus-5-5 | 2 | 195 | 19,962 | 11,000 | match | 0.1658 | 0.1658 |
| 2026-12-08 | claude-opus-5-5 | 2 | 204 | 19,300 | 16,987 | match | 0.1619 | 0.1619 |
| 2026-12-13 | claude-haiku-5-5 | 52 | 249,860 | 815,022 | 423,759 | match | 0.5570 | 0.5570 |
| 2026-12-13 | claude-opus-5-5 | 2,270 | 1,473,385 | 5,133,183 | 208,366,001 | match | 99.7719 | 99.7719 |
| 2026-12-13 | claude-sonnet-4-6 | 4 | 345 | 23,680 | 23,317 | match | 0.1543 | 0.1543 |
| 2026-12-14 | claude-opus-5-5 | 56 | 26,604 | 1,734,176 | 7,312,840 | match | 13.1420 | 13.1420 |

Every token count matches exactly, and every cost matches to the cent and beyond. Notes:

- An earlier run differed on the current day's Opus 5.5 row by a few thousand tokens. ccusage had run a few minutes before agenttab while sessions were still writing to the logs. Run back to back, the rows match.
- The Haiku 5.5 row holds 40 requests, 18 of them over 100,000 prompt tokens. agenttab 0.2.0 priced every request at the lower tier, $0.23 instead of $0.56 for that day. ccusage already applied the tier.
- These logs hold no fast-mode, web-search, US-only or multi-iteration rows, so the cross-check does not exercise those rules. Unit tests in `test/prices.test.ts` and `test/parse.test.ts` cover them.

## Known limitations

- Prices are today's list prices. A row from before a price change is priced at today's price. The table holds no price history beyond the end of Opus 4.8 fast mode.
- Retired 1M-context betas (Sonnet 4.5 and 4 over 200K tokens) had a higher tier that the current pricing page no longer lists, so agenttab prices those rows at the base tier.
- After a refusal fallback, an attempt declined before any output is billed only in some refusal categories (bio, frontier_llm, reasoning_extraction), which the log does not record. agenttab leaves such attempts out.
- Model ids from Amazon Bedrock or Vertex AI are priced at Anthropic's first-party prices, which may differ from the partner's.
- Batch API and Priority Tier discounts don't apply to Claude Code and are not modeled.
- Server-side code execution billed by container hour is not priced.
- On a Pro or Max subscription the amounts are API-equivalent value, not a bill.
