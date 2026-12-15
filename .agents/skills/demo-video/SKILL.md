---
name: demo-video
description: Record a short live walkthrough video of a newly implemented or changed web/desktop UI feature using T3 Code's Browser panel and embed it in chat for review. Use after coding and break-testing any user-visible web or desktop frontend change. Do not use for polished marketing or X/Twitter announcement clips (use launch-video instead).
---

# Record a feature demo video

Record a short, clean walkthrough of the working feature so the reviewer can see how it looks and behaves directly in chat instead of reading a text description.

## Timing in the workflow

Follow this order: **implement → try to break it & fix bugs → record demo video**.

Do not record while debugging or break-testing. Finish fixing issues first, reset to a clean starting state with meaningful data, and record one focused clip (roughly 10–30 seconds) showing the feature actually being used.

## Browser panel (`preview_*`)

Reuse the healthy dev server and paired Browser tab from [test-t3-app](../test-t3-app/SKILL.md) (or start and pair one following that skill).

1. **Stage the starting view** before starting the recording (pair, load realistic project/thread data, navigate to the relevant screen, and resize the viewport if needed with `preview_resize`).
2. **Start recording** with `preview_recording_start` (pass `tabId` for the active tab).
3. **Walk through the feature** with `preview_act`, `preview_navigate`, and `preview_wait_for`:
   - Show the entry point, the main happy path, key state transitions, and the reverse/exit state (close, undo, toggle off, or reload persistence if relevant).
   - Let animations and async UI states settle between actions so each state is readable in playback.
4. **Stop recording** with `preview_recording_stop` (same `tabId`). It returns a local `path` on the environment (max 50 MiB).

## Deliver in chat

- Embed the video inline in your final reply using Markdown image syntax with its **absolute file path**:
  ```markdown
  ![Feature demo](/absolute/path/to/recording.webm)
  ```
- Keep the clip short and pair it with a brief summary of what the video demonstrates and what break-tests you ran.
- Never commit recording files to the repository.
- If recording is unavailable or fails, quote the exact error and fall back to saved screenshots (`preview_snapshot` with `save: true`) embedded by absolute path rather than returning text alone.
