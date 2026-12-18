import { describe, expect, it } from "vite-plus/test";
import {
  canTrackCanvasNodeUnread,
  canvasBoardKey,
  canvasBoardTone,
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
  it("only flags timestamped response completions and failures, ignoring artifacts", () => {
    const done = { kind: "response", runStatus: "completed", runCompletedAt: at } as const;
    const failed = { ...done, runStatus: "failed" } as const;
    expect(canTrackCanvasNodeUnread(done)).toBe(true);
    expect(canTrackCanvasNodeUnread({ ...done, settledAt: at })).toBe(false);
    expect(isCanvasNodeUnreadFailure({ ...failed, settledAt: at })).toBe(false);
    expect(isCanvasNodeUnread(done)).toBe(true);
    expect(isCanvasNodeUnreadFailure(done)).toBe(false);
    expect(isCanvasNodeUnread(failed)).toBe(true);
    expect(isCanvasNodeUnreadFailure(failed)).toBe(true);
    expect(isCanvasNodeUnreadFailure(failed, at)).toBe(false);
    for (const kind of ["image", "diff", "note", "file", "prompt", "zettel"] as const) {
      expect(canTrackCanvasNodeUnread({ ...done, kind })).toBe(false);
      expect(isCanvasNodeUnread({ ...done, kind })).toBe(false);
      expect(isCanvasNodeUnread({ ...failed, kind })).toBe(false);
      expect(isCanvasNodeUnreadFailure({ ...failed, kind })).toBe(false);
    }
    expect(isCanvasNodeUnread({ ...done, runStatus: "interrupted" })).toBe(false);
    expect(isCanvasNodeUnread({ kind: "response", runStatus: "completed" })).toBe(false);
    expect(isCanvasNodeUnread({ kind: "response", runStatus: "failed" })).toBe(false);
    expect(isCanvasNodeUnread(done, at)).toBe(false);
    expect(isCanvasNodeUnread({ ...done, runCompletedAt: "2026-12-01T12:00:01Z" }, at)).toBe(true);
    expect(rewindSeenTimestamp(at)).toBe(earlier);
    expect(isCanvasNodeUnread(done, rewindSeenTimestamp(at))).toBe(true);
    expect(rewindSeenTimestamp("bad")).toBe(new Date(0).toISOString());
  });
  it("prioritizes pending cards over running and unread failures across environments", () => {
    const board = {
      id: "shared",
      runningCount: 3,
      pendingAttentionCount: 2,
      lastRunFailedAt: at,
      lastRunCompletedAt: at,
    };
    expect(canvasBoardTone(board)).toBe("warning");
    expect(canvasBoardTone(board, at)).toBe("warning");
    const entries = [
      { environmentId: "a", board },
      { environmentId: "b", board: { ...board, pendingAttentionCount: 1 } },
    ];
    expect(summarizeCanvasActivity(entries, {})).toMatchObject({
      attentionBoards: 2,
      attentionCount: 3,
      tone: "warning",
      runningRuns: 6,
      unreadFailedBoards: 2,
    });
    expect(
      summarizeCanvasActivity(entries, {}, { excludeBoardKey: canvasBoardKey("a", board.id) }),
    ).toMatchObject({
      attentionBoards: 1,
      attentionCount: 1,
    });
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
      attentionCount: 0,
      attentionBoards: 0,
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
