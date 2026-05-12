# /delegate-loop

Run a local Codex-supervised Claude implementation loop.

## Arguments

- `task`: implementation task text

## Workflow

1. Confirm `claude` and `codex` CLIs are installed.
2. Ensure `config/supervisor.config.json` has valid model and auth env settings.
3. Run:
   - `node ./bin/supervisor.mjs "<task>"`
4. Inspect `reports/*.md` for loop transcript, quality gate result, and review output.

## Notes

- Claude executes edits, Codex evaluates and gates.
- If quality gate fails, refine task or gate thresholds and rerun.
