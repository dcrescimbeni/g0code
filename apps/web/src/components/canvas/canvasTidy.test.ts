import { CanvasId, type CanvasNode, type CanvasEdge } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import { makeCanvasNode, makeContextEdge, wholeCard } from "./canvasGraph";
import { tidyCanvas } from "./canvasTidy";

const board = CanvasId.make("board");
function card(kind: CanvasNode["kind"], x = 0, y = 0, width = 300, height = 180) {
  return { ...makeCanvasNode(board, kind, { x, y }), width, height };
}
function wire(from: CanvasNode, to: CanvasNode, edgeKind: CanvasEdge["edgeKind"] = "context") {
  return { ...makeContextEdge(to, from.id, wholeCard), edgeKind };
}

function arrange(nodes: ReturnType<typeof card>[], edges: CanvasEdge[]) {
  const plan = tidyCanvas(nodes, [], edges)!;
  const positions = new Map(plan.changes.layout.map(({ id, position }) => [id, position]));
  const at = (node: CanvasNode) => positions.get(node.id) ?? node.position;
  for (const [index, a] of nodes.entries()) {
    for (const b of nodes.slice(index + 1)) {
      expect(
        at(a).x + a.width <= at(b).x ||
          at(b).x + b.width <= at(a).x ||
          at(a).y + a.height <= at(b).y ||
          at(b).y + b.height <= at(a).y,
      ).toBe(true);
    }
  }
  const after = nodes.map((node) => ({ ...node, position: at(node) }));
  const updated = edges.map(
    (edge) => plan.changes.upsertEdges?.find((item) => item.id === edge.id) ?? edge,
  );
  expect(tidyCanvas(after, [], updated)).toBeUndefined();
  return { at, ...plan };
}

