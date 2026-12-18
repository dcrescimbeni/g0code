import type { CanvasEdge, CanvasNode, CanvasNodeId } from "@t3tools/contracts";
import {
  bestCanvasHandles,
  CARD_WIDTH,
  isCanvasNodeVisible,
  type CanvasCardBox,
} from "@t3tools/shared/canvasGraph";

import { canvasEdgeHandles } from "./canvasGraph";

const COLUMN_GAP = 96;
const ROW_GAP = 64;
const SIBLING_GAP = 48;
const SIDECAR_GAP = 32;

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
  const attachSidecars = (allowDiffHost: boolean) => {
    for (const { sourceNodeId, targetNodeId, edgeKind } of edges) {
      if (edgeKind !== "spawn" || parents.get(targetNodeId)?.size !== 1) continue;
      const parent = owner.get(sourceNodeId)!;
      const artifact = cards.get(targetNodeId)!;
      const validHost = allowDiffHost
        ? parent.card.kind === "diff" && artifact.kind !== "diff"
        : parent.card.kind === "prompt" || parent.card.kind === "response";
      if (
        parent.card.id === sourceNodeId &&
        validHost &&
        (artifact.kind === "diff" || artifact.kind === "image" || artifact.kind === "file") &&
        owner.get(targetNodeId) !== parent
      ) {
        parent.sidecars.push(artifact);
        owner.set(targetNodeId, parent);
      }
    }
  };
  attachSidecars(false);
  attachSidecars(true);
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

const spanMid = (values: readonly number[]) => (Math.min(...values) + Math.max(...values)) / 2;
const minCenterDistance = (left: Unit, right: Unit) =>
  left.width - left.card.width / 2 + SIBLING_GAP + right.card.width / 2;

function packRow(row: readonly Unit[], targets: readonly (number | undefined)[]) {
  const offsets: number[] = [0];
  for (let i = 1; i < row.length; i++) {
    offsets.push(offsets[i - 1]! + minCenterDistance(row[i - 1]!, row[i]!));
  }
  type Block = { sum: number; weight: number; count: number };
  const blocks: Block[] = [];
  const blockMean = (block: Block) => (block.weight > 0 ? block.sum / block.weight : 0);
  for (let i = 0; i < row.length; i++) {
    const target = targets[i];
    blocks.push(
      target === undefined
        ? { sum: 0, weight: 0, count: 1 }
        : { sum: target - offsets[i]!, weight: 1, count: 1 },
    );
    while (blocks.length >= 2) {
      const right = blocks.at(-1)!;
      const left = blocks.at(-2)!;
      if (
        (left.weight === 0 && right.weight > 0) ||
        (left.weight > 0 && right.weight === 0) ||
        (left.weight > 0 && right.weight > 0 && blockMean(left) > blockMean(right))
      ) {
        left.sum += right.sum;
        left.weight += right.weight;
        left.count += right.count;
        blocks.pop();
      } else {
        break;
      }
    }
  }
  const centers: number[] = [];
  let index = 0;
  for (const block of blocks) {
    const z = blockMean(block);
    for (let k = 0; k < block.count; k++) {
      centers.push(z + offsets[index]!);
      index++;
    }
  }
  return centers;
}

function orderRow(row: readonly Unit[], parentTarget: (unit: Unit) => number | undefined) {
  const anchored: { unit: Unit; target: number }[] = [];
  const floating: Unit[] = [];
  for (const unit of row) {
    const target = parentTarget(unit);
    if (target === undefined) floating.push(unit);
    else anchored.push({ unit, target });
  }
  anchored.sort((a, b) => a.target - b.target || horizontalOrder(a.unit, b.unit));
  if (!floating.length) return anchored.map((entry) => entry.unit);
  if (!anchored.length) return floating.sort(horizontalOrder);
  const buckets: Unit[][] = Array.from({ length: anchored.length + 1 }, () => []);
  for (const unit of floating.sort(horizontalOrder)) {
    let slot = 0;
    for (const { unit: other } of anchored) {
      if (horizontalOrder(other, unit) < 0) slot++;
    }
    buckets[slot]!.push(unit);
  }
  const ordered: Unit[] = [];
  for (let i = 0; i < anchored.length; i++) {
    ordered.push(...buckets[i]!, anchored[i]!.unit);
  }
  ordered.push(...buckets[anchored.length]!);
  return ordered;
}

