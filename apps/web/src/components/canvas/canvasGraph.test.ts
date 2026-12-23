import {
  bestCanvasHandles,
  CARD_WIDTH,
  hotResumeSource,
  placeCanvasCard,
  placeCanvasChild,
} from "@t3tools/shared/canvasGraph";
import {
  CanvasEdgeId,
  CanvasId,
  EnvironmentId,
  ProjectId,
  RunId,
  ThreadId,
  type CanvasEdge,
  type CanvasNode,
  type DiscoveredLocalServer,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  annotationDraft,
  bundleCanvasSlices,
  DEFAULT_PROMPT_HEIGHT,
  makeCanvasNode,
  makeContextEdge,
  placeCanvasGroupPrompt,
  promptPositionAtDrop,
  wholeCard,
} from "./canvasGraph";
import {
  buildCanvasHubProjectOptions,
  filterAndSortCanvasHubEntries,
  NO_PROJECT_CANVAS_KEY,
  type CanvasHubEntry,
} from "./canvasHub";
import { canvasBlockSnippet, resolveCanvasBlocks } from "./canvasContext";
import { canvasReviewAnnotation } from "./canvasAnnotations";
import { canvasNodeLabel, deriveCanvasThreads } from "./canvasThreads";
import {
  deriveCanvasRunningServers,
  placeCanvasRunningServers,
  SERVER_CARD_HEIGHT,
  SERVER_CARD_WIDTH,
} from "./canvasServers";

const canvasId = CanvasId.make("test-canvas");
const position = { x: 0, y: 0 };

