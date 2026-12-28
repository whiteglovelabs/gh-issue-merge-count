# Issue merge count

GitHub tells you to give Copilot complete acceptance criteria and the files to change. Does that get more of its pull requests merged in your repository? One command counts it, for Copilot or for any other coding agent.

```
gh extension install whiteglovelabs/gh-issue-merge-count
gh issue-merge-count your-org/your-repo
```

It needs Node 22 or later and the [GitHub CLI](https://cli.github.com), signed in. It only reads, through your own `gh`, and sends nothing anywhere else.

## What we found in three large repositories

1,176 issues for which GitHub Copilot opened a pull request between June 1 and December 13, 2026, read on December 27, 2026. Each cell: share merged with the part, share merged without it.

| In the issue | github/gh-aw (641) | microsoft/vscode (265) | dotnet/runtime (270) | Gap, all three (95% interval) |
| --- | --- | --- | --- | --- |
| Written check | 90%, 81% | 64%, 65% | 74%, 79% | +3.5 (-1.6 to 8.5) |
| Steps | 83%, 84% | 69%, 62% | 76%, 78% | +0.5 (-4.4 to 5.5) |
| File path | 85%, 80% | 68%, 65% | 76%, 78% | +2.9 (-2.6 to 8.4) |
| Code block | 85%, 82% | 57%, 67% | 78%, 75% | +0.9 (-4.0 to 5.8) |
| 1,000 characters or more | 83%, 86% | 59%, 69% | 74%, 87% | -8.7 (-15.3 to -2.2) |
| Written by a bot | 80%, 89% | 57%, 65% | 84%, 77% | -6.9 (-12.2 to -1.7) |

A written check, steps, a file path or a code block made no clear difference. Longer issues were merged a little less often, but that depends on where you cut: at 2,000 characters the gap is gone.

In a clone, `node count.mjs issues.csv` gives these numbers again from the saved rows.

What it means for a template, and how to try one: [our article](https://www.whiteglovelabs.ai/insights/issue-template-github-copilot?utm_source=github&utm_medium=repository&utm_campaign=marketing-163).

## Count your own

```
# your own template's heading, as one more part
gh issue-merge-count your-org/your-repo --heading "Definition of ready"

# Claude Code or Codex, by the branch names they use
gh issue-merge-count your-org/your-repo --search "head:claude/"
gh issue-merge-count your-org/your-repo --search "head:codex/"

# a whole year, saved, then counted by how the issue closed
gh issue-merge-count your-org/your-repo --since 2026-01-01 --out rows.csv
gh issue-merge-count rows.csv --by closed
```

`--search` takes any [GitHub search words](https://docs.github.com/en/search-github/searching-on-github/searching-issues-and-pull-requests), so `author:<login>` works too. Saved rows hold the repository, issue number, ends and parts of each issue. They hold no title, text or name.

## How it counts

- Copilot's pull requests are found by their branch, `head:copilot/`. By their author they are no longer found: since November 25, 2026 the search `author:app/copilot-swe-agent` gives 1 of 662 in github/gh-aw and none of 25 in microsoft/vscode (read on December 28, 2026). Over all of GitHub, for the week of December 14 to 20, it gives 109 where the branch search gives 11,561: [the searches to copy, and what they miss](https://www.whiteglovelabs.ai/insights/count-copilot-pull-requests?utm_source=github&utm_medium=repository&utm_campaign=marketing-196). The three repositories above were read by author; `--search "author:app/copilot-swe-agent"` does that.
- An issue counts when a pull request from the search, in the same repository, is linked to close it.
- Merged: at least one of those pull requests was merged. Not merged: all were closed. With one still open and none merged, the issue is left out.
- An issue edited after its first pull request is left out, since what the agent read is no longer known.
- Issues by people and by bots are compared apart, then joined.
- It says `gap` only with 20 issues on each side, 15 points between them and a Fisher p below 0.05 divided by the number of parts. Our three repositories showed none.

## What it cannot tell

- A gap is not a cause. Hard work may get longer issues, and careful teams may write more checks.
- Issues given up before any pull request are not in it, nor are fixes that people pushed to the agent's branch before the merge.
- A part is found by its form: a heading such as "Acceptance criteria", a numbered line, a path with a file ending. How good the check is, it cannot see.
- github/gh-aw is a sample: the newest 60 linked pull requests of each half month.

## Who made this

[WhiteGlove Labs](https://www.whiteglovelabs.ai/services/managed-agentops?utm_source=github&utm_medium=repository&utm_campaign=marketing-163) in Ottawa. Our own business runs on AI agents. If your repository shows a gap, open an issue here and tell us which part: that is the result we would most like to see.

MIT licence.
