@AGENTS.md

## Claude Code
- The report format is the output style Report in `.claude/output-styles/report.md`. Fallback when it is not active: report in Russian, no introductions and no closing phrases, in four parts: what works per item, measured budgets (value, device, method, or "not measured"), decisions made with links to `docs/decisions.md`, open risks one line each.
- Push to the session branch: `git push -u origin <branch>`; on a network error retry after 2, 4, 8, 16 seconds.
