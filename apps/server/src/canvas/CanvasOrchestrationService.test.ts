import { briefSourceText } from "@t3tools/shared/canvasGraph";
import { briefRequest, buildBrief, withBrief } from "./canvasBrief.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import { describe, expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  CanvasEdgeId,
  ChatAttachmentId,
  CanvasNodeId,
  type CanvasEdge,
  type CanvasId,
  type CanvasNode,
  type CanvasRunPromptResult,
  CheckpointId,
  CheckpointRef,
  CheckpointScopeId,
  EventId,
  MessageId,
  NodeId,
  type OrchestrationGetTurnDiffInput,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2Run,
  type OrchestrationV2StoredEvent,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Deferred from "effect/Deferred";
import * as TestClock from "effect/testing/TestClock";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import { createPendingAttachmentId } from "../attachmentStore.ts";
import * as CheckpointDiffQuery from "../checkpointing/CheckpointDiffQuery.ts";
import * as ServerConfig from "../config.ts";
import { projectStoredEventForWire } from "../orchestration-v2/WireProjection.ts";
import { emptyProjection } from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as CanvasRepository from "../persistence/CanvasRepository.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as Canvas from "./CanvasOrchestrationService.ts";

const projectId = ProjectId.make("canvas-project");
const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "test-model" };
const time = DateTime.makeUnsafe("2026-12-11T00:00:00Z");
const timestamp = DateTime.formatIso(time);
const fence = "\x60\x60\x60";

function projection(threadId: ThreadId) {
  return emptyProjection({
    id: EventId.make(threadId + ":created"),
    threadId,
    occurredAt: time,
    type: "thread.created",
    payload: {
      id: threadId,
      projectId,
      title: "Canvas turn",
      providerInstanceId: modelSelection.instanceId,
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      activeProviderThreadId: null,
      lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
      forkedFrom: null,
      createdBy: "user",
      creationSource: "web",
      createdAt: time,
      updatedAt: time,
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      lastVisitedAt: null,
      deletedAt: null,
    },
  });
}

function makeFixture(capture: Effect.Effect<void> = Effect.void) {
  const replies: Array<{
    markdown: string;
    file?: string;
    read?: string;
    images?: Array<{ path: string } | { data: string }>;
  }> = [];
  const workspace: { worktreePath: string | null } = { worktreePath: null };
  const diffQueries: OrchestrationGetTurnDiffInput[] = [];
  const launches: ThreadLaunch.ThreadLaunchInput[] = [];
  const sends: ThreadManagement.ThreadManagementSendInput[] = [];
  const rollbacks: Array<{ threadId: ThreadId; checkpointId: CheckpointId }> = [];
  const runs = new Map<ThreadId, ReadonlyArray<OrchestrationV2Run>>();
  const stored: OrchestrationV2StoredEvent[] = [];

  const start = (threadId: ThreadId, messageId: MessageId): OrchestrationV2Run => {
    const previous = runs.get(threadId) ?? [];
    const ordinal = previous.length + 1;
    const id = RunId.make(threadId + ":run:" + ordinal);
    const nodeId = NodeId.make(id + ":node");
    const run: OrchestrationV2Run = {
      id,
      threadId,
      ordinal,
      providerInstanceId: modelSelection.instanceId,
      modelSelection,
      providerThreadId: null,
      userMessageId: messageId,
      rootNodeId: nodeId,
      activeAttemptId: null,
      status: "completed",
      requestedAt: time,
      startedAt: time,
      completedAt: time,
      checkpointId: null,
      contextHandoffId: null,
    };
    runs.set(threadId, [...previous, run]);
    const reply = replies.shift() ?? { markdown: "Done." };
    const base = { threadId, runId: id, nodeId, occurredAt: time };
    const events: OrchestrationV2DomainEvent[] = [
      {
        ...base,
        id: EventId.make(id + ":message"),
        type: "message.updated",
        payload: {
          id: MessageId.make(id + ":answer"),
          threadId,
          runId: id,
          nodeId,
          role: "assistant",
          createdBy: "agent",
          creationSource: "provider",
          text: reply.markdown,
          attachments: [],
          streaming: false,
          createdAt: time,
          updatedAt: time,
        },
      },
      ...(reply.images ?? []).map((image, index): OrchestrationV2DomainEvent => ({
        ...base,
        id: EventId.make(id + ":image:" + index),
        type: "turn-item.updated",
        payload: {
          id: TurnItemId.make(id + ":image:" + index),
          type: "dynamic_tool",
          threadId,
          nodeId,
          runId: id,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: index + 1,
          status: "completed",
          title: null,
          startedAt: time,
          completedAt: time,
          updatedAt: time,
          toolName: "generate",
          input: {},
          ...("path" in image
            ? { generatedImage: image }
            : {
                generatedImage: "output",
                output: { content: [{ type: "image", mimeType: "image/png", data: image.data }] },
              }),
        },
      })),
      ...(reply.read
        ? [
            {
              ...base,
              id: EventId.make(id + ":search"),
              type: "turn-item.updated" as const,
              payload: {
                id: TurnItemId.make(id + ":search"),
                type: "file_search" as const,
                threadId,
                nodeId,
                runId: id,
                providerThreadId: null,
                providerTurnId: null,
                nativeItemRef: null,
                parentItemId: null,
                ordinal: 1,
                status: "completed" as const,
                title: null,
                startedAt: time,
                completedAt: time,
                updatedAt: time,
                results: [{ fileName: reply.read }],
              },
            },
          ]
        : []),
      { ...base, id: EventId.make(id + ":completed"), type: "run.updated", payload: run },
      {
        ...base,
        id: EventId.make(id + ":checkpoint"),
        type: "checkpoint.captured",
        payload: {
          id: CheckpointId.make(id + ":checkpoint"),
          threadId,
          scopeId: CheckpointScopeId.make(threadId + ":scope"),
          nodeId,
          runId: id,
          parentCheckpointId: null,
          ordinalWithinScope: ordinal,
          appRunOrdinal: ordinal,
          ref: CheckpointRef.make("refs/checkpoints/" + id),
          status: "ready",
          files: reply.file
            ? [{ path: reply.file, kind: "modified", additions: ordinal, deletions: 0 }]
            : [],
          capturedAt: time,
        },
      },
    ];
    for (const event of events)
      stored.push({ sequence: stored.length + 1, commandId: null, event });
    return run;
  };

  const layer = Canvas.layer.pipe(
    Layer.provideMerge(CanvasRepository.layer),
    Layer.provideMerge(Sqlite.layerMemory),
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.mock(TextGeneration.TextGeneration)({
          generateCanvasBrief: () =>
            Effect.succeed({
              entries: [
                {
                  section: "decisions",
                  text: "Read in place",
                  sources: [{ source: 1, quote: "pinned text" }],
                },
                { section: "open", text: "Invented", sources: [{ source: 1, quote: "made up" }] },
              ],
            }),
        }),
        Layer.mock(ThreadLaunch.ThreadLaunchService)({
          launch: (input) =>
            Effect.sync(() => {
              launches.push(input);
              const threadId = input.threadId ?? ThreadId.make("thread:" + launches.length);
              const run = start(
                threadId,
                input.initialMessage?.messageId ?? MessageId.make("initial"),
              );
              return {
                threadId,
                projection: { ...projection(threadId), runs: [run] },
                resumed: false,
              };
            }),
        }),
        Layer.mock(ThreadManagement.ThreadManagementService)({
          getThreadRecords: (threadId) =>
            Effect.sync(() => ({
              ...projection(threadId),
              thread: { ...projection(threadId).thread, ...workspace },
              runs: runs.get(threadId) ?? [],
              messages: stored.flatMap(({ event }) =>
                event.type === "message.updated" && event.threadId === threadId
                  ? [event.payload]
                  : [],
              ),
              turnItems: stored.flatMap(({ event }) =>
                event.type === "turn-item.updated" && event.threadId === threadId
                  ? [event.payload]
                  : [],
              ),
              checkpoints: stored.flatMap(({ event }) =>
                event.type === "checkpoint.captured" && event.threadId === threadId
                  ? [event.payload]
                  : [],
              ),
            })),
          resolveRestartRunId: (_threadId, runId) => Effect.succeed(runId),
          awaitRunCheckpoint: (threadId, runId) =>
            Effect.gen(function* () {
              yield* capture;
              const event = stored.find(
                ({ event }) =>
                  event.type === "checkpoint.captured" &&
                  event.threadId === threadId &&
                  event.payload.runId === runId,
              )?.event;
              return {
                run: runs.get(threadId)?.find((entry) => entry.id === runId),
                checkpoint: event?.type === "checkpoint.captured" ? event.payload : undefined,
              };
            }),
          getThreadEventSequence: () => Effect.sync(() => stored.length),
          sendToThread: (input) =>
            Effect.sync(() => {
              sends.push(input);
              const run = start(input.threadId, input.messageId);
              return {
                dispatch: { sequence: stored.length, storedEvents: [] },
                message: {
                  id: input.messageId,
                  threadId: input.threadId,
                  runId: run.id,
                  nodeId: null,
                  role: "user",
                  createdBy: "user",
                  creationSource: "web",
                  text: input.text,
                  attachments: input.attachments,
                  streaming: false,
                  createdAt: time,
                  updatedAt: time,
                },
                run,
                turnItem: null,
                delivery: "started",
              } as const;
            }),
          streamStoredEventsFrom: (inlet) =>
            Stream.suspend(() =>
              Stream.fromIterable(
                stored
                  .filter(
                    ({ sequence, event }) =>
                      sequence > (inlet?.afterSequence ?? 0) &&
                      (inlet?.threadId === undefined || event.threadId === inlet.threadId),
                  )
                  .map(projectStoredEventForWire),
              ),
            ),
          dispatch: (command) =>
            Effect.sync(() => {
              if (command.type === "checkpoint.rollback") rollbacks.push(command);
              return { sequence: stored.length, storedEvents: [] };
            }),
        }),
        Layer.mock(CheckpointDiffQuery.CheckpointDiffQuery)({
          getTurnDiff: (input) =>
            Effect.sync(() => {
              diffQueries.push(input);
              return {
                ...input,
                diff: "diff --git a/src/main.ts b/src/main.ts\n--- a/src/main.ts\n+++ b/src/main.ts\n@@ -1 +1 @@\n-old\n+new\n",
              };
            }),
        }),
        ServerConfig.layerTest(process.cwd(), { prefix: "t3-canvas-test-" }),
      ),
    ),
    Layer.provideMerge(NodeServices.layer),
  );
  return { layer, replies, launches, sends, rollbacks, diffQueries, workspace };
}