function arrange(units: Unit[], x: number, y: number) {
  const { columns, loose } = workstreams(units);
  const boxes = new Map<CanvasNodeId, CanvasCardBox>();
  for (const column of columns) rankColumn(column);
  const isContextInput = (unit: Unit) =>
    unit.parents.size === 0 && unit.card.kind !== "prompt" && unit.card.kind !== "response";
  const forwardParents = (unit: Unit) => [...unit.parents].filter((p) => p.rank < unit.rank);
  const forwardChildren = (unit: Unit) => [...unit.children].filter((c) => c.rank > unit.rank);
  const spineParents = (unit: Unit) => {
    const parents = forwardParents(unit);
    const spine = parents.filter((p) => !isContextInput(p));
    return spine.length ? spine : parents;
  };
  const isSideAttachment = (unit: Unit) => {
    if (!isContextInput(unit)) return false;
    const children = forwardChildren(unit);
    return (
      children.length > 0 &&
      children.every((child) => forwardParents(child).some((parent) => !isContextInput(parent)))
    );
  };

  for (const column of columns) {
    const rawRows: Unit[][] = [];
    for (const unit of column) (rawRows[unit.rank] ??= []).push(unit);
    const rows = rawRows.filter(Boolean);
    const centers = new Map<Unit, number>();
    const orderedRows: Unit[][] = [];
    const parentTarget = (unit: Unit) => {
      const parents = spineParents(unit);
      return parents.length ? spanMid(parents.map((p) => centers.get(p)!)) : undefined;
    };
    for (const rawRow of rows) {
      const row = orderRow(rawRow, parentTarget);
      orderedRows.push(row);
      const packed = packRow(row, row.map(parentTarget));
      for (const [i, unit] of row.entries()) centers.set(unit, packed[i]!);
    }
    for (let r = orderedRows.length - 1; r >= 0; r--) {
      const row = orderedRows[r]!;
      const targets = row.map((unit) => {
        if (isSideAttachment(unit)) return undefined;
        const children = forwardChildren(unit);
        return children.length ? spanMid(children.map((c) => centers.get(c)!)) : centers.get(unit)!;
      });
      const packed = packRow(row, targets);
      for (const [i, unit] of row.entries()) centers.set(unit, packed[i]!);
    }
    let minLeft = Infinity;
    for (const unit of column) {
      minLeft = Math.min(minLeft, centers.get(unit)! - unit.card.width / 2);
    }
    const shift = x - minLeft;
    let maxRight = x;
    let top = y;
    for (const row of orderedRows) {
      let height = 0;
      for (const unit of row) {
        const { card } = unit;
        const left = centers.get(unit)! - card.width / 2 + shift;
        boxes.set(card.id, { ...card, x: left, y: top });
        maxRight = Math.max(maxRight, left + card.width);
        let sideY = top;
        for (const sidecar of unit.sidecars) {
          const sideX = left + card.width + SIDECAR_GAP;
          boxes.set(sidecar.id, { ...sidecar, x: sideX, y: sideY });
          maxRight = Math.max(maxRight, sideX + sidecar.width);
          sideY += sidecar.height + SIDECAR_GAP;
        }
        height = Math.max(height, unit.height);
      }
      top += height + ROW_GAP;
    }
    x = maxRight + COLUMN_GAP;
  }

  if (loose.length) {
    const rawRows: Unit[][] = [];
    for (const unit of loose) (rawRows[unit.rank] ??= []).push(unit);
    let top = y;
    for (const row of rawRows.filter(Boolean)) {
      let left = x;
      let height = 0;
      for (const unit of row) {
        const { card } = unit;
        boxes.set(card.id, { ...card, x: left, y: top });
        left += unit.width + SIBLING_GAP;
        height = Math.max(height, unit.height);
      }
      top += height + ROW_GAP;
    }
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
