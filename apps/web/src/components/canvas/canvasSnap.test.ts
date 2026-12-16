import { describe, expect, it } from "vite-plus/test";
import { snapCard } from "./canvasSnap";

const card = { id: "moving", x: 0, y: 0, width: 100, height: 80 };
const target = { id: "target", x: 300, y: 200, width: 180, height: 120 };

describe("snapCard", () => {
  it("aligns corresponding anchors even for different card sizes", () => {
    for (const position of [
      { x: 300, y: 200 },
      { x: 340, y: 220 },
      { x: 380, y: 240 },
    ]) {
      expect(snapCard(card, { x: position.x - 6, y: position.y + 7 }, [target]).position).toEqual(
        position,
      );
    }
  });
  it("chooses the nearest target per axis and spans both final rectangles", () => {
    const other = { ...card, id: "other", x: 305, y: 500 };
    expect(snapCard(card, { x: 304, y: 222 }, [target, other])).toEqual({
      position: { x: 305, y: 220 },
      guides: [
        { x1: 305, x2: 305, y1: 220, y2: 580 },
        { x1: 300, x2: 480, y1: 260, y2: 260 },
      ],
    });
  });
  it("ignores the original card and leaves distant axes free", () => {
    expect(snapCard(card, { x: 2, y: 3 }, [card, target])).toEqual({
      position: { x: 2, y: 3 },
      guides: [],
    });
    expect(snapCard(card, { x: 291, y: 208 }, [target]).position).toEqual({ x: 291, y: 200 });
  });
});