function card(canvasId: CanvasId, id: string, promptText: string, x = 0): CanvasNode {
  return {
    id: CanvasNodeId.make(id),
    canvasId,
    kind: "prompt",
    promptText,
    position: { x, y: 0 },
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

function pull(
  canvasId: CanvasId,
  sourceNodeId: CanvasNodeId,
  targetNodeId: CanvasNodeId,
  selector?: CanvasEdge["selector"],
): CanvasEdge {
  return {
    id: CanvasEdgeId.make(sourceNodeId + ">" + targetNodeId),
    canvasId,
    sourceNodeId,
    targetNodeId,
    edgeKind: "context",
    ...(selector === undefined ? {} : { selector }),
  };
}

const settle = Effect.fn("test.settleCanvasTurn")(function* (
  service: Canvas.CanvasOrchestrationService["Service"],
  started: CanvasRunPromptResult,
) {
  const canvasId = started.delta.board.id;
  return yield* service.subscribe({ canvasId }).pipe(
    Stream.filter((event) => {
      if (event.type === "deleted") return false;
      const edges = event.type === "snapshot" ? event.snapshot.edges : event.delta.upsertEdges;
      return edges.some(
        (edge) => edge.id === started.edgeId && edge.toolSummary?.status !== "running",
      );
    }),
    Stream.runHead,
    Effect.map((result) => {
      if (result._tag !== "Some") throw new Error("Canvas turn did not settle");
      return result.value;
    }),
    Effect.andThen(service.get({ canvasId })),
  );
});

describe("CanvasOrchestrationService", () => {
  it.effect("persists graph state, revisions, rename, and cascading deletion", () => {
    const fixture = makeFixture();
    return Effect.gen(function* () {
      const service = yield* Canvas.CanvasOrchestrationService;
      const repository = yield* CanvasRepository.CanvasRepository;
      const sql = yield* SqlClient.SqlClient;
      const created = yield* service.create({ projectId, title: " Ideas " });
      const canvasId = created.board.id;
      const first = { ...card(canvasId, "first", "Start here"), width: 520, height: 340 };
      const second = card(canvasId, "second", "Follow up", 420);
      const wired = pull(canvasId, first.id, second.id);
      const preferredModel = {
        ...modelSelection,
        options: [{ id: "effort", value: "high" }],
      };
      const graph = yield* service.saveGraph({
        canvasId,
        viewport: { x: -32, y: 90, zoom: 0.75 },
        defaultModelSelection: preferredModel,
        createNodes: [first, second],
        upsertEdges: [wired],
      });
      expect(graph.revision).toBe(created.revision + 1);
      expect(graph.board.defaultModelSelection).toEqual(preferredModel);
      expect(graph.upsertNodes[0]).toMatchObject({ width: 520, height: 340 });
      expect(yield* repository.get(canvasId)).toEqual({
        board: graph.board,
        revision: graph.revision,
        nodes: graph.upsertNodes,
        edges: graph.upsertEdges,
      });
      expect(yield* service.rename({ canvasId, title: "Revised ideas" })).toMatchObject({
        title: "Revised ideas",
        nodeCount: 2,
        viewport: { x: -32, y: 90, zoom: 0.75 },
        defaultModelSelection: preferredModel,
      });
      expect((yield* service.list({ projectId })).boards.map(({ id }) => id)).toEqual([canvasId]);
      yield* service.saveGraph({ canvasId, deleteNodeIds: [first.id] });
      expect(yield* service.get({ canvasId })).toMatchObject({
        nodes: [second],
        edges: [],
      });
      expect(yield* service.remove({ canvasId })).toEqual({ deleted: true });
      expect(yield* sql`SELECT id FROM canvas_nodes WHERE canvas_id = ${canvasId}`).toEqual([]);
      expect(yield* Effect.flip(service.get({ canvasId }))).toMatchObject({
        _tag: "CanvasNotFoundError",
      });
    }).pipe(Effect.provide(fixture.layer));
  });

  it.effect("generates only on demand and includes the current brief only on mention", () => {
    const fixture = makeFixture();
    return Effect.gen(function* () {
      const service = yield* Canvas.CanvasOrchestrationService;
      const {
        board: { id: canvasId },
      } = yield* service.create({ projectId });
      yield* TestClock.setTime(DateTime.toEpochMillis(time) + 1000);
      const root = card(canvasId, "root", "Consider pinned text");
      yield* service.saveGraph({ canvasId, createNodes: [root] });
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE canvas_boards SET brief_json = ${JSON.stringify({ autoUpdate: true, entries: [{ section: "ideas" }] })} WHERE id = ${canvasId}`;
      const board = yield* service.get({ canvasId });
      expect(board.brief).toBeUndefined();
      expect(board.nodes[0]?.id).toBe(root.id);
      const { brief } = yield* service.updateBrief({ canvasId, modelSelection });
      expect(brief?.entries).toMatchObject([
        {
          section: "decisions",
          text: "Read in place",
          sources: [{ nodeId: root.id, quote: "pinned text" }],
        },
      ]);
      expect(withBrief("user@brief.com @briefly", brief)).toBe("user@brief.com @briefly");
      fixture.replies.push({ markdown: "Done" });
      const run = yield* service.runPrompt({
        canvasId,
        promptNodeId: root.id,
        promptText: "Consider pinned text using @brief.",
        modelSelection,
      });
      yield* settle(service, run);
      yield* TestClock.adjust("5 seconds");
      expect((yield* service.get({ canvasId })).brief).toEqual(brief);
      expect(fixture.launches[0]?.initialMessage?.text).toContain(
        "[decisions] Read in place\n  > pinned text",
      );
      yield* service.saveGraph({ canvasId, removeBriefEntryId: brief!.entries[0]!.id });
      expect((yield* service.get({ canvasId })).brief?.entries).toEqual([]);
      expect(
        (yield* service.updateBrief({ canvasId, modelSelection })).brief?.entries,
      ).toHaveLength(1);
    }).pipe(Effect.provide(fixture.layer));
  });

  it.effect("checks citations against visible request cards and live verbatim text", () => {
    const fixture = makeFixture();
    return Effect.gen(function* () {
      const service = yield* Canvas.CanvasOrchestrationService;
      const snapshot = yield* service.create({ projectId });
      const node = card(snapshot.board.id, "note", "");
      const note = {
        ...node,
        kind: "note" as const,
        title: "  Checkout ",
        markdown: "Allow “guest” checkout. Old.",
      };
      const request = briefRequest({
        ...snapshot,
        nodes: [
          note,
          { ...node, kind: "image", imageName: "photo.png" },
          { ...node, promptText: "hidden", collapsed: true },
          { ...node, promptText: "running", runStatus: "running" },
        ],
      });
      expect(request.nodes).toEqual([note]);
      expect(briefSourceText(note)).toBe("Checkout\n\nAllow “guest” checkout. Old.");
      const current = {
        ...snapshot,
        nodes: [{ ...note, markdown: "Allow “guest”\n checkout. New." }],
      };
      const source = (quote: string) => ({ source: 1, quote });
      const guest = source('Allow "guest" checkout.');
      const conflict = { section: "conflicts" as const, text: "Mismatch", sources: [guest, guest] };
      expect(
        buildBrief(
          current,
          request,
          {
            entries: [
              conflict,
              { section: "open", text: "Stale", sources: [source("Old."), source("New.")] },
            ],
          },
          timestamp,
        ),
      ).toBeUndefined();
      expect(buildBrief(current, request, { entries: [] }, timestamp)).toEqual({
        entries: [],
        updatedAt: timestamp,
      });
      expect(
        buildBrief(
          current,
          request,
          {
            entries: [
              { section: "decisions", text: "Guest checkout", sources: [guest] },
              { section: "decisions", text: "guest  checkout", sources: [source("Checkout")] },
              { ...conflict, sources: [guest, source("Checkout")] },
            ],
          },
          timestamp,
        )?.entries,
      ).toMatchObject([
        {
          section: "decisions",
          sources: [{ quote: "Allow “guest”\n checkout." }, { quote: "Checkout" }],
        },
        { section: "conflicts" },
      ]);
    }).pipe(Effect.provide(fixture.layer));
  });

  it.effect("resumes one whole response once and scopes sibling branches and fan-in", () => {
    const fixture = makeFixture();
    return Effect.gen(function* () {
      const service = yield* Canvas.CanvasOrchestrationService;
      const { board } = yield* service.create({ projectId });
      const canvasId = board.id;
      const root = card(canvasId, "root", "Fix the stream");
      yield* service.saveGraph({ canvasId, createNodes: [root] });
      fixture.replies.push({
        markdown: "## Stream\n\nPicked paragraph.\n\nUnpulled paragraph.",
        read: "src/worker.ts",
      });
      const run = yield* service.runPrompt({ canvasId, promptNodeId: root.id, modelSelection });
      expect(run.dispatchMode).toBe("FRESH_SCOPED_SESSION");
      expect(run.delta.upsertNodes.find(({ id }) => id === run.targetNodeId)?.runStatus).toBe(
        "running",
      );
      const final = yield* settle(service, run);
      expect(final.edges.find(({ id }) => id === run.edgeId)?.toolSummary).toMatchObject({
        status: "completed",
        totalCalls: 1,
        filesRead: ["src/worker.ts"],
      });

      const linear = card(canvasId, "linear", "Continue");
      const branch = card(canvasId, "branch", "Alternate");
      const sliced = card(canvasId, "sliced", "Explore only this");
      const fanin = card(canvasId, "fanin", "Combine");
      yield* service.saveGraph({
        canvasId,
        createNodes: [linear, branch, sliced, fanin],
        upsertEdges: [
          pull(canvasId, run.targetNodeId, linear.id, { kind: "whole_card" }),
          pull(canvasId, run.targetNodeId, branch.id, { kind: "whole_card" }),
          pull(canvasId, run.targetNodeId, sliced.id, {
            kind: "markdown_blocks",
            blockIds: ["p-1"],
          }),
          pull(canvasId, run.targetNodeId, fanin.id),
          pull(canvasId, root.id, fanin.id),
        ],
      });
      fixture.replies.push({ markdown: "## Followup\n\nDeep detail.\n\nIgnored detail." });
      const resumed = yield* service.runPrompt({
        canvasId,
        promptNodeId: linear.id,
        modelSelection,
      });
      expect(resumed).toMatchObject({ dispatchMode: "RESUME_HOT_SESSION", threadId: run.threadId });
      expect(
        resumed.delta.upsertNodes.find(({ id }) => id === run.targetNodeId)?.nativeRefConsumed,
      ).toBe(true);
      yield* settle(service, resumed);
      const deep = card(canvasId, "deep", "Zoom in further");
      yield* service.saveGraph({
        canvasId,
        createNodes: [deep],
        upsertEdges: [
          pull(canvasId, resumed.targetNodeId, deep.id, {
            kind: "markdown_blocks",
            blockIds: ["p-1"],
          }),
        ],
      });
      for (const prompt of [branch, sliced, fanin, deep]) {
        const result = yield* service.runPrompt({
          canvasId,
          promptNodeId: prompt.id,
          modelSelection,
        });
        expect(result.dispatchMode).toBe("FRESH_SCOPED_SESSION");
        yield* settle(service, result);
      }
      expect(fixture.sends.map(({ text }) => text)).toEqual(["Continue"]);
      const scoped = fixture.launches[2]?.initialMessage?.text;
      expect(scoped).toContain('Root Prompt: "Fix the stream" &gt; Stream');
      expect(scoped).toContain("Picked paragraph.");
      expect(scoped).toContain(
        "Upstream turn inspected: src/worker.ts (read directly if relevant).",
      );
      expect(scoped).not.toContain("Unpulled paragraph.");
      expect(fixture.launches[3]?.initialMessage?.text).toContain('index="2"');
      const deepScoped = fixture.launches[4]?.initialMessage?.text;
      expect(deepScoped).toContain(
        'Root Prompt: "Fix the stream" &gt; Prompt 2: "Continue" &gt; Followup',
      );
      expect(deepScoped).toContain("Deep detail.");
      expect(deepScoped).not.toContain("Ignored detail.");
    }).pipe(Effect.provide(fixture.layer));
  });

  it.effect(
    "updates a targeted standalone code block and rolls back without altering adjacent blocks",
    () => {
      const fixture = makeFixture();
      return Effect.gen(function* () {
        const service = yield* Canvas.CanvasOrchestrationService;
        const { board } = yield* service.create({ projectId });
        const canvasId = board.id;
        const root = card(canvasId, "root", "Show an example");
        const edit = card(canvasId, "edit", "Make it return 2");
        yield* service.saveGraph({ canvasId, createNodes: [root, edit] });
        const v1 = fence + "ts\nreturn 1;\n" + fence;
        const v2 = fence + "ts\nreturn 2;\n" + fence;
        fixture.replies.push(
          { markdown: "Intro.\n\n" + v1 + "\n\nAfter." },
          { markdown: v2, images: [{ data: "iVBORw0KGgo=" }] },
        );
        const original = yield* service.runPrompt({
          canvasId,
          promptNodeId: root.id,
          modelSelection,
        });
        yield* settle(service, original);
        yield* service.saveGraph({
          canvasId,
          upsertEdges: [
            pull(canvasId, original.targetNodeId, edit.id, {
              kind: "markdown_blocks",
              blockIds: ["code-1"],
            }),
          ],
        });
        const changed = yield* service.runPrompt({
          canvasId,
          promptNodeId: edit.id,
          modelSelection,
        });
        const updated = yield* settle(service, changed);
        expect(updated.nodes.some(({ id }) => id === changed.targetNodeId)).toBe(false);
        expect(updated.edges.find(({ id }) => id === changed.edgeId)).toMatchObject({
          targetNodeId: original.targetNodeId,
          edgeKind: "changes",
          producedCodeBlockId: "code-1",
          producedCodeVersion: 2,
        });
        expect(updated.nodes.find(({ id }) => id === original.targetNodeId)).toMatchObject({
          markdown: "Intro.\n\n" + v2 + "\n\nAfter.",
        });
        const image = updated.nodes.find((node) => node.kind === "image");
        if (!image) throw new Error("Missing code edit image");
        expect(updated.edges.find((edge) => edge.targetNodeId === image.id)?.sourceNodeId).toBe(
          original.targetNodeId,
        );
        const follow = card(canvasId, "follow", "Explain");
        yield* service.saveGraph({
          canvasId,
          createNodes: [follow],
          upsertEdges: [pull(canvasId, image.id, follow.id)],
        });
        const next = yield* service.runPrompt({
          canvasId,
          promptNodeId: follow.id,
          modelSelection,
        });
        yield* settle(service, next);
        expect(fixture.launches.at(-1)?.initialMessage?.text).toContain(
          'Prompt 2: "Make it return 2"',
        );
        const restored = yield* service.rollbackDiff({
          canvasId,
          nodeId: original.targetNodeId,
          codeBlockId: "code-1",
          version: 1,
        });
        const response = restored.upsertNodes.find(({ id }) => id === original.targetNodeId);
        expect(response?.markdown).toBe("Intro.\n\n" + v1 + "\n\nAfter.");
        expect(response?.parsedBlocks?.[1]).toMatchObject({
          activeCodeVersion: 1,
          codeVersions: [
            { version: 1, markdown: v1 },
            { version: 2, markdown: v2 },
          ],
        });
        expect(fixture.rollbacks).toEqual([]);
      }).pipe(Effect.provide(fixture.layer));
    },
  );

  it.effect(
    "materializes the first disk edit, appends the next checkpoint to the diff card, and dispatches rollback",
    () => {
      const fixture = makeFixture();
      return Effect.gen(function* () {
        const service = yield* Canvas.CanvasOrchestrationService;
        const { board } = yield* service.create({ projectId });
        const canvasId = board.id;
        const root = card(canvasId, "root", "Change the file");
        const refine = card(canvasId, "refine", "Refine the change");
        yield* service.saveGraph({ canvasId, createNodes: [root, refine] });
        fixture.replies.push(
          { markdown: "First change.", file: "src/main.ts" },
          { markdown: "Second change.", file: "src/main.ts" },
        );
        const first = yield* service.runPrompt({ canvasId, promptNodeId: root.id, modelSelection });
        const v1 = yield* settle(service, first);
        expect(v1.nodes.find(({ id }) => id === first.targetNodeId)).toMatchObject({
          kind: "diff",
          activeDiffVersion: 1,
          diffVersions: [
            { version: 1, threadId: first.threadId, summaryMarkdown: "First change." },
          ],
        });
        yield* service.saveGraph({
          canvasId,
          upsertEdges: [
            pull(canvasId, first.targetNodeId, refine.id, {
              kind: "diff_lines",
              filePath: "src/main.ts",
              startLine: 4,
              endLine: 6,
              patchExcerpt: "+ changed",
            }),
          ],
        });
        const second = yield* service.runPrompt({
          canvasId,
          promptNodeId: refine.id,
          modelSelection,
        });
        expect(second.dispatchMode).toBe("RESUME_HOT_SESSION");
        expect(fixture.sends[0]?.text).toBe(
          "Focus on src/main.ts:4-6:\n+ changed\n\nRefine the change",
        );
        const v2 = yield* settle(service, second);
        expect(v2.edges.some((edge) => edge.selector?.kind === "diff_lines")).toBe(false);
        expect(v2.edges.find(({ id }) => id === second.edgeId)).toMatchObject({
          targetNodeId: first.targetNodeId,
          edgeKind: "changes",
          producedDiffVersion: 2,
        });
        expect(v2.nodes.find(({ id }) => id === first.targetNodeId)).toMatchObject({
          activeDiffVersion: 2,
          diffVersions: [{ version: 1 }, { version: 2 }],
        });
        const compare = card(canvasId, "compare", "Compare");
        yield* service.saveGraph({
          canvasId,
          createNodes: [compare],
          upsertEdges: [
            pull(canvasId, first.targetNodeId, compare.id, {
              kind: "diff_files",
              filePaths: ["src/main.ts"],
            }),
            pull(canvasId, root.id, compare.id),
          ],
        });
        const fresh = yield* service.runPrompt({
          canvasId,
          promptNodeId: compare.id,
          modelSelection,
        });
        yield* settle(service, fresh);
        expect(fixture.diffQueries).toEqual([
          { threadId: first.threadId, fromTurnCount: 1, toTurnCount: 2, ignoreWhitespace: false },
        ]);
        expect(fixture.launches.at(-1)?.initialMessage?.text).toContain("+new");
        expect(
          yield* Effect.flip(
            service.rollbackDiff({ canvasId, nodeId: first.targetNodeId, version: 1 }),
          ),
        ).toMatchObject({ reason: "invalid_version" });
        expect(fixture.rollbacks).toHaveLength(0);
        fixture.workspace.worktreePath = "/isolated";
        const rolledBack = yield* service.rollbackDiff({
          canvasId,
          nodeId: first.targetNodeId,
          version: 1,
        });
        expect(
          rolledBack.upsertNodes.find(({ id }) => id === first.targetNodeId)?.activeDiffVersion,
        ).toBe(1);
        expect(
          briefSourceText(rolledBack.upsertNodes.find(({ id }) => id === first.targetNodeId)!),
        ).toBe("First change.");
        expect(fixture.rollbacks[0]).toMatchObject({
          type: "checkpoint.rollback",
          threadId: first.threadId,
          restoreFiles: true,
          checkpointId: first.runId + ":checkpoint",
        });
      }).pipe(Effect.provide(fixture.layer));
    },
  );

  it.effect(
    "recovers a pending turn after server restart and waits for its late checkpoint exactly once",
    () => {
      const hold = Deferred.makeUnsafe<void>();
      const fixture = makeFixture(Deferred.await(hold));
      return Effect.gen(function* () {
        const { canvasId, started } = yield* Effect.gen(function* () {
          const service = yield* Canvas.CanvasOrchestrationService;
          const {
            board: { id: canvasId },
          } = yield* service.create({ projectId });
          const prompt = card(canvasId, "change", "Change a file");
          yield* service.saveGraph({ canvasId, createNodes: [prompt] });
          fixture.replies.push({ markdown: "Made a change.", file: "src/main.ts" });
          const started = yield* service.runPrompt({
            canvasId,
            promptNodeId: prompt.id,
            modelSelection,
          });
          yield* TestClock.adjust("5 seconds");
          expect(
            (yield* service.get({ canvasId })).nodes.find(
              (node) => node.id === started.targetNodeId,
            ),
          ).toMatchObject({ runStatus: "running", markdown: "Made a change." });
          return { canvasId, started };
        }).pipe(Effect.provide(Layer.fresh(Canvas.layer)), Effect.scoped);
        const service = yield* Canvas.CanvasOrchestrationService;
        yield* service.get({ canvasId });
        yield* TestClock.adjust("5 seconds");
        yield* Deferred.succeed(hold, undefined);
        const done = yield* settle(service, started);
        expect(done.nodes.find((node) => node.id === started.targetNodeId)).toMatchObject({
          kind: "diff",
          runStatus: "completed",
          diffVersions: [{ version: 1, summaryMarkdown: "Made a change." }],
        });
        expect(fixture.launches).toHaveLength(1);
        expect(fixture.sends).toHaveLength(0);
      }).pipe(Effect.provide(fixture.layer));
    },
  );

  it.effect("collapses and expands a Zettel while preserving the original graph", () => {
    const fixture = makeFixture();
    return Effect.gen(function* () {
      const service = yield* Canvas.CanvasOrchestrationService;
      const { board } = yield* service.create({ projectId });
      const canvasId = board.id;
      const root = card(canvasId, "root", "Investigate rendering", 0);
      const output = {
        ...card(canvasId, "output", "", 420),
        kind: "response",
        markdown: "## Streaming\n\n[Renderer](./src/render.ts:10)",
      } satisfies CanvasNode;
      const next = card(canvasId, "next", "Build on this", 840);
      const original = pull(canvasId, output.id, next.id, { kind: "whole_card" });
      yield* service.saveGraph({
        canvasId,
        createNodes: [root, output, next, card(canvasId, "other", "Separate question")],
        upsertEdges: [
          original,
          pull(canvasId, output.id, CanvasNodeId.make("other")),
          pull(canvasId, root.id, CanvasNodeId.make("other")),
        ],
      });
      const collapsed = yield* service.collapseToZettel({
        canvasId,
        nodeIds: [root.id, output.id],
      });
      const zettel = collapsed.upsertNodes.find(({ kind }) => kind === "zettel");
      expect(zettel).toMatchObject({
        position: { x: 210, y: 0 },
        zettelChildNodeIds: [root.id, output.id],
        zettelReferencedFiles: ["./src/render.ts"],
      });
      if (!zettel) throw new Error("Expected a Zettel");
      expect(collapsed.upsertNodes.find(({ id }) => id === output.id)).toMatchObject({
        collapsed: true,
        tuckedIntoNodeId: zettel.id,
      });
      expect(collapsed.upsertEdges).toContainEqual(
        expect.objectContaining({ sourceNodeId: zettel.id, targetNodeId: next.id }),
      );
      const other = CanvasNodeId.make("other");
      const proxies = collapsed.upsertEdges.filter(
        (edge) => edge.sourceNodeId === zettel.id && edge.targetNodeId === other,
      );
      expect(proxies).toHaveLength(1);
      const proxy = proxies[0];
      if (!proxy) throw new Error("Expected group wire");
      yield* service.saveGraph({ canvasId, deleteEdgeIds: [proxy.id] });
      yield* settle(
        service,
        yield* service.runPrompt({ canvasId, promptNodeId: other, modelSelection }),
      );
      expect(fixture.launches[0]?.initialMessage?.text).not.toContain("Streaming");
      yield* service.expandZettel({ canvasId, zettelNodeId: zettel.id });
      const expanded = yield* service.get({ canvasId });
      expect(expanded.nodes.find(({ id }) => id === output.id)).toMatchObject({
        collapsed: false,
        position: output.position,
      });
      expect(expanded.nodes.some(({ id }) => id === zettel.id)).toBe(false);
      expect(expanded.edges.filter((edge) => edge.edgeKind === "context")).toEqual([original]);
    }).pipe(Effect.provide(fixture.layer));
  });

  it.effect("scopes note slices until the body changes and keeps whole-note wires current", () => {
    const fixture = makeFixture();
    return Effect.gen(function* () {
      const service = yield* Canvas.CanvasOrchestrationService;
      const { board } = yield* service.create({ projectId });
      const canvasId = board.id;
      const note = {
        ...card(canvasId, "note", ""),
        kind: "note",
        title: "Draft",
        markdown: "## Start\n\nFirst paragraph.\n\n## End\n\nOnly the selected words here.",
      } satisfies CanvasNode;
      const scoped = card(canvasId, "scoped", "Compare these passages");
      const whole = card(canvasId, "whole", "Read it all");
      const section = pull(canvasId, note.id, scoped.id, {
        kind: "markdown_blocks",
        blockIds: ["h2-0", "p-1"],
      });
      const span = {
        ...pull(canvasId, note.id, scoped.id, {
          kind: "markdown_span",
          blockId: "p-3",
          selectedText: "selected words",
          headingTrail: ["End"],
        }),
        id: CanvasEdgeId.make("span"),
      };
      const full = pull(canvasId, note.id, whole.id, { kind: "whole_card" });
      yield* service.saveGraph({
        canvasId,
        createNodes: [note, scoped, whole],
        upsertEdges: [section, span, full],
      });
      yield* service.saveGraph({
        canvasId,
        edit: { type: "note", id: note.id, title: "Notes", markdown: note.markdown },
        layout: [{ id: note.id, position: { x: 80, y: 20 }, width: 432, height: 260 }],
      });
      const run = yield* service.runPrompt({ canvasId, promptNodeId: scoped.id, modelSelection });
      yield* settle(service, run);
      const packet = fixture.launches[0]?.initialMessage?.text;
      expect(packet).toContain("## Start");
      expect(packet).toContain("First paragraph.");
      expect(packet).not.toContain("## End");
      expect(packet).toContain("<breadcrumb>Notes &gt; End</breadcrumb>");
      expect(packet).toContain("selected words");
      expect(packet).not.toContain("Only the selected words here.");

      const edited = yield* service.saveGraph({
        canvasId,
        edit: {
          type: "note",
          id: note.id,
          title: "Notes",
          markdown: "New opening.\n\n" + note.markdown,
        },
        upsertEdges: [section],
      });
      expect(
        (yield* service.get({ canvasId })).edges.filter(
          ({ sourceNodeId }) => sourceNodeId === note.id,
        ),
      ).toEqual([full]);
      expect(edited.upsertNodes.find(({ id }) => id === note.id)?.parsedBlocks?.[0]?.markdown).toBe(
        "New opening.",
      );
      yield* service.saveGraph({ canvasId, edit: { type: "note", id: note.id, title: "Renamed" } });
      const moved = yield* service.saveGraph({
        canvasId,
        layout: [{ id: note.id, position: { x: 500, y: 0 }, height: null }],
      });
      expect(moved.upsertNodes).toHaveLength(0);
      expect(moved.layout).toMatchObject([{ id: note.id, position: { x: 500, y: 0 } }]);
      const movedNote = (yield* service.get({ canvasId })).nodes.find(
        (node) => node.id === note.id,
      );
      expect(movedNote).toMatchObject({
        markdown: "New opening.\n\n" + note.markdown,
        width: 432,
        position: { x: 500, y: 0 },
      });
      expect(movedNote?.height).toBeUndefined();
      expect(
        yield* Effect.flip(service.saveGraph({ canvasId, createNodes: [note] })),
      ).toMatchObject({ reason: "invalid_graph" });
      const next = yield* service.runPrompt({ canvasId, promptNodeId: whole.id, modelSelection });
      yield* settle(service, next);
      expect(fixture.launches[1]?.initialMessage?.text).toContain("New opening.");
      expect(fixture.launches[1]?.initialMessage?.text).toContain("Only the selected words here.");
    }).pipe(Effect.provide(fixture.layer));
  });

  it.effect("keeps generated images on the board and sends them as independent references", () => {
    const fixture = makeFixture();
    return Effect.gen(function* () {
      const service = yield* Canvas.CanvasOrchestrationService;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const file = path.join(yield* fs.makeTempDirectoryScoped(), "a tree.png");
      const data = "iVBORw0KGgo=";
      yield* fs.writeFile(file, Buffer.from(data, "base64"));
      const { board } = yield* service.create({ projectId });
      const canvasId = board.id;
      const prompt = card(canvasId, "ideas", "Show three ideas");
      const text = "A tree.\n\n![reference](https://example.org/reference.png)";
      fixture.replies.push({
        markdown: text + "\n\n![](<" + file + ">)",
        images: [{ path: file }, { path: file }, { data }, { data }],
      });
      yield* service.saveGraph({ canvasId, createNodes: [prompt] });
      const started = yield* service.runPrompt({
        canvasId,
        promptNodeId: prompt.id,
        modelSelection,
      });
      const result = yield* settle(service, started);
      expect(result.nodes.find(({ kind }) => kind === "response")?.markdown).toBe(text);
      const images = result.nodes
        .filter(({ kind }) => kind === "image")
        .sort((a, b) => (a.imageName ?? "").localeCompare(b.imageName ?? ""));
      expect(images).toHaveLength(3);
      const parent = result.nodes.find(({ id }) => id === started.targetNodeId);
      if (!parent) throw new Error("Missing response");
      expect(images[0]?.position.x).toBeGreaterThan(parent.position.x + 384);
      expect(images[0]?.position.y).toBe(parent.position.y);
      expect(new Set(images.map((image) => image.position.x)).size).toBe(1);
      expect(
        result.edges.filter((edge) => edge.toolSummary).map((edge) => edge.sourceNodeId),
      ).toEqual([prompt.id]);
      for (const [index, image] of images.entries()) {
        const previous = images[index - 1];
        if (previous) expect(image.position.y).toBeGreaterThan(previous.position.y + 408);
        expect(result.edges.find((edge) => edge.targetNodeId === image.id)).toMatchObject({
          edgeKind: "spawn",
          sourceNodeId: parent.id,
          sourceHandle: "artifact-out",
          targetHandle: "artifact-in",
        });
      }
      yield* fs.remove(file);

      const variation = {
        ...card(canvasId, "variation", "Combine these"),
        imageAspectRatio: "3:2" as const,
      };
      yield* service.saveGraph({
        canvasId,
        createNodes: [variation],
        upsertEdges: images.map((image) => pull(canvasId, image.id, variation.id)),
      });
      const generator = { ...modelSelection, model: "image-model" };
      fixture.replies.push({ markdown: "", images: [{ data }] });
      const next = yield* service.runPrompt({
        canvasId,
        promptNodeId: variation.id,
        modelSelection: generator,
      });
      const combined = yield* settle(service, next);
      expect(combined.board.defaultModelSelection).toEqual(modelSelection);
      expect(combined.nodes.find(({ id }) => id === next.targetNodeId)?.kind).toBe("image");
      expect(combined.nodes.filter(({ kind }) => kind === "image")).toHaveLength(4);
      const message = fixture.launches[1]?.initialMessage;
      expect(message?.text).toContain("3:2");
      expect(message?.attachments).toHaveLength(3);
      expect(message?.text).toContain('Root Prompt: "Show three ideas"');
      expect(message?.text).not.toContain("A tree.");
      expect(message?.attachments?.[0]?.id).not.toBe(images[0]?.imageAttachmentId);

      const direct = { ...card(canvasId, "direct", "An oak"), imageAspectRatio: "auto" as const };
      yield* service.saveGraph({ canvasId, createNodes: [direct] });
      yield* fs.writeFile(file, Buffer.from(data, "base64"));
      fixture.replies.push({ markdown: "![](<" + file + ">)", images: [{ path: file }] });
      const generated = yield* service.runPrompt({
        canvasId,
        promptNodeId: direct.id,
        modelSelection: generator,
      });
      const done = yield* settle(service, generated);
      expect(done.nodes.find(({ id }) => id === direct.id)?.tuckedIntoNodeId).toBe(
        generated.targetNodeId,
      );
      expect(done.nodes.find(({ id }) => id === generated.targetNodeId)?.position).toEqual(
        direct.position,
      );
      expect(done.nodes.filter(({ kind }) => kind === "response")).toHaveLength(1);
      expect(done.edges.find((edge) => edge.targetNodeId === generated.targetNodeId)).toMatchObject(
        {
          sourceNodeId: direct.id,
          toolSummary: { runId: generated.runId },
        },
      );

      const third = images.find((image) => image.imageName === "image-3.png");
      if (!third) throw new Error("Missing third image");
      for (const explicit of [false, true]) {
        const follow = card(canvasId, explicit ? "both" : "single", "Describe it");
        yield* service.saveGraph({
          canvasId,
          createNodes: [follow],
          upsertEdges: [
            pull(canvasId, third.id, follow.id),
            ...(explicit ? [pull(canvasId, parent.id, follow.id)] : []),
          ],
        });
        const run = yield* service.runPrompt({ canvasId, promptNodeId: follow.id, modelSelection });
        yield* settle(service, run);
        expect(run.dispatchMode).toBe("FRESH_SCOPED_SESSION");
        const sent = fixture.launches.at(-1)?.initialMessage;
        expect(sent?.text).toContain('Root Prompt: "Show three ideas"');
        expect(sent?.text.match(/A tree\./g)).toHaveLength(1);
        expect(sent?.text).toMatch(/A tree\.[\s\S]*image-3\.png/);
        expect(sent?.text).not.toMatch(/image-[12]\.png/);
        expect(sent?.attachments.map((image) => image.name)).toEqual(["image-3.png"]);
      }
    }).pipe(Effect.scoped, Effect.provide(fixture.layer));
  });

  it.effect("includes the parent diff and file hints when pulling its generated image", () => {
    const fixture = makeFixture();
    return Effect.gen(function* () {
      const service = yield* Canvas.CanvasOrchestrationService;
      const { board } = yield* service.create({ projectId });
      const canvasId = board.id;
      const root = card(canvasId, "root", "Change the design");
      const follow = card(canvasId, "follow", "Describe this");
      yield* service.saveGraph({ canvasId, createNodes: [root, follow] });
      fixture.replies.push({
        markdown: "Changed.",
        file: "src/main.ts",
        images: [{ data: "iVBORw0KGgo=" }],
      });
      const run = yield* service.runPrompt({ canvasId, promptNodeId: root.id, modelSelection });
      const result = yield* settle(service, run);
      const image = result.nodes.find((node) => node.kind === "image");
      if (!image) throw new Error("Missing diff image");
      expect(result.edges.find((edge) => edge.targetNodeId === image.id)).toMatchObject({
        sourceNodeId: run.targetNodeId,
        targetHandle: "artifact-in",
      });
      yield* service.saveGraph({ canvasId, upsertEdges: [pull(canvasId, image.id, follow.id)] });
      const next = yield* service.runPrompt({ canvasId, promptNodeId: follow.id, modelSelection });
      yield* settle(service, next);
      const packet = fixture.launches.at(-1)?.initialMessage?.text;
      expect(packet).toContain("+new");
      expect(packet?.split('scope="image"')[1]).toContain("Upstream turn inspected: src/main.ts");
    }).pipe(Effect.scoped, Effect.provide(fixture.layer));
  });

  it.effect("keeps the image prompt editable when the provider returns only text", () => {
    const fixture = makeFixture();
    return Effect.gen(function* () {
      const service = yield* Canvas.CanvasOrchestrationService;
      const { board } = yield* service.create({ projectId });
      const canvasId = board.id;
      const prompt = { ...card(canvasId, "tree", "An oak"), imageAspectRatio: "auto" as const };
      yield* service.saveGraph({ canvasId, createNodes: [prompt] });
      const markdown = "Image generation is unavailable on this account.";
      fixture.replies.push({ markdown });
      const started = yield* service.runPrompt({
        canvasId,
        promptNodeId: prompt.id,
        modelSelection,
      });
      const result = yield* settle(service, started);
      expect(result.nodes.find(({ id }) => id === prompt.id)?.tuckedIntoNodeId).toBeUndefined();
      expect(result.nodes.find(({ id }) => id === started.targetNodeId)).toMatchObject({
        kind: "response",
        markdown,
        runStatus: "failed",
        runError: "image_generation_failed",
      });
      expect(result.edges[0]?.toolSummary?.status).toBe("failed");
    }).pipe(Effect.provide(fixture.layer));
  });

  it.effect("sends note context with an independent image attachment per turn", () => {
    const fixture = makeFixture();
    return Effect.gen(function* () {
      const service = yield* Canvas.CanvasOrchestrationService;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { attachmentsDir } = yield* ServerConfig.ServerConfig;
      const uploadedId = ChatAttachmentId.make(createPendingAttachmentId());
      const uploadedPath = path.join(attachmentsDir, uploadedId + ".png");
      yield* fs.makeDirectory(attachmentsDir, { recursive: true });
      yield* fs.writeFile(uploadedPath, Uint8Array.of(1, 2, 3));

      const { board } = yield* service.create({ projectId });
      const canvasId = board.id;
      const image = {
        ...card(canvasId, "image", ""),
        kind: "image",
        imageAttachmentId: uploadedId,
        imageName: "mockup.png",
      } satisfies CanvasNode;
      const note = {
        ...card(canvasId, "note", "", -420),
        kind: "note",
        title: "Design brief",
        markdown: "Keep the **green** header.",
      } satisfies CanvasNode;
      const first = card(canvasId, "first", "Compare the mockup", 420);
      const second = card(canvasId, "second", "Describe the mockup", 420);
      const saved = yield* service.saveGraph({
        canvasId,
        createNodes: [image, note, first, second],
        upsertEdges: [
          pull(canvasId, image.id, first.id),
          pull(canvasId, image.id, second.id),
          pull(canvasId, note.id, first.id),
        ],
      });
      const savedImageId = saved.upsertNodes.find(({ id }) => id === image.id)?.imageAttachmentId;
      expect(savedImageId).toBeDefined();
      expect(savedImageId).not.toBe(uploadedId);
      yield* fs.remove(uploadedPath);
      for (const prompt of [first, second]) {
        const run = yield* service.runPrompt({
          canvasId,
          promptNodeId: prompt.id,
          modelSelection,
        });
        expect(run.dispatchMode).toBe("FRESH_SCOPED_SESSION");
        yield* settle(service, run);
      }
      const attachments = fixture.launches.map(
        ({ initialMessage }) => initialMessage?.attachments[0],
      );
      expect(attachments).toMatchObject([
        { type: "image", name: "mockup.png", mimeType: "image/png", sizeBytes: 3 },
        { type: "image", name: "mockup.png", mimeType: "image/png", sizeBytes: 3 },
      ]);
      expect(attachments[0]?.id).not.toBe(attachments[1]?.id);
      expect(attachments[0]?.id).not.toBe(savedImageId);
      const packet = fixture.launches[0]?.initialMessage?.text;
      expect(packet).toContain(
        '<canvas_context>\n  <slice index="1" source_card="note" scope="whole_card">',
      );
      expect(packet).toContain("<breadcrumb>Design brief</breadcrumb>");
      expect(packet).toContain(note.markdown);
      expect(packet).toContain('<slice index="2" source_card="image" scope="image">');
      expect(packet).toContain("<caption_or_filename>mockup.png</caption_or_filename>");
      expect(packet).toContain("User Prompt: Compare the mockup");
    }).pipe(Effect.provide(fixture.layer));
  });
});
