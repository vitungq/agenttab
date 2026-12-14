# Changelog

## 0.3.0 (2026-12-14)

Costs now match Anthropic's pricing page for every current model, large log folders read in bounded memory, and the plugin hook can't pile up or overwrite a PR edit.

### Prices

- Every model's five list prices come from Anthropic's pricing page, checked 2026-12-13. `src/prices.ts` names the source, and `agenttab prices` prints the table.
- Fable 5.1 cache reads cost $0.25 per million tokens. 0.2.0 charged $1, four times too much.
- Adds Mythos 5.2, 5.1 and 5, Opus 4.5, 4.1 and 4, and Sonnet 4.5 and 4. 0.2.0 counted them as $0.
- Haiku 5.5 requests whose prompt, cache included, is over 100,000 tokens pay the higher tier for the whole request. 0.2.0 priced them at the lower tier.
- Fast mode uses each model's fast prices where the page lists them: Fable 5.2, Mythos 5.2, Opus 5.5, Opus 5, and Opus 4.8 until 2026-11-30. Fast usage on other models is listed as unpriced instead of doubled.
- `inference_geo: "us"` costs 1.1x on Claude 4.6 and later. Web searches cost $10 per 1,000.
- When a response made several billed calls (`usage.iterations`: a compaction, a refused attempt, the fallback that answered), each call counts once at the rates of the model that ran it.
- On real logs, tokens and costs match ccusage for every day and model. See [docs/accuracy.md](docs/accuracy.md).

### Large log folders

- Transcripts stream line by line, and only lines with usage are parsed. On 2 GB of logs, peak memory for `--since all` fell from 1.8 GB to 220 MB.
- A session file over 512 MB was skipped as unreadable, and its usage was lost. It is now read.
- `agenttab pr` and the hook read only the branch's rows: 0.90s instead of 2.29s on 2 GB.

### Plugin hook and `agenttab pr`

- Concurrent pushes on one branch coalesce into one refresh, plus one rerun for pushes that arrived during it. On 2 GB of logs, 5 simultaneous pushes made 2 refreshes in 2s, where 0.2.0 made 5 in 8s. A lock left by a killed hook is taken over.
- The PR body is read again just before the edit, so text changed while agenttab read the logs is kept.
- After a push, a merged or closed PR is left alone. `agenttab pr <number>` still updates it.

### Tooling

- `scripts/gen-logs.ts` writes synthetic log folders, `scripts/bench.sh` times them, and `scripts/crosscheck-ccusage.ts` compares agenttab with ccusage. None ship in the npm package.

## 0.2.0 (2026-12-13)

- `agenttab pr` and the Claude Code plugin put an itemized receipt on each PR.
- `agenttab team` sums receipts into cost per merged PR.

## 0.1.0 (2026-12-13)

- Spend report by repo, branch, model, day or session, and the share card.
