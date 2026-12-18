import { CanvasId, ProjectId, type CanvasBoard } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { applyCanvasBoardListEvent } from "./canvas.ts";

it("replaces running summaries on replay and drops boards deleted while disconnected", () => {
  const first: CanvasBoard = {
    id: CanvasId.make("a"),
    projectId: ProjectId.make("project"),
    title: "Ideas",
    nodeCount: 2,
    runningCount: 1,
    pendingAttentionCount: 0,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  };
  const second = { ...first, id: CanvasId.make("b"), updatedAt: "2026-01-02T00:00:00Z" };
  const done = { ...first, runningCount: 0, updatedAt: second.updatedAt };
  const boards = applyCanvasBoardListEvent([second, first], { type: "upsert", board: done });
  expect(boards).toEqual([done, second]);
  const reconnected = applyCanvasBoardListEvent(boards, { type: "snapshot", boards: [done] });
  expect(reconnected).toEqual([done]);
  expect(applyCanvasBoardListEvent(reconnected, { type: "deleted", canvasId: done.id })).toEqual(
    [],
  );
});
