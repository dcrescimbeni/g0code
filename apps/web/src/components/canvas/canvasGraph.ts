import {
  CanvasEdgeId,
  CanvasNodeId,
  type CanvasEdge,
  type CanvasId,
  type CanvasNode,
  type CanvasSliceSelector,
} from "@t3tools/contracts";

import { randomUUID } from "~/lib/utils";

export type CanvasSlice = {
  nodeId: CanvasNodeId;
  selector: CanvasSliceSelector;
  label: string;
};

export const wholeCard = { kind: "whole_card" } as const;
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

export function annotationDraft(
  source: CanvasNode | undefined,
  nodes: ReadonlyMap<CanvasNodeId, CanvasNode>,
  outgoing: ReadonlyMap<CanvasNodeId, readonly CanvasEdge[]>,
  outputs: ReadonlyMap<CanvasNodeId, readonly CanvasEdge[]>,
) {
  const draft = (node: CanvasNode | undefined) =>
    node?.kind === "prompt" && !node.collapsed && !node.tuckedIntoNodeId && !outputs.has(node.id);
  if (!source || draft(source)) return source;
  const children = new Set((outgoing.get(source.id) ?? []).map((edge) => edge.targetNodeId));
  const candidates = Array.from(children, (id) => nodes.get(id)).filter(draft);
  return candidates.length === 1 ? candidates[0] : undefined;
}
