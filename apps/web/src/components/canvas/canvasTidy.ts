import type { CanvasEdge, CanvasNode, CanvasNodeId } from "@t3tools/contracts";
import {
  bestCanvasHandles,
  CARD_WIDTH,
  isCanvasNodeVisible,
  type CanvasCardBox,
} from "@t3tools/shared/canvasGraph";

import { canvasEdgeHandles } from "./canvasGraph";

const COLUMN_GAP = 136;
const ROW_GAP = 88;
const SIBLING_GAP = 72;
const SIDECAR_GAP = 48;

type Card = CanvasCardBox & Pick<CanvasNode, "id" | "kind">;
type Unit = {
  card: Card;
  sidecars: Card[];
  width: number;
  height: number;
  parents: Set<Unit>;
  children: Set<Unit>;
  rank: number;
};

const readingOrder = (a: Card, b: Card) => a.y - b.y || a.x - b.x;
const horizontalOrder = (a: Unit, b: Unit) => a.card.x - b.card.x || a.card.y - b.card.y;

function groupCards(cards: Map<CanvasNodeId, Card>, edges: readonly CanvasEdge[]) {
  const parents = new Map<CanvasNodeId, Set<CanvasNodeId>>();
  for (const { sourceNodeId, targetNodeId } of edges) {
    const sources = parents.get(targetNodeId) ?? new Set();
    sources.add(sourceNodeId);
    parents.set(targetNodeId, sources);
  }
  const owner = new Map<CanvasNodeId, Unit>();
  for (const card of cards.values()) {
    owner.set(card.id, {
      card,
      sidecars: [],
      width: card.width,
      height: card.height,
      parents: new Set(),
      children: new Set(),
      rank: 0,
    });
  }
  for (const { sourceNodeId, targetNodeId, edgeKind } of edges) {
    if (edgeKind !== "spawn" || parents.get(targetNodeId)?.size !== 1) continue;
    const parent = owner.get(sourceNodeId)!;
    const artifact = cards.get(targetNodeId)!;
    if (
      parent.card.id === sourceNodeId &&
      (parent.card.kind === "prompt" || parent.card.kind === "response") &&
      (artifact.kind === "diff" || artifact.kind === "image" || artifact.kind === "file") &&
      owner.get(targetNodeId) !== parent
    ) {
      parent.sidecars.push(artifact);
      owner.set(targetNodeId, parent);
    }
  }
  for (const { sourceNodeId, targetNodeId } of edges) {
    const from = owner.get(sourceNodeId)!;
    const to = owner.get(targetNodeId)!;
    if (from === to) continue;
    from.children.add(to);
    to.parents.add(from);
  }
  const units = [...new Set(owner.values())];
  for (const unit of units) {
    let height = 0;
    for (const sidecar of unit.sidecars.sort(readingOrder)) {
      unit.width = Math.max(unit.width, unit.card.width + SIDECAR_GAP + sidecar.width);
      height += (height ? SIDECAR_GAP : 0) + sidecar.height;
    }
    unit.height = Math.max(unit.height, height);
  }
  return { units, owner };
}

function workstreams(units: Unit[]) {
  const remaining = new Set(units);
  const columns: Unit[][] = [];
  const loose: Unit[] = [];
  const left = (unit: Unit) => unit.sidecars.reduce((x, card) => Math.min(x, card.x), unit.card.x);
  for (const unit of units.sort((a, b) => left(a) - left(b) || a.card.y - b.card.y)) {
    if (!remaining.delete(unit)) continue;
    if (!unit.children.size && !unit.parents.size && !unit.sidecars.length) {
      loose.push(unit);
      continue;
    }
    const column = [unit];
    for (const current of column) {
      for (const neighbor of [...current.children, ...current.parents]) {
        if (remaining.delete(neighbor)) column.push(neighbor);
      }
    }
    columns.push(column);
  }
  loose.sort((a, b) => readingOrder(a.card, b.card));
  if (!columns.length) {
    const size = Math.ceil(Math.sqrt(loose.length));
    for (const [index, unit] of loose.entries()) unit.rank = Math.floor(index / size);
  } else {
    for (const [index, unit] of loose.entries()) unit.rank = index;
  }
  return { columns, loose };
}

function rankColumn(column: Unit[]) {
  // Reverse DFS finish order is topological apart from cycle back-edges.
  const seen = new Set<Unit>();
  const finished: Unit[] = [];
  for (const root of column.sort(
    (a, b) => a.parents.size - b.parents.size || readingOrder(a.card, b.card),
  )) {
    if (seen.has(root)) continue;
    const stack = [{ unit: root, exiting: false }];
    while (stack.length) {
      const { unit, exiting } = stack.pop()!;
      if (exiting) {
        finished.push(unit);
        continue;
      }
      if (seen.has(unit)) continue;
      seen.add(unit);
      stack.push({ unit, exiting: true });
      for (const child of unit.children) stack.push({ unit: child, exiting: false });
    }
  }
  for (const unit of finished.reverse()) {
    seen.delete(unit);
    for (const child of unit.children) {
      if (seen.has(child)) child.rank = Math.max(child.rank, unit.rank + 1);
    }
  }
  for (const unit of column) {
    if (unit.parents.size || !unit.children.size) continue;
    let minChild = Infinity;
    for (const child of unit.children) {
      if (child.rank > unit.rank) minChild = Math.min(minChild, child.rank);
    }
    if (minChild < Infinity) unit.rank = minChild - 1;
  }
}

