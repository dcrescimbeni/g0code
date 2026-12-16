---
name: demo-video
description: Record a short live walkthrough video of a newly implemented or changed web/desktop UI feature using T3 Code's Browser panel and embed it in chat for review. Use after coding and break-testing any user-visible web or desktop frontend change. Do not use for polished marketing or X/Twitter announcement clips (use launch-video instead).
---

# Record a feature demo video

Record a short, tight walkthrough of the working feature so the reviewer can see how it looks and behaves directly in chat instead of reading a text description.

## Timing in the workflow

Follow this order: **implement → try to break it & fix bugs → rehearse → record → trim dead time**.

Do not record while debugging or break-testing. Finish fixing issues first, reset to a clean starting state with meaningful data, and deliver a focused clip (roughly **10–25 seconds**) with no long static pauses.

## Avoiding dead air

`preview_recording_start` records the tab in wall-clock real time, so every LLM reasoning turn between tool calls becomes frozen screen time.

1. **Rehearse before recording:** Verify selectors, URLs, and staged data before calling `preview_recording_start`. Never call `preview_snapshot` while recording is active.
2. **Minimize turns while rolling:** Drive multi-step clicks, toggles, and deliberate visual holds (`600–900ms` so each state is readable) inside a single async `preview_evaluate` script whenever possible, and batch tool calls tightly when native `preview_act` actions (such as `upload` or drag) are needed.
3. **Always trim dead time afterward:** Run `scripts/trim-demo.mjs` on the raw recording before embedding it. It uses `ffmpeg` `freezedetect` to collapse frozen gaps (`> 1.1s`) down to brief readable holds (`~0.7s`) while preserving real animations and video playback at 1× speed, and caps Retina captures to 1600px wide.

## Browser panel (`preview_*`)

Reuse the healthy dev server and paired Browser tab from [test-t3-app](../test-t3-app/SKILL.md) (or start and pair one following that skill).

1. **Stage the starting view** before starting the recording (pair, load realistic project/thread data, navigate to the relevant screen, verify selectors, and resize the viewport if needed with `preview_resize`).
2. **Start recording** with `preview_recording_start` (pass `tabId` for the active tab).
3. **Run the rehearsed walkthrough** in as few turns as possible (`preview_evaluate` / `preview_act` / `preview_wait_for`), showing the entry point, main happy path, key state transitions, and reverse/exit state with `600–900ms` beats between visible transitions.
4. **Stop recording** with `preview_recording_stop` (same `tabId`). It returns a local `path` on the environment (max 50 MiB).
5. **Trim dead frames** with `trim-demo.mjs`:
   ```sh
   node .agents/skills/demo-video/scripts/trim-demo.mjs "<raw-path>"
   ```
   It writes `<name>-trimmed.mp4` beside the raw recording (or to a custom output path passed as arg 2) and prints the before/after duration and file size.

## Deliver in chat

- Embed the **trimmed** video inline in your final reply using Markdown image syntax with its **absolute file path**:
  ```markdown
  ![Feature demo](/absolute/path/to/recording-trimmed.mp4)
  ```
- Keep the clip short and pair it with a brief summary of what the video demonstrates and what break-tests you ran.
- Never commit recording files to the repository.
- If `ffmpeg` is unavailable, embed the raw recording; if recording itself is unavailable or fails, quote the exact error and fall back to saved screenshots (`preview_snapshot` with `save: true`) embedded by absolute path rather than returning text alone.
