# Canvas brief

From `evals/`, run `pnpm canvas-brief --model <model> --out runs/before` using your Codex login. Repeat after editing with `--out runs/after --baseline runs/before/results.json`. Use `--case mockups --samples 1` for a smoke test.

Compare each row in `review.json` with its rubric before checking `answer-key.json`. An empty string means an empty brief. Invalid citations and failed calls fail the sample. A case fails if at least half its samples fail. The default run makes twelve calls. Provider billing depends on your account.
