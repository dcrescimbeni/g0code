import {
  CanvasEdgeId,
  CanvasNodeId,
  type CanvasEdge,
  type CanvasId,
  type CanvasNode,
  type CanvasSliceSelector,
  type OrchestrationV2ThreadProjection,
  type ProjectId,
} from "@t3tools/contracts";

import { randomUUID } from "~/lib/utils";

export type CanvasSlice = {
  nodeId: CanvasNodeId;
  selector: CanvasSliceSelector;
  label: string;
};

export const wholeCard = { kind: "whole_card" } as const;
export const CARD_WIDTH = 384;
export const CARD_SIZE_LIMITS: Record<
  CanvasNode["kind"],
  { readonly minWidth: number; readonly minHeight: number }
> = {
  prompt: { minWidth: 300, minHeight: 176 },
  note: { minWidth: 280, minHeight: 160 },
  response: { minWidth: 280, minHeight: 160 },
  diff: { minWidth: 300, minHeight: 180 },
  image: { minWidth: 220, minHeight: 160 },
  zettel: { minWidth: 280, minHeight: 160 },
};
export const CANVAS_SLICE_DRAG_TYPE = "application/x-t3-canvas-slice";

export function canvasNoteSourceUrl(value: string | undefined) {
  if (!value || !URL.canParse(value)) return undefined;
  const url = new URL(value);
  return url.protocol === "https:" || url.protocol === "http:" ? url : undefined;
}

export function makeCanvasNode(
  canvasId: CanvasId,
  kind: CanvasNode["kind"],
  position: CanvasNode["position"],
): CanvasNode {
  const now = new Date().toISOString();
  return {
    id: CanvasNodeId.make(randomUUID()),
    canvasId,
    kind,
    position,
    createdAt: now,
    updatedAt: now,
  };
}

export function makeContextEdge(
  prompt: CanvasNode,
  sourceNodeId: CanvasNodeId,
  selector: CanvasSliceSelector,
): CanvasEdge {
  return {
    id: CanvasEdgeId.make(randomUUID()),
    canvasId: prompt.canvasId,
    sourceNodeId,
    targetNodeId: prompt.id,
    edgeKind: "context",
    selector,
  };
}

export function bundleCanvasSlices(prompt: CanvasNode, slices: readonly CanvasSlice[]) {
  const bySource = new Map<CanvasNodeId, CanvasSliceSelector[]>();
  for (const { nodeId, selector } of slices) {
    const selectors = bySource.get(nodeId);
    if (selectors) selectors.push(selector);
    else bySource.set(nodeId, [selector]);
  }

  return [...bySource].flatMap(([nodeId, selectors]) => {
    if (selectors.some((selector) => selector.kind === "whole_card")) {
      return [makeContextEdge(prompt, nodeId, wholeCard)];
    }
    const blockIds = new Set<string>();
    const filePaths = new Set<string>();
    const other = selectors.filter((selector) => {
      if (selector.kind === "markdown_blocks") {
        for (const id of selector.blockIds) blockIds.add(id);
        return false;
      }
      if (selector.kind === "diff_files") {
        for (const path of selector.filePaths) filePaths.add(path);
        return false;
      }
      return true;
    });
    // The wire format represents individual spans separately. A full block already includes its spans.
    const scoped = other.filter(
      (selector) => selector.kind !== "markdown_span" || !blockIds.has(selector.blockId),
    );
    if (blockIds.size > 0) scoped.unshift({ kind: "markdown_blocks", blockIds: [...blockIds] });
    if (filePaths.size > 0) scoped.unshift({ kind: "diff_files", filePaths: [...filePaths] });
    return scoped.map((selector) => makeContextEdge(prompt, nodeId, selector));
  });
}

export function hotResumeSource(
  incoming: readonly CanvasEdge[],
  nodes: ReadonlyMap<CanvasNodeId, CanvasNode>,
) {
  if (incoming.length !== 1) return undefined;
  const edge = incoming[0];
  if (!edge) return undefined;
  const source = nodes.get(edge.sourceNodeId);
  if (!source?.backingThreadId || source.runStatus === "running") return undefined;
  const kind = edge.selector?.kind ?? "whole_card";
  if (
    (source.kind === "diff" &&
      (kind === "whole_card" || kind === "diff_files" || kind === "diff_lines")) ||
    (source.kind === "response" && kind === "whole_card" && !source.nativeRefConsumed)
  ) {
    return source;
  }
  return undefined;
}

export function canResumeCanvasThread(
  source: CanvasNode | undefined,
  projection: OrchestrationV2ThreadProjection | undefined,
  projectId: ProjectId,
) {
  const thread = projection?.thread;
  return Boolean(
    source?.backingThreadId &&
    thread &&
    thread.projectId === projectId &&
    thread.deletedAt === null &&
    thread.archivedAt === null &&
    (source.latestRunId === undefined ||
      projection.runs.findLast(({ status }) => status !== "rolled_back")?.id ===
        source.latestRunId),
  );
}

export function placeCanvasCard(
  start: CanvasNode["position"],
  occupied: readonly { x: number; y: number; width: number; height: number }[],
  direction: "right" | "down" = "right",
) {
  const gap = 48;
  let { x, y } = start;
  for (const box of occupied.toSorted((a, b) => (direction === "right" ? a.x - b.x : a.y - b.y))) {
    if (y >= box.y + box.height + gap || y + 360 + gap <= box.y) continue;
    if (x >= box.x + box.width + gap || x + CARD_WIDTH + gap <= box.x) continue;
    if (direction === "right") x = box.x + box.width + gap;
    else y = box.y + box.height + gap;
  }
  return { x, y };
}
