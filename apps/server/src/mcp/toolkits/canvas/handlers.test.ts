import { expect, it } from "@effect/vitest";
import {
  ComposerContextId,
  CanvasId,
  CanvasEdgeId,
  CanvasNodeId,
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type CanvasSnapshot,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as Canvas from "../../../canvas/CanvasOrchestrationService.ts";
import * as Repository from "../../../persistence/CanvasRepository.ts";
import * as Scanner from "../../../project/AgentSessionScanner.ts";
import * as Runtime from "../../../persistence/ProviderSessionRuntime.ts";
import * as Diffs from "../../../checkpointing/CheckpointDiffQuery.ts";
import { makeMcpTestBaseLayer } from "../../../../testkit/McpToolkitSupport.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { liveThreadsLayer } from "../../McpToolAccess.testkit.ts";
import { layer } from "./handlers.ts";
import { CanvasToolkit } from "./tools.ts";

const canvasId = CanvasId.make("board");
const nodeId = CanvasNodeId.make("answer");
const prompt = CanvasNodeId.make("prompt");
const hidden = CanvasNodeId.make("hidden");
const threadId = ThreadId.make("thread");
const time = "2026-01-01T00:00:00Z";
const base = { canvasId, position: { x: 0, y: 0 }, createdAt: time, updatedAt: time };
const markdown = "```ts\nconst x=1;\n```\n" + "a".repeat(200);
const snapshot: CanvasSnapshot = {
  board: {
    id: canvasId,
    projectId: ProjectId.make("project"),
    title: "Test",
    createdAt: time,
    updatedAt: time,
    nodeCount: 2,
    runningCount: 0,
    pendingAttentionCount: 0,
  },
  revision: 3,
  nodes: [
    { ...base, id: prompt, kind: "prompt", promptText: "Question" },
    {
      ...base,
      id: nodeId,
      kind: "response",
      backingThreadId: threadId,
      runStatus: "running",
      markdown,
      annotations: [
        {
          record: {
            version: 1,
            kind: "review-comment",
            contextId: ComposerContextId.make("review"),
            label: "Comment",
            sectionId: "src",
            sectionTitle: "Source",
            filePath: "test.ts",
            startIndex: 0,
            endIndex: 1,
            rangeLabel: "1-2",
            text: "Explain",
            diff: "private diff",
          },
        },
      ],
    },
    { ...base, id: hidden, kind: "note", settledAt: time },
  ],
  edges: [
    {
      canvasId,
      id: CanvasEdgeId.make("edge"),
      sourceNodeId: prompt,
      targetNodeId: nodeId,
      edgeKind: "spawn",
    },
    {
      canvasId,
      id: CanvasEdgeId.make("old"),
      sourceNodeId: hidden,
      targetNodeId: prompt,
      edgeKind: "context",
    },
  ],
};
const services = Canvas.layer.pipe(
  Layer.provideMerge(
    Layer.mergeAll(Repository.layer, Diffs.layer, Scanner.layer.pipe(Layer.provide(Runtime.layer))),
  ),
  Layer.provide(makeMcpTestBaseLayer({ name: "canvas-tools" })),
  Layer.provideMerge(liveThreadsLayer),
);
const harness = Effect.gen(function* () {
  const repo = yield* Repository.CanvasRepository;
  yield* repo.create(snapshot.board);
  yield* repo.saveGraph(
    { canvasId, upsertNodes: snapshot.nodes, upsertEdges: snapshot.edges },
    time,
  );
  const toolkit = yield* CanvasToolkit.pipe(
    Effect.provide(McpToolAccess.HandlersLayer.layer(layer)),
  );
  return <Name extends keyof typeof CanvasToolkit.tools>(
    name: Name,
    params: Parameters<typeof toolkit.handle<Name>>[1],
    readOnly = false,
  ) => {
    const scope: McpInvocationContext.McpInvocationScope = {
      environmentId: EnvironmentId.make("test"),
      issuedAt: 0,
      requestNamespace: "test",
      capabilities: new Set(["orchestration"]),
      thread: readOnly
        ? undefined
        : {
            threadId,
            providerSessionId: "session",
            providerInstanceId: ProviderInstanceId.make("codex"),
          },
      client: readOnly ? { sessionId: "session", label: "Test", access: "read-only" } : undefined,
    };
    return toolkit.handle(name, params).pipe(
      Stream.unwrap,
      Stream.runCollect,
      Effect.map((results) => results.at(-1)!.result),
      Effect.provideService(McpInvocationContext.McpInvocationContext, scope),
    );
  };
});
it.effect(
  "inspects the calling board, filters settled edges and attaches responses to the prompt",
  () =>
    Effect.gen(function* () {
      const call = yield* harness;
      expect(yield* call("canvas_inspect", {})).toMatchObject({
        canvasId,
        currentNodeId: nodeId,
        currentPromptNodeId: prompt,
        settledCount: 1,
        nodes: [
          {
            id: nodeId,
            summary: markdown.replace(/\s+/g, " ").slice(0, 180),
            annotationCount: 1,
          },
          { id: prompt },
        ],
        edges: [{ edgeKind: "spawn" }],
      });
      expect(yield* call("canvas_inspect", { includeSettled: true })).toMatchObject({
        nodes: [{}, { settled: true }, {}],
        edges: [{}, {}],
      });
      expect(
        yield* call("canvas_create_cards", { cards: [{ kind: "response", markdown }] }),
      ).toMatchObject({ edges: [{ sourceNodeId: prompt, edgeKind: "spawn" }] });
      expect(
        yield* call("canvas_create_cards", {
          cards: [
            { kind: "response", markdown: "First" },
            { kind: "response", markdown: "Second" },
          ],
        }),
      ).toMatchObject({
        nodes: [{ id: nodeId, summary: "First" }, { summary: "Second" }],
        edges: [
          { id: "edge", targetNodeId: nodeId },
          { sourceNodeId: prompt, edgeKind: "spawn" },
        ],
      });
    }).pipe(Effect.provide(services)),
);
it.effect("allows read-only clients to inspect and read outlines but refuses all writes", () =>
  Effect.gen(function* () {
    const call = yield* harness;
    expect(yield* call("canvas_inspect", { canvasId }, true)).toMatchObject({ canvasId });
    expect(yield* call("canvas_inspect", {}, true)).toMatchObject({ code: "invalid_request" });
    const card = yield* call("canvas_read_node", { canvasId, nodeId }, true);
    expect(card).toMatchObject({
      markdown,
      blocks: [{ type: "code", language: "ts" }, { type: "paragraph" }],
      annotations: [{ comment: "Explain", file: "test.ts", lines: "1-2" }],
    });
    expect(card).not.toHaveProperty("blocks.0.markdown");
    expect(card).not.toHaveProperty("annotations.0.diff");
    expect(
      yield* call("canvas_read_node", { canvasId, nodeId: CanvasNodeId.make("missing") }, true),
    ).toMatchObject({ code: "invalid_request" });
    const denied = { code: "capability_denied" };
    expect(
      yield* call("canvas_create_cards", { canvasId, cards: [{ kind: "note", markdown }] }, true),
    ).toMatchObject(denied);
    expect(
      yield* call("canvas_connect", { canvasId, sourceNodeId: prompt, targetNodeId: nodeId }, true),
    ).toMatchObject(denied);
    expect(yield* call("canvas_focus", { canvasId, nodeIds: [nodeId] }, true)).toMatchObject(
      denied,
    );
  }).pipe(Effect.provide(services)),
);
