import {
  WS_METHODS,
  type CanvasSnapshot,
  type CanvasDelta,
  type CanvasStreamEvent,
  type CanvasSubscribeInput,
  type EnvironmentId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Schedule from "effect/Schedule";
import { subscribe } from "../rpc/client.ts";
import { Atom, AtomRegistry } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentSubscriptionAtomFamily,
} from "./runtime.ts";

const compareIds = (a: string, b: string) => (a === b ? 0 : a < b ? -1 : 1);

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
    ...(delta.brief && { brief: delta.brief }),
    board: delta.board,
    revision: delta.revision,
    nodes,
    edges,
  };
}

function subscribeBoard(input: CanvasSubscribeInput) {
  return Stream.suspend(() => {
    let gap = false;
    return Stream.suspend(() => {
      let current: CanvasSnapshot | undefined;
      gap = false;
      return subscribe(WS_METHODS.canvasSubscribe, input).pipe(
        Stream.map((event): Exclude<CanvasStreamEvent, { type: "delta" }> | undefined => {
          if (event.type === "deleted") return event;
          current =
            event.type === "snapshot"
              ? event.snapshot
              : current && applyCanvasDelta(current, event.delta);
          gap ||= current === undefined;
          return current && { type: "snapshot", snapshot: current };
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
  const revision = Atom.family((_environmentId: EnvironmentId) => Atom.make(0));
  const refresh = (
    { environmentId }: { readonly environmentId: EnvironmentId },
    registry: AtomRegistry.AtomRegistry,
  ) => Effect.sync(() => registry.update(revision(environmentId), (value) => value + 1));

  const refreshTrigger = ({ environmentId }: { readonly environmentId: EnvironmentId }) =>
    revision(environmentId);

  return {
    listSessions: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:canvas:list-sessions",
      tag: WS_METHODS.canvasListSessions,
    }),
    importSession: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:canvas:import-session",
      tag: WS_METHODS.canvasImportSession,
    }),
    list: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:canvas:list",
      tag: WS_METHODS.canvasList,
      staleTimeMs: 0,
      refreshTrigger,
    }),
    board: createEnvironmentSubscriptionAtomFamily(runtime, {
      label: "environment-data:canvas:board",
      subscribe: (input: CanvasSubscribeInput, environmentId) => {
        let previous: CanvasSnapshot["board"] | undefined;
        return subscribeBoard(input).pipe(
          Stream.tap((event) => {
            const board = event.type === "snapshot" ? event.snapshot.board : undefined;
            const changed =
              board?.title !== previous?.title || board?.nodeCount !== previous?.nodeCount;
            previous = board;
            return changed || !board
              ? Effect.flatMap(AtomRegistry.AtomRegistry, (registry) =>
                  refresh({ environmentId }, registry),
                )
              : Effect.void;
          }),
        );
      },
      completeWhen: (event) => event.type === "deleted",
    }),
    get: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:canvas:get",
      tag: WS_METHODS.canvasGet,
      refreshTrigger,
    }),
    create: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:canvas:create",
      tag: WS_METHODS.canvasCreate,
      onSuccess: refresh,
    }),
    rename: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:canvas:rename",
      tag: WS_METHODS.canvasRename,
      onSuccess: refresh,
    }),
    remove: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:canvas:remove",
      tag: WS_METHODS.canvasDelete,
      onSuccess: refresh,
    }),
    saveGraph: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:canvas:save-graph",
      tag: WS_METHODS.canvasSaveGraph,
      onSuccess: (target, registry) =>
        target.input.createNodes?.length || target.input.deleteNodeIds?.length
          ? refresh(target, registry)
          : Effect.void,
    }),
    updateBrief: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:canvas:update-brief",
      tag: WS_METHODS.canvasUpdateBrief,
    }),
    runPrompt: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:canvas:run-prompt",
      tag: WS_METHODS.canvasRunPrompt,
    }),
    cancelRun: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:canvas:cancel-run",
      tag: WS_METHODS.canvasCancelRun,
    }),
    rollbackDiff: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:canvas:rollback-diff",
      tag: WS_METHODS.canvasRollbackDiff,
    }),
    collapseToZettel: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:canvas:collapse-to-zettel",
      tag: WS_METHODS.canvasCollapseToZettel,
    }),
    expandZettel: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:canvas:expand-zettel",
      tag: WS_METHODS.canvasExpandZettel,
    }),
  };
}