describe("canvas context", () => {
  it("previews expanded sections and disjoint pulls in source order", () => {
    const source = {
      ...makeCanvasNode(canvasId, "response", position),
      markdown:
        "# Start\n\n> Hello   there\n\n```ts\n\nconst value = 1;\n```\n\n# Next\n\n![Chart](chart.png)",
    };
    const section = resolveCanvasBlocks({ kind: "markdown_blocks", blockIds: ["h1-0"] }, source);
    expect(section.section).toBe(true);
    expect([...section.blockIds]).toEqual(["h1-0", "quote-1", "code-2"]);
    expect(section.markdown).toBe(source.markdown.split("\n\n# Next")[0]);
    const pulled = resolveCanvasBlocks(
      { kind: "markdown_blocks", blockIds: ["img-4", "quote-1"] },
      source,
    );
    expect(pulled.markdown).toBe("> Hello   there\n\n![Chart](chart.png)");
    expect(canvasBlockSnippet(pulled.blocks[0]!, 2, "Image")).toBe("Hello there (+1)");
    expect(canvasBlockSnippet(pulled.blocks[1]!, 1, "Image")).toBe("Chart");
    expect(canvasBlockSnippet(section.blocks[2]!, 1, "Image")).toBe("ts: const value = 1;");
  });

  it("uses the comment as the title of a comment-only prompt", () => {
    const annotation = canvasReviewAnnotation({
      id: "a",
      sectionId: "passage:card:p-0",
      sectionTitle: "Response",
      filePath: "Response",
      rangeLabel: "§ 1",
      startIndex: 0,
      endIndex: 0,
      text: "Why this option?",
      diff: "Example",
    });
    const prompt = {
      ...makeCanvasNode(canvasId, "prompt", position),
      title: "Prompt",
      promptText: "",
      annotations: [annotation],
    };
    expect(canvasNodeLabel(prompt)).toBe("Why this option?");
    expect(canvasNodeLabel({ ...prompt, promptText: "Explain" })).toBe("Explain");
  });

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

  it("places a group prompt beside the rightmost card and takes the nearest clear gap", () => {
    const group = [
      { x: 0, y: 0, width: 300, height: 200 },
      { x: 100, y: 300, width: 500, height: 300 },
    ];
    const x = 648;
    const y = (600 - DEFAULT_PROMPT_HEIGHT) / 2;
    expect(placeCanvasGroupPrompt(group, group)).toEqual({ x, y });
    const blocker = { x, y: y + 40, width: CARD_WIDTH, height: 300 };
    expect(placeCanvasGroupPrompt(group, [...group, blocker])).toEqual({
      x,
      y: blocker.y - DEFAULT_PROMPT_HEIGHT - 48,
    });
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

  it("groups connected inputs under their earliest prompt anchor and separates loose cards", () => {
    const img1: CanvasNode = {
      ...makeCanvasNode(canvasId, "image", { x: 0, y: 0 }),
      createdAt: "2026-01-01T00:00:01.000Z",
      imageName: "ref-1.png",
    };
    const img2: CanvasNode = {
      ...makeCanvasNode(canvasId, "image", { x: 200, y: 0 }),
      createdAt: "2026-01-01T00:00:02.000Z",
      imageName: "ref-2.png",
    };
    const rootPrompt: CanvasNode = {
      ...makeCanvasNode(canvasId, "prompt", { x: 100, y: 200 }),
      createdAt: "2026-01-01T00:00:03.000Z",
      promptText: "# Redesign sidebar\nMake it floating",
    };
    const response: CanvasNode = {
      ...makeCanvasNode(canvasId, "response", { x: 100, y: 460 }),
      createdAt: "2026-01-01T00:00:04.000Z",
      markdown: "Architecture breakdown",
      runStatus: "completed",
    };
    const followUp: CanvasNode = {
      ...makeCanvasNode(canvasId, "prompt", { x: 100, y: 720 }),
      createdAt: "2026-01-01T00:00:05.000Z",
      promptText: "Follow-up prompt",
    };
    const looseNote: CanvasNode = {
      ...makeCanvasNode(canvasId, "note", { x: 900, y: 0 }),
      createdAt: "2026-01-01T00:00:06.000Z",
      title: "Scratchpad",
    };

    const spawnEdge: CanvasEdge = {
      id: CanvasEdgeId.make("spawn-1"),
      canvasId,
      sourceNodeId: rootPrompt.id,
      targetNodeId: response.id,
      edgeKind: "spawn",
    };
    const edges = [
      makeContextEdge(rootPrompt, img1.id, wholeCard),
      makeContextEdge(rootPrompt, img2.id, wholeCard),
      spawnEdge,
      makeContextEdge(followUp, response.id, wholeCard),
    ];

    const result = deriveCanvasThreads(
      [img1, img2, rootPrompt, response, followUp, looseNote],
      edges,
      new Set([followUp.id]),
    );

    expect(result.threads).toHaveLength(1);
    const thread = result.threads[0]!;
    expect(thread.anchorNodeId).toBe(rootPrompt.id);
    expect(thread.title).toBe("Redesign sidebar");
    const renamed = deriveCanvasThreads([{ ...rootPrompt, title: "Sidebar polish" }], [], new Set())
      .threads[0]!;
    expect(renamed.title).toBe("Sidebar polish");
    expect(renamed.items[0]?.label).toBe("Redesign sidebar");
    expect(thread.status).toBe("running");
    expect(thread.runningCount).toBe(1);
    expect(thread.cardCount).toBe(5);
    expect(thread.items.map((item) => item.node.id)).toEqual([
      img1.id,
      img2.id,
      rootPrompt.id,
      response.id,
      followUp.id,
    ]);
    expect(result.looseCards.map((card) => card.id)).toEqual([looseNote.id]);
    expect(result.threadIdByNodeId.get(img1.id)).toBe(rootPrompt.id);
    expect(result.threadIdByNodeId.get(followUp.id)).toBe(rootPrompt.id);
  });

  it("partitions settled threads by settlement time and keeps tucked cards with their host", () => {
    const prompt = () => makeCanvasNode(canvasId, "prompt", { x: 0, y: 0 });
    const active = prompt();
    const first = { ...prompt(), settledAt: "2026-01-01" };
    const last = { ...prompt(), settledAt: "2026-01-02" };
    const tucked = { ...prompt(), settledAt: last.settledAt, tuckedIntoNodeId: last.id };
    const result = deriveCanvasThreads([first, active, last, tucked], [], new Set());
    expect(result.threads.map((t) => t.id)).toEqual([active.id]);
    expect(result.settledThreads.map((t) => t.id)).toEqual([last.id, first.id]);
    expect(result.threadIdByNodeId.has(tucked.id)).toBe(false);
    expect(result.settledThreadIdByNodeId.get(tucked.id)).toBe(last.id);
    expect(result.looseCards).toEqual([]);
  });

  it("keeps newest thread first by anchor creation order", () => {
    const first: CanvasNode = {
      ...makeCanvasNode(canvasId, "prompt", { x: 0, y: 0 }),
      createdAt: "2026-01-01T00:00:01.000Z",
      promptText: "First thread",
    };
    const second: CanvasNode = {
      ...makeCanvasNode(canvasId, "prompt", { x: 800, y: 0 }),
      createdAt: "2026-01-01T00:00:02.000Z",
      promptText: "Second thread",
    };
    const result = deriveCanvasThreads([first, second], [], new Set());
    expect(result.threads.map((t) => t.title)).toEqual(["Second thread", "First thread"]);
  });

  it("nests responses, diffs, and forked branches into a collapsible tree with running propagation", () => {
    const p1: CanvasNode = {
      ...makeCanvasNode(canvasId, "prompt", { x: 0, y: 0 }),
      createdAt: "2026-01-01T00:00:01.000Z",
      promptText: "Root prompt",
    };
    const r1: CanvasNode = {
      ...makeCanvasNode(canvasId, "response", { x: 0, y: 200 }),
      createdAt: "2026-01-01T00:00:02.000Z",
      markdown: "Root response",
      runStatus: "completed",
    };
    const diff1: CanvasNode = {
      ...makeCanvasNode(canvasId, "diff", { x: 400, y: 200 }),
      createdAt: "2026-01-01T00:00:03.000Z",
      title: "Root diff",
      runStatus: "failed",
    };
    const branchA1: CanvasNode = {
      ...makeCanvasNode(canvasId, "prompt", { x: -200, y: 500 }),
      createdAt: "2026-01-01T00:00:04.000Z",
      promptText: "Branch A turn 1",
    };
    const respA1: CanvasNode = {
      ...makeCanvasNode(canvasId, "response", { x: -200, y: 700 }),
      createdAt: "2026-01-01T00:00:05.000Z",
      markdown: "Resp A1",
      runStatus: "completed",
    };
    const branchA2: CanvasNode = {
      ...makeCanvasNode(canvasId, "prompt", { x: -200, y: 900 }),
      createdAt: "2026-01-01T00:00:06.000Z",
      promptText: "Branch A turn 2",
    };
    const respA2: CanvasNode = {
      ...makeCanvasNode(canvasId, "response", { x: -200, y: 1100 }),
      createdAt: "2026-01-01T00:00:07.000Z",
      markdown: "Resp A2",
      runStatus: "running",
    };
    const branchB1: CanvasNode = {
      ...makeCanvasNode(canvasId, "prompt", { x: 200, y: 500 }),
      createdAt: "2026-01-01T00:00:08.000Z",
      promptText: "Branch B turn 1",
    };

    const spawn = (source: CanvasNode, target: CanvasNode, id: string): CanvasEdge => ({
      id: CanvasEdgeId.make(id),
      canvasId,
      sourceNodeId: source.id,
      targetNodeId: target.id,
      edgeKind: "spawn",
    });

    const edges: CanvasEdge[] = [
      spawn(p1, r1, "s1"),
      spawn(r1, diff1, "s2"),
      makeContextEdge(branchA1, r1.id, wholeCard),
      makeContextEdge(branchB1, r1.id, wholeCard),
      spawn(branchA1, respA1, "s3"),
      makeContextEdge(branchA2, respA1.id, wholeCard),
      spawn(branchA2, respA2, "s4"),
    ];

    const result = deriveCanvasThreads(
      [p1, r1, diff1, branchA1, respA1, branchA2, respA2, branchB1],
      edges,
      new Set([respA2.id]),
      new Set([diff1.id, respA1.id]),
      new Map([[respA2.id, "approval"]]),
    );
    const thread = result.threads[0]!;
    expect(thread.rootItems.map((item) => item.node.id)).toEqual([p1.id]);

    const p1Item = thread.rootItems[0]!;
    expect(thread.unreadCount).toBe(2);
    expect(thread.hasUnreadFailure).toBe(true);
    expect(p1Item.hasUnreadDescendant).toBe(true);
    expect(p1Item.hasRunningDescendant).toBe(true);
    expect(thread.attentionCount).toBe(1);
    expect(p1Item.hasAttentionDescendant).toBe(true);
    expect(thread.items.find(({ node }) => node.id === respA2.id)?.attention).toBe("approval");
    expect(p1Item.children.map((item) => item.node.id)).toEqual([r1.id]);

    const r1Item = p1Item.children[0]!;
    expect(r1Item.hasRunningDescendant).toBe(true);
    expect(r1Item.children.map((item) => item.node.id)).toEqual([
      diff1.id,
      branchA1.id,
      branchB1.id,
    ]);

    const branchA1Item = r1Item.children[1]!;
    expect(branchA1Item.hasUnreadDescendant).toBe(true);
    expect(branchA1Item.children[0]!.isUnread).toBe(true);
    expect(branchA1Item.hasRunningDescendant).toBe(true);
    expect(branchA1Item.children.map((item) => item.node.id)).toEqual([respA1.id, branchA2.id]);
    expect(branchA1Item.children[1]!.children.map((item) => item.node.id)).toEqual([respA2.id]);
    expect(branchA1Item.children[1]!.children[0]!.status).toBe("running");

    const branchB1Item = r1Item.children[2]!;
    expect(branchB1Item.hasRunningDescendant).toBe(false);
    expect(branchB1Item.hasAttentionDescendant).toBe(false);
  });

  it("filters, sorts, and counts canvas hub entries across projects", () => {
    const envId = EnvironmentId.make("env-1");
    const projA = ProjectId.make("proj-a");
    const projB = ProjectId.make("proj-b");
    const entries: CanvasHubEntry[] = [
      {
        key: "env-1:c1",
        environmentId: envId,
        environmentLabel: "Local",
        projectKey: "env-1:proj-a",
        projectTitle: "Alpha",
        board: {
          id: CanvasId.make("c1"),
          projectId: projA,
          title: "Zebra Architecture",
          runningCount: 0,
          pendingAttentionCount: 0,
          nodeCount: 2,
          createdAt: "2026-01-01T00:00:01.000Z",
          updatedAt: "2026-01-01T00:00:10.000Z",
        },
      },
      {
        key: "env-1:c2",
        environmentId: envId,
        environmentLabel: "Local",
        projectKey: "env-1:proj-b",
        projectTitle: "Beta",
        board: {
          id: CanvasId.make("c2"),
          projectId: projB,
          title: "API Sketch",
          runningCount: 0,
          pendingAttentionCount: 0,
          nodeCount: 9,
          createdAt: "2026-01-01T00:00:02.000Z",
          updatedAt: "2026-01-01T00:00:05.000Z",
        },
      },
      {
        key: "env-1:c3",
        environmentId: envId,
        environmentLabel: "Local",
        projectKey: NO_PROJECT_CANVAS_KEY,
        projectTitle: "No project",
        board: {
          id: CanvasId.make("c3"),
          projectId: ProjectId.make("scratch"),
          title: "Scratchpad",
          runningCount: 0,
          pendingAttentionCount: 0,
          nodeCount: 1,
          createdAt: "2026-01-01T00:00:03.000Z",
          updatedAt: "2026-01-01T00:00:04.000Z",
        },
      },
    ];

    expect(
      filterAndSortCanvasHubEntries(entries, { projectKey: null, query: "", sort: "updated" }).map(
        (entry) => entry.board.id,
      ),
    ).toEqual([CanvasId.make("c1"), CanvasId.make("c2"), CanvasId.make("c3")]);
    expect(
      filterAndSortCanvasHubEntries(entries, { projectKey: null, query: "", sort: "title" }).map(
        (entry) => entry.board.id,
      ),
    ).toEqual([CanvasId.make("c2"), CanvasId.make("c3"), CanvasId.make("c1")]);
    expect(
      filterAndSortCanvasHubEntries(entries, { projectKey: null, query: "", sort: "cards" }).map(
        (entry) => entry.board.id,
      ),
    ).toEqual([CanvasId.make("c2"), CanvasId.make("c1"), CanvasId.make("c3")]);
    expect(
      filterAndSortCanvasHubEntries(entries, {
        projectKey: "env-1:proj-b",
        query: "beta",
        sort: "updated",
      }).map((entry) => entry.board.id),
    ).toEqual([CanvasId.make("c2")]);
    expect(
      filterAndSortCanvasHubEntries(entries, {
        projectKey: NO_PROJECT_CANVAS_KEY,
        query: "",
        sort: "updated",
      }).map((entry) => entry.board.id),
    ).toEqual([CanvasId.make("c3")]);

    const options = buildCanvasHubProjectOptions(
      [
        {
          key: "env-1:proj-c",
          environmentId: envId,
          projectId: ProjectId.make("proj-c"),
          title: "Gamma",
          environmentLabel: "Local",
          canCreate: true,
        },
        {
          key: "env-1:proj-b",
          environmentId: envId,
          projectId: projB,
          title: "Beta",
          environmentLabel: "Local",
          canCreate: true,
        },
        {
          key: "env-1:proj-a",
          environmentId: envId,
          projectId: projA,
          title: "Alpha",
          environmentLabel: "Local",
          canCreate: true,
        },
      ],
      entries,
    );
    expect(options.map((option) => [option.title, option.boardCount])).toEqual([
      ["Alpha", 1],
      ["Beta", 1],
      ["Gamma", 0],
    ]);
  });
});

describe("canvas running servers", () => {
  const board = {
    id: canvasId,
    projectId: ProjectId.make("proj-a"),
    title: "Canvas",
    nodeCount: 2,
    runningCount: 0,
    pendingAttentionCount: 0,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };

  function makeServer(
    overrides: Partial<DiscoveredLocalServer> & { port: number },
  ): DiscoveredLocalServer {
    return {
      host: "127.0.0.1",
      url: `http://127.0.0.1:${overrides.port}`,
      processName: "vite",
      pid: 1000 + overrides.port,
      terminal: null,
      agent: null,
      ...overrides,
    };
  }

  it("matches only servers owned by this canvas and attaches them to the latest response card", () => {
    const threadA = ThreadId.make("thread-a");
    const threadSettled = ThreadId.make("thread-settled");
    const threadOther = ThreadId.make("thread-other");

    const prompt: CanvasNode = {
      ...makeCanvasNode(canvasId, "prompt", { x: 0, y: 0 }),
      backingThreadId: threadA,
      updatedAt: "2026-01-01T00:01:00.000Z",
    };
    const responseOld: CanvasNode = {
      ...makeCanvasNode(canvasId, "response", { x: 0, y: 260 }),
      backingThreadId: threadA,
      updatedAt: "2026-01-01T00:02:00.000Z",
    };
    const responseNew: CanvasNode = {
      ...makeCanvasNode(canvasId, "response", { x: 0, y: 520 }),
      backingThreadId: threadA,
      updatedAt: "2026-01-01T00:03:00.000Z",
    };
    const settledCard: CanvasNode = {
      ...makeCanvasNode(canvasId, "response", { x: 400, y: 0 }),
      backingThreadId: threadSettled,
      settledAt: "2026-01-01T00:04:00.000Z",
    };

    const derived = deriveCanvasRunningServers(
      { board, nodes: [prompt, responseOld, responseNew, settledCard], edges: [] },
      [
        makeServer({ port: 5173, agent: { threadId: threadA } }),
        makeServer({ port: 3000, agent: { threadId: threadSettled } }),
        makeServer({ port: 8080, agent: { threadId: threadOther } }),
      ],
    );

    expect(derived.map((entry) => [entry.server.port, entry.sourceNodeId])).toEqual([
      [3000, undefined],
      [5173, responseNew.id],
    ]);
  });

  it("places multiple servers next to their owner card without overlapping", () => {
    const threadA = ThreadId.make("thread-a");
    const response: CanvasNode = {
      ...makeCanvasNode(canvasId, "response", { x: 100, y: 200 }),
      backingThreadId: threadA,
    };
    const derived = deriveCanvasRunningServers({ board, nodes: [response], edges: [] }, [
      makeServer({ port: 3000, agent: { threadId: threadA } }),
      makeServer({ port: 5173, agent: { threadId: threadA } }),
    ]);

    const cardBoxes = new Map([[response.id, { x: 100, y: 200, width: 672, height: 240 }]]);
    const positions = placeCanvasRunningServers(derived, cardBoxes);
    const first = positions.get(derived[0]!.id)!;
    const second = positions.get(derived[1]!.id)!;

    expect(first.x).toBeGreaterThanOrEqual(100 + 672 + 48);
    expect(second.x).toBe(first.x);
    expect(second.y).toBeGreaterThanOrEqual(first.y + SERVER_CARD_HEIGHT + 48);
    expect(SERVER_CARD_WIDTH).toBeGreaterThan(0);
  });
});