describe("tidyCanvas", () => {
  it("keeps workstreams left to right and stacks loose cards after them", () => {
    const a = card("note", -400, 50);
    const b = card("note", -100, 60);
    const merge = card("prompt", 100);
    const other = card("prompt", 20);
    const response = card("response", 70);
    const first = card("image", -800, -50);
    const second = card("note", -900, 200);
    const { at } = arrange(
      [second, other, response, merge, b, first, a],
      [wire(a, merge), wire(b, merge), wire(other, response, "spawn")],
    );
    expect(at(a)).toEqual({ x: -900, y: -50 });
    expect(at(b).x).toBeGreaterThan(at(a).x);
    expect(at(merge).x).toBe((at(a).x + at(b).x) / 2);
    expect(at(merge).y).toBeGreaterThan(at(a).y);
    expect(at(other).y).toBe(at(a).y);
    expect(at(other).x).toBeGreaterThan(at(b).x);
    expect(at(first).x).toBeGreaterThan(at(other).x);
    expect(at(second).y).toBeGreaterThan(at(first).y);
  });

  it("reserves composite boxes for three branches, stacked artifacts, follow-ups and adjacent columns", () => {
    const root = card("note");
    const nodes = [root];
    const edges: CanvasEdge[] = [];
    const branches = [20, 0, 10].map((x) => {
      const prompt = card("prompt", x);
      const response = card("response", x, 0, 420, 850);
      const diff = card("diff", x, 60, 920, 500);
      const image = card("image", x, 10, 500, 650);
      const follow = card("prompt", x);
      nodes.push(prompt, response, diff, image, follow);
      edges.push(
        wire(root, prompt),
        wire(prompt, response, "spawn"),
        { ...wire(response, diff, "spawn"), sourceHandle: "top", targetHandle: "bottom" },
        wire(response, image, "spawn"),
        wire(diff, follow),
        wire(follow, diff, "changes"),
      );
      return { prompt, response, diff, image, follow };
    });
    const adjacent = card("prompt", 100);
    const child = card("response", 120);
    const { at, changes, undo } = arrange(
      [...nodes, adjacent, child],
      [...edges, wire(adjacent, child, "spawn")],
    );
    expect(changes.upsertEdges).toHaveLength(3);
    for (const edge of changes.upsertEdges!)
      expect(edge).toMatchObject({
        sourceHandle: "right",
        targetHandle: "left",
        edgeKind: "spawn",
      });
    for (const edge of undo.upsertEdges!)
      expect(edge).toMatchObject({ sourceHandle: "top", targetHandle: "bottom" });
    for (const { prompt, response, diff, image, follow } of branches) {
      expect(at(prompt).x + prompt.width / 2).toBe(at(response).x + response.width / 2);
      expect(at(follow).x + follow.width / 2).toBe(at(response).x + response.width / 2);
      expect(at(image).x).toBeGreaterThan(at(response).x);
      expect(at(image).y).toBe(at(response).y);
      expect(at(diff).y).toBeGreaterThan(at(image).y);
      expect(at(follow).y).toBeGreaterThan(at(diff).y + diff.height);
      expect(at(adjacent).x).toBeGreaterThan(at(diff).x + diff.width);
    }
    expect(at(root).x).toBe(at(branches[2]!.prompt).x);
    expect(at(branches[1]!.prompt).x).toBeLessThan(at(branches[2]!.prompt).x);
  });

  it("keeps shared artifacts below both parents and normalizes legacy handles for undo", () => {
    const a = card("response");
    const b = card("response", 2);
    const diff = card("diff");
    const legacy = {
      ...wire(a, diff, "spawn"),
      sourceHandle: "artifact-out",
      targetHandle: "artifact-in",
    };
    const { at, changes, undo } = arrange(
      [a, b, diff],
      [legacy, wire(b, diff), wire(diff, b, "changes")],
    );
    expect(at(diff).y).toBeGreaterThan(at(a).y);
    expect(changes.upsertEdges).toEqual([
      { ...legacy, sourceHandle: "bottom", targetHandle: "top" },
    ]);
    expect(undo.upsertEdges).toEqual([{ ...legacy, sourceHandle: "right", targetHandle: "left" }]);
  });

  it("writes only changed handles on an already positioned board", () => {
    const response = card("response");
    const image = card("image", 332);
    const prompt = card("prompt", 0, 244);
    const spawn = wire(response, image, "spawn");
    const context = {
      ...wire(image, prompt),
      sourceHandle: "artifact-out",
      targetHandle: "artifact-in",
    };
    const plan = tidyCanvas([response, image, prompt], [], [spawn, context])!;
    expect(plan.changes).toEqual({
      layout: [],
      upsertEdges: [{ ...context, sourceHandle: "bottom", targetHandle: "top" }],
    });
    expect(plan.undo).toEqual({
      layout: [],
      upsertEdges: [{ ...context, sourceHandle: "right", targetHandle: "left" }],
    });
  });

  it("breaks context cycles and ignores changes back-edges", () => {
    const a = card("note", 0, 1);
    const b = card("prompt", 0, 2);
    const c = card("response", 0, 3);
    const { at, changes } = arrange(
      [a, b, c],
      [wire(a, b), wire(b, c, "spawn"), wire(c, a), wire(c, b, "changes")],
    );
    expect(at(a).y).toBeLessThan(at(b).y);
    expect(at(b).y).toBeLessThan(at(c).y);
    expect(changes.upsertEdges).toMatchObject([
      { edgeKind: "context", sourceHandle: "top", targetHandle: "bottom" },
    ]);
  });

  it("grids loose selected cards in reading order at the measured selection origin", () => {
    const outside = card("note", -500, -500);
    const selected = [
      card("note", 20, 20),
      card("note", 10, 20),
      card("note", 10, 30),
      card("note", 10, 40),
    ];
    const [a, b, c, d] = selected;
    const plan = tidyCanvas(
      [outside, ...selected],
      [{ id: b!.id, x: 5, y: 10, width: 900, height: 700 }],
      [{ ...wire(outside, a!), sourceHandle: "left" }],
      new Set(selected.map((node) => node.id)),
    )!;
    const pos = new Map(plan.changes.layout.map((p) => [p.id, p.position]));
    expect(plan.count).toBe(4);
    expect(pos.has(outside.id)).toBe(false);
    expect(plan.changes.upsertEdges).toBeUndefined();
    expect(pos.get(a!.id)!.x).toBeGreaterThan(905);
    expect(pos.get(a!.id)!.y).toBe(10);
    expect(pos.get(c!.id)!.y).toBeGreaterThan(710);
    expect(pos.get(d!.id)!.x).toBeGreaterThan(pos.get(c!.id)!.x);
    expect(plan.undo.layout).toContainEqual({ id: a!.id, position: a!.position });
  });

  it("ignores hidden cards when determining both selection and board bounds", () => {
    const a = card("note", 10, 30);
    const b = card("prompt", 30, 15);
    const hidden = { ...card("note", -300), settledAt: "2026-01-01T00:00:00Z" };
    const tucked = { ...card("prompt", -100), tuckedIntoNodeId: b.id };
    const plan = tidyCanvas(
      [a, b, hidden, tucked],
      [],
      [wire(a, b), wire(hidden, b)],
      new Set([a.id, hidden.id, tucked.id]),
    )!;
    expect(plan.count).toBe(2);
    expect(plan.changes.layout.map((p) => p.id)).toEqual([a.id, b.id]);
    expect(plan.changes.layout[0]?.position).toEqual({ x: 10, y: 15 });
  });

  it("places parentless context inputs directly above the deeper prompt they feed", () => {
    const prompt1 = card("prompt", 0, 0);
    const response1 = card("response", 0, 200);
    const note = card("note", 500, 200);
    const prompt2 = card("prompt", 0, 450);
    const { at } = arrange(
      [prompt1, response1, note, prompt2],
      [wire(prompt1, response1, "spawn"), wire(response1, prompt2), wire(note, prompt2)],
    );
    expect(at(note).y).toBe(at(response1).y);
    expect(at(note).y).toBeGreaterThan(at(prompt1).y);
    expect(at(prompt2).y).toBeGreaterThan(at(note).y);
    expect(at(prompt1).x).toBe(at(response1).x);
    expect(at(prompt2).x).toBe(at(response1).x);
  });

  it("keeps a single conversation column aligned when responses spawn artifacts", () => {
    const prompt1 = card("prompt", 200, 0, 672, 180);
    const response1 = card("response", 10, 200, 672, 300);
    const diff1 = card("diff", 900, 220, 920, 420);
    const prompt2 = card("prompt", 500, 650, 672, 180);
    const response2 = card("response", 40, 900, 672, 260);
    const image2 = card("image", 820, 920, 440, 320);
    const prompt3 = card("prompt", 120, 1300, 672, 180);
    const { at } = arrange(
      [prompt1, response1, diff1, prompt2, response2, image2, prompt3],
      [
        wire(prompt1, response1, "spawn"),
        wire(response1, diff1, "spawn"),
        wire(response1, prompt2),
        wire(prompt2, response2, "spawn"),
        wire(response2, image2, "spawn"),
        wire(response2, prompt3),
      ],
    );
    for (const node of [prompt1, response1, prompt2, response2, prompt3]) {
      expect(at(node).x).toBe(at(prompt1).x);
    }
    expect(at(diff1).x).toBe(at(response1).x + response1.width + 32);
    expect(at(diff1).y).toBe(at(response1).y);
    expect(at(image2).x).toBe(at(response2).x + response2.width + 32);
    expect(at(image2).y).toBe(at(response2).y);
  });

  it("splits branching columns cleanly without shifting alignment for outer artifacts or uneven depth", () => {
    const rootPrompt = card("prompt", 0, 0, 672, 180);
    const rootResponse = card("response", 0, 220, 672, 240);
    const rootDiff = card("diff", 700, 220, 672, 240);
    const leftPrompt = card("prompt", 0, 500, 672, 180);
    const leftResponse = card("response", 400, 720, 672, 240);
    const leftFollow = card("prompt", 0, 1000, 672, 180);
    const rightPrompt = card("prompt", 200, 500, 672, 180);
    const rightResponse = card("response", -100, 720, 672, 240);
    const rightDiff = card("diff", 900, 720, 920, 240);
    const { at } = arrange(
      [
        rootPrompt,
        rootResponse,
        rootDiff,
        leftPrompt,
        leftResponse,
        leftFollow,
        rightPrompt,
        rightResponse,
        rightDiff,
      ],
      [
        wire(rootPrompt, rootResponse, "spawn"),
        wire(rootResponse, rootDiff, "spawn"),
        wire(rootResponse, leftPrompt),
        wire(rootResponse, rightPrompt),
        wire(leftPrompt, leftResponse, "spawn"),
        wire(leftResponse, leftFollow),
        wire(rightPrompt, rightResponse, "spawn"),
        wire(rightResponse, rightDiff, "spawn"),
      ],
    );
    expect(at(leftPrompt).x).toBe(at(leftResponse).x);
    expect(at(leftFollow).x).toBe(at(leftResponse).x);
    expect(at(rightPrompt).x).toBe(at(rightResponse).x);
    expect(at(leftPrompt).x).toBeLessThan(at(rightPrompt).x);
    expect(at(rootResponse).x).toBe((at(leftPrompt).x + at(rightPrompt).x) / 2);
    expect(at(rootPrompt).x).toBe(at(rootResponse).x);
    expect(at(rightDiff).x).toBe(at(rightResponse).x + rightResponse.width + 32);
  });
});
