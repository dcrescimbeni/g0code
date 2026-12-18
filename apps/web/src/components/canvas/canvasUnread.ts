import type { CanvasBoard, CanvasNode } from "@t3tools/contracts";

type BoardActivity = Pick<
  CanvasBoard,
  "runningCount" | "lastRunCompletedAt" | "lastRunFailedAt"
> & { pendingAttentionCount?: number };
type NodeActivity = Pick<CanvasNode, "kind" | "settledAt" | "runStatus" | "runCompletedAt">;

export function canvasBoardKey(environmentId: string, canvasId: string) {
  return JSON.stringify([environmentId, canvasId]);
}
export function canvasNodeKey(environmentId: string, canvasId: string, nodeId: string) {
  return JSON.stringify([environmentId, canvasId, nodeId]);
}
export function rewindSeenTimestamp(iso: string) {
  const time = Date.parse(iso);
  return new Date(Number.isFinite(time) ? time - 1 : 0).toISOString();
}
function unseen(at: string | undefined, seenAt: string | undefined) {
  return !!at && (!seenAt || Date.parse(at) > Date.parse(seenAt));
}
export function canTrackCanvasNodeUnread(node: NodeActivity) {
  return (
    !node.settledAt &&
    node.kind === "response" &&
    (node.runStatus === "completed" || node.runStatus === "failed") &&
    !!node.runCompletedAt
  );
}
export function isCanvasNodeUnread(node: NodeActivity, seenAt?: string) {
  return canTrackCanvasNodeUnread(node) && unseen(node.runCompletedAt, seenAt);
}
export function isCanvasNodeUnreadFailure(node: NodeActivity, seenAt?: string) {
  return node.runStatus === "failed" && isCanvasNodeUnread(node, seenAt);
}
export function isCanvasBoardUnread(board: BoardActivity, seenAt?: string) {
  return unseen(board.lastRunCompletedAt, seenAt);
}
export function isCanvasBoardUnreadFailure(board: BoardActivity, seenAt?: string) {
  return unseen(board.lastRunFailedAt, seenAt);
}
export type CanvasTone = "warning" | "destructive" | "info" | "success" | null;
export function canvasBoardTone(board: BoardActivity, seenAt?: string): CanvasTone {
  if ((board.pendingAttentionCount ?? 0) > 0) return "warning";
  if (board.runningCount > 0) return "info";
  if (isCanvasBoardUnreadFailure(board, seenAt)) return "destructive";
  return isCanvasBoardUnread(board, seenAt) ? "success" : null;
}
export function summarizeCanvasActivity(
  entries: readonly { environmentId: string; board: BoardActivity & { id: string } }[],
  boardSeenAtByKey: Record<string, string>,
  options?: { excludeBoardKey?: string },
) {
  let attentionBoards = 0,
    attentionCount = 0,
    runningBoards = 0,
    runningRuns = 0,
    unreadBoards = 0,
    unreadFailedBoards = 0;
  for (const { environmentId, board } of entries) {
    const key = canvasBoardKey(environmentId, board.id);
    if (key === options?.excludeBoardKey) continue;
    if (board.pendingAttentionCount && board.pendingAttentionCount > 0) {
      attentionBoards++;
      attentionCount += board.pendingAttentionCount;
    }
    if (board.runningCount > 0) {
      runningBoards++;
      runningRuns += board.runningCount;
    }
    const seenAt = boardSeenAtByKey[key];
    if (isCanvasBoardUnread(board, seenAt)) unreadBoards++;
    if (isCanvasBoardUnreadFailure(board, seenAt)) unreadFailedBoards++;
  }
  const tone: CanvasTone = attentionCount
    ? "warning"
    : unreadFailedBoards
      ? "destructive"
      : runningBoards
        ? "info"
        : unreadBoards
          ? "success"
          : null;
  return {
    attentionBoards,
    attentionCount,
    runningBoards,
    runningRuns,
    unreadBoards,
    unreadFailedBoards,
    tone,
  };
}
