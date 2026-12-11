import { CanvasId, RunId, ThreadId, type CanvasNode } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  bundleCanvasSlices,
  hotResumeSource,
  makeCanvasNode,
  makeContextEdge,
  placeCanvasCard,
  wholeCard,
} from "./canvasGraph";

const canvasId = CanvasId.make("test-canvas");
const position = { x: 0, y: 0 };

describe("canvas context", () => {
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
    expect(hotResumeSource(edges, new Map([[diff.id, diff]]))).toBe(diff);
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
    const nodes = new Map([
      [response.id, response],
      [image.id, image],
    ]);
    const whole = makeContextEdge(prompt, response.id, wholeCard);
    const sliced = makeContextEdge(prompt, response.id, {
      kind: "markdown_blocks",
      blockIds: ["p-1"],
    });
    const imageEdge = makeContextEdge(prompt, image.id, wholeCard);

    expect(hotResumeSource([whole], nodes)).toBe(response);
    expect(hotResumeSource([whole, imageEdge], nodes)).toBeUndefined();
    expect(hotResumeSource([sliced], nodes)).toBeUndefined();
    nodes.set(response.id, { ...response, nativeRefConsumed: true });
    expect(hotResumeSource([whole], nodes)).toBeUndefined();
  });

  it("leaves clearance for pulled prompts without moving into an intervening card", () => {
    expect(
      placeCanvasCard({ x: 400, y: 45 }, [
        { x: 555, y: 45, width: 384, height: 400 },
        { x: 1_100, y: -800, width: 384, height: 200 },
        { x: 1_100, y: 200, width: 384, height: 300 },
      ]),
    ).toEqual({ x: 1_532, y: 45 });
  });
});
