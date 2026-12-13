# What agenttab writes into a pull request

`agenttab pr` and the Claude Code plugin add this section to the end of a PR description, or replace it if it is already there. GitHub hides the HTML comments. The `agenttab:data` comment carries the same numbers as JSON for `agenttab team`.

```markdown
<!-- agenttab:start -->
**Agent tab:** $4.12 · 38 messages · 1.2M tokens · Opus 5.5 · 97% cache hits · 2h 10m active
<sub>receipt by [agenttab](https://github.com/vitungq/agenttab) · Claude Code at API list prices</sub>

<details><summary>By model</summary>

| Model | Messages | Tokens | Cost | Share |
| :-- | --: | --: | --: | --: |
| Opus 5.5 | 31 | 1.1M | $3.86 | 94% |
| Haiku 5.5 | 7 | 91.1k | $0.26 | 6% |

2 sessions · Dec 11 – 12, 2026 · 2.1k input, 61k output, 1.1M cache read, 38k cache write tokens

</details>
<!-- agenttab:data {"v":1,"agenttab":"0.2.0","mode":"cost","costUsd":4.1213,...} -->
<!-- agenttab:end -->
```

With `git config agenttab.pr tokens`, the same section leaves out every dollar amount, in the visible text and in the data.
