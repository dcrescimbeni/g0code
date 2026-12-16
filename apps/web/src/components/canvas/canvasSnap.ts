import type { Rect, XYPosition } from "@xyflow/react";

type Card = Rect & { id: string };
export type SnapGuide = { x1: number; y1: number; x2: number; y2: number };

const anchors = [0, 0.5, 1];
const threshold = 8;

export function snapCard(card: Card, position: XYPosition, cards: readonly Card[]) {
  function nearest(axis: "x" | "y", size: "width" | "height") {
    let best;
    for (const other of cards) {
      if (other.id === card.id) continue;
      for (const anchor of anchors) {
        const line = other[axis] + anchor * other[size];
        const value = line - anchor * card[size];
        const distance = Math.abs(position[axis] - value);
        if (distance <= threshold && (!best || distance < best.distance)) {
          best = { other, value, distance, line };
        }
      }
    }
    return best;
  }
  const vertical = nearest("x", "width");
  const horizontal = nearest("y", "height");
  const x = vertical?.value ?? position.x;
  const y = horizontal?.value ?? position.y;
  const guides: SnapGuide[] = [];
  if (vertical) {
    const { other, line } = vertical;
    guides.push({
      x1: line,
      x2: line,
      y1: Math.min(y, other.y),
      y2: Math.max(y + card.height, other.y + other.height),
    });
  }
  if (horizontal) {
    const { other, line } = horizontal;
    guides.push({
      y1: line,
      y2: line,
      x1: Math.min(x, other.x),
      x2: Math.max(x + card.width, other.x + other.width),
    });
  }
  return { position: { x, y }, guides };
}
