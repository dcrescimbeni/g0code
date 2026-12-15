import {
  bestCanvasHandles,
  hotResumeSource,
  placeCanvasCard,
  placeCanvasChild,
} from "@t3tools/shared/canvasGraph";
import { CanvasId, RunId, ThreadId, type CanvasNode } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  annotationDraft,
  bundleCanvasSlices,
  DEFAULT_PROMPT_HEIGHT,
  makeCanvasNode,
  makeContextEdge,
  promptPositionAtDrop,
  wholeCard,
} from "./canvasGraph";

const canvasId = CanvasId.make("test-canvas");
const position = { x: 0, y: 0 };

describe("canvas context", () => {
  it("routes comments only to a unique unsent child even with multiple wires", () => {
    const source = makeCanvasNode(canvasId, "response", position);
    const a = makeCanvasNode(canvasId, "prompt", position);
    const b = makeCanvasNode(canvasId, "prompt", position);
    const nodes = new Map([source, a, b].map((n) => [n.id, n]));
    const edges = [
      makeContextEdge(a, source.id, wholeCard),
      makeContextEdge(a, source.id, wholeCard),
    ];
    const outgoing = new Map([[source.id, edges]]);
    expect(annotationDraft(source, nodes, outgoing, new Map())).toBe(a);
    edges.push(makeContextEdge(b, source.id, wholeCard));
    expect(annotationDraft(source, nodes, outgoing, new Map())).toBeUndefined();
    expect(annotationDraft(source, nodes, outgoing, new Map([[a.id, edges]]))).toBe(b);
  });
  it("merges nonadjacent blocks from one response without introducing unselected content", () => {
    const prompt = makeCanvasNode(canvasId, "prompt", position);
    const response = makeCanvasNode(canvasId, "response", position);
    const image = makeCanvasNode(canvasId, "image", position);

    const edges = bundleCanvasSlices(prompt, [
      {
        nodeId: response.id,
        selector: { kind: "markdown_blocks", blockIds: ["p-1"] },
        label: "First",
      },
      { nodeId: image.id, selector: wholeCard, label: "Mockup" },
      {
        nodeId: response.id,
        selector: { kind: "markdown_blocks", blockIds: ["p-4", "p-1"] },
        label: "Fourth",
      },
      {
        nodeId: response.id,
        selector: {
          kind: "markdown_span",
          blockId: "p-3",
          selectedText: "Only this",
          headingTrail: [],
        },
        label: "Span",
      },
    ]);

    expect(
      edges.map(({ sourceNodeId, targetNodeId, selector }) => ({
        sourceNodeId,
        targetNodeId,
        selector,
      })),
    ).toEqual([
      {
        sourceNodeId: response.id,
        targetNodeId: prompt.id,
        selector: { kind: "markdown_blocks", blockIds: ["p-1", "p-4"] },
      },
      {
        sourceNodeId: response.id,
        targetNodeId: prompt.id,
        selector: {
          kind: "markdown_span",
          blockId: "p-3",
          selectedText: "Only this",
          headingTrail: [],
        },
      },
      { sourceNodeId: image.id, targetNodeId: prompt.id, selector: wholeCard },
    ]);
  });

  it("combines files from a single diff into one hot-resume context edge", () => {
    const prompt = makeCanvasNode(canvasId, "prompt", position);
    const diff = {
      ...makeCanvasNode(canvasId, "diff", position),
      backingThreadId: ThreadId.make("thread"),
    };
    const edges = bundleCanvasSlices(
      prompt,
      ["src/a.ts", "src/b.ts"].map((path) => ({
        nodeId: diff.id,
        selector: { kind: "diff_files", filePaths: [path] },
        label: path,
      })),
    );
    expect(edges.map(({ selector }) => selector)).toEqual([
      { kind: "diff_files", filePaths: ["src/a.ts", "src/b.ts"] },
    ]);
    expect(hotResumeSource(edges.map((edge) => ({ edge, source: diff })))).toBe(diff);
  });

  it("offers a hot resume only for an unconsumed whole response with no other inputs", () => {
    const prompt = makeCanvasNode(canvasId, "prompt", position);
    const image = makeCanvasNode(canvasId, "image", position);
    const response: CanvasNode = {
      ...makeCanvasNode(canvasId, "response", position),
      backingThreadId: ThreadId.make("thread"),
      latestRunId: RunId.make("run"),
      runStatus: "completed",
    };
    const whole = makeContextEdge(prompt, response.id, wholeCard);
    const sliced = makeContextEdge(prompt, response.id, {
      kind: "markdown_blocks",
      blockIds: ["p-1"],
    });
    const imageEdge = makeContextEdge(prompt, image.id, wholeCard);

    expect(hotResumeSource([{ edge: whole, source: response }])).toBe(response);
    expect(
      hotResumeSource([
        { edge: whole, source: response },
        { edge: imageEdge, source: image },
      ]),
    ).toBeUndefined();
    expect(hotResumeSource([{ edge: sliced, source: response }])).toBeUndefined();
    expect(
      hotResumeSource([{ edge: whole, source: { ...response, nativeRefConsumed: true } }]),
    ).toBeUndefined();
  });

  it("leaves clearance for pulled prompts without moving into an intervening card", () => {
    expect(
      placeCanvasCard({ x: 400, y: 45 }, [
        { x: 555, y: 45, width: 384, height: 400 },
        { x: 1_100, y: -800, width: 384, height: 200 },
        { x: 1_100, y: 200, width: 384, height: 300 },
      ]),
    ).toEqual({ x: 1_532, y: 45 });
    const parent = { x: 30, y: 20, width: 500, height: 640 };
    const child = placeCanvasChild([parent], [parent]);
    expect(child.x).toBe(parent.x);
    expect(child.y).toBeGreaterThan(parent.y + parent.height);
    const sibling = placeCanvasChild([parent], [{ ...child, width: 510, height: 260 }, parent]);
    expect(sibling.y).toBe(child.y);
    expect(sibling.x).toBeGreaterThan(child.x + 510);
  });

  it("picks facing side handles once from relative positions and aligns dropped prompts", () => {
    const source = { x: 0, y: 0, width: 672, height: 240 };
    expect(bestCanvasHandles(source, { x: 760, y: 40, width: 672, height: 240 })).toEqual({
      sourceHandle: "right",
      targetHandle: "left",
    });
    expect(bestCanvasHandles(source, { x: -760, y: 0, width: 672, height: 240 })).toEqual({
      sourceHandle: "left",
      targetHandle: "right",
    });
    expect(bestCanvasHandles(source, { x: 0, y: -360, width: 672, height: 240 })).toEqual({
      sourceHandle: "top",
      targetHandle: "bottom",
    });
    expect(bestCanvasHandles(source, { x: 720, y: 360, width: 672, height: 240 })).toEqual({
      sourceHandle: "bottom",
      targetHandle: "top",
    });

    const rightDrop = promptPositionAtDrop({ x: 820, y: 120 }, source);
    expect(rightDrop).toEqual({ x: 820, y: 120 - DEFAULT_PROMPT_HEIGHT / 2 });
    expect(
      bestCanvasHandles(source, { ...rightDrop, width: 672, height: DEFAULT_PROMPT_HEIGHT }),
    ).toEqual({
      sourceHandle: "right",
      targetHandle: "left",
    });

    const leftDrop = promptPositionAtDrop({ x: -120, y: 120 }, source);
    expect(leftDrop).toEqual({ x: -120 - 672, y: 120 - DEFAULT_PROMPT_HEIGHT / 2 });
    expect(
      bestCanvasHandles(source, { ...leftDrop, width: 672, height: DEFAULT_PROMPT_HEIGHT }),
    ).toEqual({
      sourceHandle: "left",
      targetHandle: "right",
    });
  });
});
