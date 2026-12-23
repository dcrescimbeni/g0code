import {
  CanvasEdgeId,
  CanvasNodeId,
  type CanvasEdge,
  type CanvasId,
  type CanvasNode,
  type CanvasSliceSelector,
} from "@t3tools/contracts";
import {
  bestCanvasHandles,
  placeCanvasCard,
  CARD_WIDTH,
  type CanvasCardBox,
  type CanvasHandleSide,
} from "@t3tools/shared/canvasGraph";

import { randomUUID } from "~/lib/utils";

export type CanvasEdgeHandles = {
  readonly sourceHandle?: CanvasHandleSide;
  readonly targetHandle?: CanvasHandleSide;
};

export { canvasEdgeHandles } from "@t3tools/shared/canvasGraph";

export const DEFAULT_PROMPT_HEIGHT = 240;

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
  file: { minWidth: 260, minHeight: 160 },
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
  handles?: CanvasEdgeHandles,
): CanvasEdge {
  return {
    id: CanvasEdgeId.make(randomUUID()),
    canvasId: prompt.canvasId,
    sourceNodeId,
    targetNodeId: prompt.id,
    ...(handles?.sourceHandle !== undefined && { sourceHandle: handles.sourceHandle }),
    ...(handles?.targetHandle !== undefined && { targetHandle: handles.targetHandle }),
    edgeKind: "context",
    selector,
  };
}

export function canSupplyCanvasContext(card: CanvasNode) {
  return (
    card.kind !== "prompt" &&
    (card.kind !== "image" || !!card.imageAttachmentId) &&
    (card.kind !== "file" || !!card.fileAttachmentId)
  );
}

export function placeCanvasGroupPrompt(
  group: readonly CanvasCardBox[],
  occupied: readonly CanvasCardBox[],
) {
  const gap = 48;
  const x = Math.max(...group.map((box) => box.x + box.width)) + gap;
  const top = Math.min(...group.map((box) => box.y));
  const bottom = Math.max(...group.map((box) => box.y + box.height));
  const center = (top + bottom - DEFAULT_PROMPT_HEIGHT) / 2;
  const obstacles = occupied.filter((box) => box.x + box.width + gap > x);
  const at = (y: number) => placeCanvasCard({ x, y }, obstacles, DEFAULT_PROMPT_HEIGHT);
  let best = at(center);
  let distance = best.x - x;
  // The nearest opening is on the center line or just above or below an obstacle.
  for (const box of obstacles) {
    for (const y of [box.y - gap - DEFAULT_PROMPT_HEIGHT, box.y + box.height + gap]) {
      if (Math.abs(y - center) >= distance) continue;
      const candidate = at(y);
      const delta = Math.hypot(candidate.x - x, y - center);
      if (delta < distance) {
        distance = delta;
        best = candidate;
      }
    }
  }
  return best;
}

export function centeredCardPosition(
  center: CanvasNode["position"],
  occupied: readonly CanvasNode["position"][],
  height = DEFAULT_PROMPT_HEIGHT,
): CanvasNode["position"] {
  const step = 28;
  let x = center.x - CARD_WIDTH / 2;
  let y = center.y - height / 2;
  while (occupied.some((pos) => Math.abs(pos.x - x) < step / 2 && Math.abs(pos.y - y) < step / 2)) {
    x += step;
    y += step;
  }
  return { x, y };
}

export function promptPositionAtDrop(
  drop: CanvasNode["position"],
  sourceBox: CanvasCardBox | undefined,
): CanvasNode["position"] {
  if (!sourceBox) return { x: drop.x - CARD_WIDTH / 2, y: drop.y };
  const { targetHandle } = bestCanvasHandles(sourceBox, {
    x: drop.x,
    y: drop.y,
    width: 0,
    height: 0,
  });
  switch (targetHandle) {
    case "left":
      return { x: drop.x, y: drop.y - DEFAULT_PROMPT_HEIGHT / 2 };
    case "right":
      return { x: drop.x - CARD_WIDTH, y: drop.y - DEFAULT_PROMPT_HEIGHT / 2 };
    case "bottom":
      return { x: drop.x - CARD_WIDTH / 2, y: drop.y - DEFAULT_PROMPT_HEIGHT };
    case "top":
      return { x: drop.x - CARD_WIDTH / 2, y: drop.y };
  }
}

export function bundleCanvasSlices(
  prompt: CanvasNode,
  slices: readonly CanvasSlice[],
  handlesForSource?: (sourceNodeId: CanvasNodeId) => CanvasEdgeHandles | undefined,
) {
  const bySource = new Map<CanvasNodeId, CanvasSliceSelector[]>();
  for (const { nodeId, selector } of slices) {
    const selectors = bySource.get(nodeId);
    if (selectors) selectors.push(selector);
    else bySource.set(nodeId, [selector]);
  }

  return [...bySource].flatMap(([nodeId, selectors]) => {
    const handles = handlesForSource?.(nodeId);
    if (selectors.some((selector) => selector.kind === "whole_card")) {
      return [makeContextEdge(prompt, nodeId, wholeCard, handles)];
    }
    const blockIds = new Set<string>();
    const filePaths = new Set<string>();
    const scoped = selectors.filter((selector) => {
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
    if (blockIds.size > 0) scoped.unshift({ kind: "markdown_blocks", blockIds: [...blockIds] });
    if (filePaths.size > 0) scoped.unshift({ kind: "diff_files", filePaths: [...filePaths] });
    return scoped.map((selector) => makeContextEdge(prompt, nodeId, selector, handles));
  });
}

export function annotationDraft(
  source: CanvasNode | undefined,
  nodes: ReadonlyMap<CanvasNodeId, CanvasNode>,
  outgoing: ReadonlyMap<CanvasNodeId, readonly CanvasEdge[]>,
  outputs: ReadonlyMap<CanvasNodeId, readonly CanvasEdge[]>,
) {
  const draft = (node: CanvasNode | undefined) =>
    node?.kind === "prompt" && !node.tuckedIntoNodeId && !outputs.has(node.id);
  if (!source || draft(source)) return source;
  const children = new Set((outgoing.get(source.id) ?? []).map((edge) => edge.targetNodeId));
  const candidates = Array.from(children, (id) => nodes.get(id)).filter(draft);
  return candidates.length === 1 ? candidates[0] : undefined;
}
