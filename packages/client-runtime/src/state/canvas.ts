import {
  WS_METHODS,
  type CanvasSnapshot,
  type CanvasDelta,
  type CanvasStreamEvent,
  type CanvasSubscribeInput,
  type CanvasBoard,
  type CanvasBoardListEvent,
  type CanvasListInput,
} from "@t3tools/contracts";
import * as Stream from "effect/Stream";
import * as Schedule from "effect/Schedule";
import { subscribe } from "../rpc/client.ts";
import type { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentSubscriptionAtomFamily,
} from "./runtime.ts";

const compareIds = (a: string, b: string) => (a === b ? 0 : a < b ? -1 : 1);

export function applyCanvasBoardListEvent(
  boards: readonly CanvasBoard[],
  event: CanvasBoardListEvent,
): readonly CanvasBoard[] {
  if (event.type === "snapshot") return event.boards;
  if (event.type === "deleted") return boards.filter(({ id }) => id !== event.canvasId);
  return [...boards.filter(({ id }) => id !== event.board.id), event.board].sort(
    (a, b) => compareIds(b.updatedAt, a.updatedAt) || compareIds(a.id, b.id),
  );
}

/** A gap needs a fresh snapshot. Repeated deliveries can come from a save acknowledgement. */
export function applyCanvasDelta(
  snapshot: CanvasSnapshot,
  delta: CanvasDelta,
): CanvasSnapshot | undefined {
  if (delta.board.id !== snapshot.board.id) return;
  if (delta.revision <= snapshot.revision) return snapshot;
  if (delta.revision !== snapshot.revision + 1) return;
  const removed = new Set(delta.deleteNodeIds);
  let nodes = snapshot.nodes;
  let edges = snapshot.edges;
  if (delta.layout?.length) {
    const layout = new Map(delta.layout.map((patch) => [patch.id, patch]));
    nodes = nodes.map((node) => {
      const patch = layout.get(node.id);
      if (!patch) return node;
      const { height: _, width: __, ...rest } = node;
      return { ...rest, ...patch };
    });
  }
  if (removed.size || delta.upsertNodes.length) {
    const next = new Map(nodes.map((node) => [node.id, node]));
    for (const id of removed) next.delete(id);
    for (const node of delta.upsertNodes) next.set(node.id, node);
    nodes = [...next.values()].sort(
      (a, b) => compareIds(a.createdAt, b.createdAt) || compareIds(a.id, b.id),
    );
  }
  if (removed.size || delta.deleteEdgeIds.length || delta.upsertEdges.length) {
    const next = new Map(
      edges
        .filter((edge) => !removed.has(edge.sourceNodeId) && !removed.has(edge.targetNodeId))
        .map((edge) => [edge.id, edge]),
    );
    for (const id of delta.deleteEdgeIds) next.delete(id);
    for (const edge of delta.upsertEdges) next.set(edge.id, edge);
    edges = [...next.values()].sort((a, b) => compareIds(a.id, b.id));
  }
  return {
    ...snapshot,
    board: delta.board,
    revision: delta.revision,
    nodes,
    edges,
  };
}

type BoardEvent =
  | Extract<CanvasStreamEvent, { type: "deleted" }>
  | {
      type: "snapshot";
      snapshot: CanvasSnapshot;
      focus?: Pick<Extract<CanvasStreamEvent, { type: "focus" }>, "nodeIds" | "focusId">;
    };
function subscribeBoard(input: CanvasSubscribeInput) {
  return Stream.suspend(() => {
    let gap = false;
    return Stream.suspend(() => {
      let current: CanvasSnapshot | undefined;
      let lastFocus: Extract<BoardEvent, { type: "snapshot" }>["focus"];
      gap = false;
      return subscribe(WS_METHODS.canvasSubscribe, input).pipe(
        Stream.map((event): BoardEvent | undefined => {
          if (event.type === "deleted") return event;
          if (event.type === "focus") {
            lastFocus = { nodeIds: event.nodeIds, focusId: event.focusId };
            return current && { type: "snapshot", snapshot: current, focus: lastFocus };
          }
          current =
            event.type === "snapshot"
              ? event.snapshot
              : current && applyCanvasDelta(current, event.delta);
          gap ||= current === undefined;
          return (
            current && {
              type: "snapshot",
              snapshot: current,
              ...(lastFocus && { focus: lastFocus }),
            }
          );
        }),
        Stream.takeWhile((event) => event !== undefined),
      );
    }).pipe(
      // Reopen the subscription on a gap. Its first snapshot replaces all queued changes.
      Stream.repeat(Schedule.while(Schedule.forever, () => gap)),
      Stream.catchTag("CanvasNotFoundError", () =>
        Stream.succeed({ type: "deleted" as const, canvasId: input.canvasId }),
      ),
    );
  });
}

/** @public Canvas graph and turn RPCs for canvas clients. */
export function createCanvasEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    listSessions: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:canvas:list-sessions",
      tag: WS_METHODS.canvasListSessions,
    }),
    importSession: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:canvas:import-session",
      tag: WS_METHODS.canvasImportSession,
    }),
    list: createEnvironmentSubscriptionAtomFamily(runtime, {
      label: "environment-data:canvas:list",
      subscribe: (input: CanvasListInput) =>
        subscribe(WS_METHODS.canvasSubscribeList, input).pipe(
          Stream.scan((): readonly CanvasBoard[] => [], applyCanvasBoardListEvent),
          Stream.drop(1),
          Stream.map((boards) => ({ boards })),
        ),
    }),
    board: createEnvironmentSubscriptionAtomFamily(runtime, {
      label: "environment-data:canvas:board",
      subscribe: subscribeBoard,
      completeWhen: (event) => event.type === "deleted",
    }),
    get: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:canvas:get",
      tag: WS_METHODS.canvasGet,
      staleTimeMs: 0,
    }),
    create: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:canvas:create",
      tag: WS_METHODS.canvasCreate,
    }),
    rename: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:canvas:rename",
      tag: WS_METHODS.canvasRename,
    }),
    remove: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:canvas:remove",
      tag: WS_METHODS.canvasDelete,
    }),
    saveGraph: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:canvas:save-graph",
      tag: WS_METHODS.canvasSaveGraph,
    }),
    runPrompt: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:canvas:run-prompt",
      tag: WS_METHODS.canvasRunPrompt,
    }),
    cancelRun: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:canvas:cancel-run",
      tag: WS_METHODS.canvasCancelRun,
    }),
    steerRun: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:canvas:steer-run",
      tag: WS_METHODS.canvasSteerRun,
    }),
    rollbackDiff: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:canvas:rollback-diff",
      tag: WS_METHODS.canvasRollbackDiff,
    }),
  };
}