function arrange(units: Unit[], x: number, y: number) {
  const { columns, loose } = workstreams(units);
  const boxes = new Map<CanvasNodeId, CanvasCardBox>();
  for (const column of columns) rankColumn(column);
  if (loose.length) columns.push(loose);
  for (const column of columns) {
    const rows: Unit[][] = [];
    for (const unit of column) (rows[unit.rank] ??= []).push(unit);
    const widths = rows.map((row) => row.reduce((w, u) => w + u.width + SIBLING_GAP, -SIBLING_GAP));
    const width = widths.reduce((a, b) => Math.max(a, b), 0);
    let top = y;
    for (const [index, row] of rows.entries()) {
      if (column !== loose) row.sort(horizontalOrder);
      let left = x + (width - widths[index]!) / 2;
      let height = 0;
      for (const unit of row) {
        const { card } = unit;
        boxes.set(card.id, { ...card, x: left, y: top });
        let sideY = top;
        for (const sidecar of unit.sidecars) {
          boxes.set(sidecar.id, { ...sidecar, x: left + card.width + SIDECAR_GAP, y: sideY });
          sideY += sidecar.height + SIDECAR_GAP;
        }
        left += unit.width + SIBLING_GAP;
        height = Math.max(height, unit.height);
      }
      top += height + ROW_GAP;
    }
    x += width + COLUMN_GAP;
  }
  return boxes;
}

export function tidyCanvas(
  nodes: readonly CanvasNode[],
  measured: readonly (CanvasCardBox & { id: string })[],
  edges: readonly CanvasEdge[],
  selectedNodeIds?: ReadonlySet<string>,
) {
  const visible = nodes.filter(isCanvasNodeVisible);
  const selection = visible.filter((node) => selectedNodeIds?.has(node.id));
  const scope = selection.length >= 2 ? selection : visible;
  if (scope.length < 2) return;
  const measurements = new Map(measured.map((box) => [box.id, box]));
  const cards = new Map<CanvasNodeId, Card>();
  let x = Infinity;
  let y = Infinity;
  for (const node of scope) {
    const box = measurements.get(node.id);
    const card = {
      id: node.id,
      kind: node.kind,
      x: box?.x ?? node.position.x,
      y: box?.y ?? node.position.y,
      width: box?.width || node.width || CARD_WIDTH,
      height: box?.height || node.height || 360,
    };
    cards.set(node.id, card);
    x = Math.min(x, card.x);
    y = Math.min(y, card.y);
  }
  const wires = edges.filter(
    (edge) =>
      edge.edgeKind !== "changes" && cards.has(edge.sourceNodeId) && cards.has(edge.targetNodeId),
  );
  const { units, owner } = groupCards(cards, wires);
  const boxes = arrange(units, x, y);
  const layout = [];
  const previous = [];
  for (const [id, position] of boxes) {
    const card = cards.get(id)!;
    if (Math.abs(position.x - card.x) <= 1 && Math.abs(position.y - card.y) <= 1) continue;
    layout.push({ id, position: { x: position.x, y: position.y } });
    previous.push({ id, position: { x: card.x, y: card.y } });
  }
  const upsertEdges: CanvasEdge[] = [];
  const originalEdges: CanvasEdge[] = [];
  for (const edge of wires) {
    const source = boxes.get(edge.sourceNodeId)!;
    const target = boxes.get(edge.targetNodeId)!;
    const sidecar =
      edge.edgeKind === "spawn" &&
      owner.get(edge.targetNodeId)?.card.id === edge.sourceNodeId &&
      edge.sourceNodeId !== edge.targetNodeId;
    const { sourceHandle, targetHandle } = canvasEdgeHandles(
      edge,
      cards.get(edge.targetNodeId)?.kind,
    );
    const handles = sidecar
      ? { sourceHandle: "right", targetHandle: "left" }
      : source.y + source.height <= target.y
        ? { sourceHandle: "bottom", targetHandle: "top" }
        : bestCanvasHandles(source, target);
    if (handles.sourceHandle === sourceHandle && handles.targetHandle === targetHandle) continue;
    upsertEdges.push({ ...edge, ...handles });
    originalEdges.push({ ...edge, sourceHandle, targetHandle });
  }
  if (!layout.length && !upsertEdges.length) return;
  return {
    count: scope.length,
    changes: { layout, ...(upsertEdges.length && { upsertEdges }) },
    undo: { layout: previous, ...(originalEdges.length && { upsertEdges: originalEdges }) },
  };
}
