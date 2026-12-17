import { describe, expect, it } from "vite-plus/test";
import {
  canvasBoardKey,
  canvasNodeKey,
  isCanvasBoardUnread,
  isCanvasBoardUnreadFailure,
  isCanvasNodeUnread,
  isCanvasNodeUnreadFailure,
  rewindSeenTimestamp,
  summarizeCanvasActivity,
} from "./canvasUnread";

const at = "2026-12-01T12:00:00.000Z";
const earlier = "2026-12-01T11:59:59.999Z";
describe("canvas unread watermarks", () => {
  it("only flags timestamped completions and failures, including a new run after reading", () => {
    const done = { runStatus: "completed", runCompletedAt: at } as const;
    const failed = { ...done, runStatus: "failed" } as const;
    expect(isCanvasNodeUnread(done)).toBe(true);
    expect(isCanvasNodeUnreadFailure(done)).toBe(false);
    expect(isCanvasNodeUnread(failed)).toBe(true);
    expect(isCanvasNodeUnreadFailure(failed)).toBe(true);
    expect(isCanvasNodeUnreadFailure(failed, at)).toBe(false);
    expect(isCanvasNodeUnread({ ...done, runStatus: "interrupted" })).toBe(false);
    expect(isCanvasNodeUnread({ runStatus: "completed" })).toBe(false);
    expect(isCanvasNodeUnread({ runStatus: "failed" })).toBe(false);
    expect(isCanvasNodeUnread(done, at)).toBe(false);
    expect(isCanvasNodeUnread({ ...done, runCompletedAt: "2026-12-01T12:00:01Z" }, at)).toBe(true);
    expect(rewindSeenTimestamp(at)).toBe(earlier);
    expect(isCanvasNodeUnread(done, rewindSeenTimestamp(at))).toBe(true);
    expect(rewindSeenTimestamp("bad")).toBe(new Date(0).toISOString());
  });
  it("prioritizes unread failures then running work and excludes only the scoped board", () => {
    const done = { id: "same", runningCount: 0, lastRunCompletedAt: at };
    const failed = { ...done, lastRunFailedAt: earlier };
    const entries = [
      { environmentId: "a", board: failed },
      { environmentId: "b", board: done },
      { environmentId: "c", board: { id: "other", runningCount: 2 } },
    ];
    expect(isCanvasBoardUnread(done, at)).toBe(false);
    expect(isCanvasBoardUnread(failed, earlier)).toBe(true);
    expect(isCanvasBoardUnreadFailure(failed, earlier)).toBe(false);
    expect(summarizeCanvasActivity(entries, {})).toEqual({
      runningBoards: 1,
      runningRuns: 2,
      unreadBoards: 2,
      unreadFailedBoards: 1,
      tone: "destructive",
    });
    const key = canvasBoardKey("a", "same");
    expect(summarizeCanvasActivity(entries, {}, { excludeBoardKey: key })).toMatchObject({
      tone: "info",
      unreadBoards: 1,
      unreadFailedBoards: 0,
    });
    const seen = { [key]: at };
    const options = { excludeBoardKey: canvasBoardKey("c", "other") };
    expect(summarizeCanvasActivity(entries, seen, options).tone).toBe("success");
    expect(
      summarizeCanvasActivity(entries, { ...seen, [canvasBoardKey("b", "same")]: at }, options)
        .tone,
    ).toBeNull();
    expect(canvasNodeKey("a", "same", "n")).not.toBe(canvasNodeKey("b", "same", "n"));
  });
});
