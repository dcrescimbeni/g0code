import * as ServerSettings from "../serverSettings.ts";
import * as NodeSqlite from "node:sqlite";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as AgentSessionScanner from "../project/AgentSessionScanner.ts";
import * as ProjectService from "../project/ProjectService.ts";
import { CARD_WIDTH, isCanvasNodeVisible } from "@t3tools/shared/canvasGraph";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import { describe, expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  AgentSessionScanError,
  ProviderThreadId,
  ProviderTurnId,
  RunAttemptId,
  ProviderDriverKind,
  CanvasEdgeId,
  ChatAttachmentId,
  ComposerContextId,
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
  type OrchestrationV2TurnItem,
  ProjectId,
  ProviderInstanceId,
  RunId,
  RuntimeRequestId,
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
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import { createAttachmentId, createPendingAttachmentId } from "../attachmentStore.ts";
import * as CheckpointDiffQuery from "../checkpointing/CheckpointDiffQuery.ts";
import * as ServerConfig from "../config.ts";
import { projectStoredEventForWire } from "../orchestration-v2/WireProjection.ts";
import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as CanvasRepository from "../persistence/CanvasRepository.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as Canvas from "./CanvasOrchestrationService.ts";
import { contextSlices } from "./canvasContext.ts";
import { makeCanvasTurn } from "./canvasTurn.ts";
import { setLocalT3SessionsDbPathOverride } from "./localT3Sessions.ts";

const projectId = ProjectId.make("canvas-project");
const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "test-model" };
const time = DateTime.makeUnsafe("2026-12-11T00:00:00Z");
const timestamp = DateTime.formatIso(time);
const fence = "\x60\x60\x60";

function projection(threadId: ThreadId) {
  return ProjectionStore.emptyProjection({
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

function assistantNode(run: OrchestrationV2Run) {
  if (!run.rootNodeId) throw new Error("Missing run root");
  return {
    id: NodeId.make("node:provider:codex:native-item:" + run.rootNodeId),
    threadId: run.threadId,
    runId: run.id,
    parentNodeId: run.rootNodeId,
    rootNodeId: run.rootNodeId,
    kind: "assistant_message" as const,
    status: "completed" as const,
    countsForRun: true,
    providerThreadId: run.providerThreadId,
    providerTurnId: ProviderTurnId.make("turn:" + run.rootNodeId),
    nativeItemRef: null,
    runtimeRequestId: null,
    checkpointScopeId: null,
    startedAt: time,
    completedAt: time,
  };
}

function makeFixture(
  capture: Effect.Effect<void> = Effect.void,
  streamDomainEvents: Stream.Stream<OrchestrationV2DomainEvent> = Stream.empty,
) {
  const imported = new Map<ThreadId, ReturnType<typeof projection>>();
  const native: AgentSessionScanner.AgentSessionRecentThread[] = [];
  const scans: string[] = [];
  const scan = { fail: false };
  const titleRequests: string[] = [];
  const titles = { result: Effect.succeed({ title: "New thread" }) };
  const pages = new Map<string, string>();
  const replies: Array<{
    markdown: string;
    file?: string;
    externalFile?: string;
    read?: string;
    images?: Array<{ path: string } | { data: string }>;
    renders?: string[];
    pending?: boolean;
    delegate?: boolean;
    imageChild?: boolean;
    delegatedChildren?: Array<{
      driver?: string;
      status?: "completed" | "failed" | "cancelled";
      images?: Array<{ path: string } | { data: string }>;
      renders?: string[];
      nestedAntigravityImages?: Array<{ path: string } | { data: string }>;
    }>;
  }> = [];
  const workspace: { worktreePath: string | null } = { worktreePath: null };
  const diffQueries: OrchestrationGetTurnDiffInput[] = [];
  const launches: ThreadLaunch.ThreadLaunchInput[] = [];
  const sends: ThreadManagement.ThreadManagementSendInput[] = [];
  const interrupts: ThreadManagement.ThreadManagementInterruptInput[] = [];
  const rollbacks: Array<{ threadId: ThreadId; checkpointId: CheckpointId }> = [];
  const runs = new Map<ThreadId, ReadonlyArray<OrchestrationV2Run>>();
  const stored: OrchestrationV2StoredEvent[] = [];
  const pendingEvents = new Map<
    RunId,
    {
      readonly deferred: Deferred.Deferred<void>;
      readonly threadId: ThreadId;
      readonly run: OrchestrationV2Run;
    }
  >();

  const start = (threadId: ThreadId, messageId: MessageId): OrchestrationV2Run => {
    const previous = runs.get(threadId) ?? [];
    const ordinal = previous.length + 1;
    const id = RunId.make(threadId + ":run:" + ordinal);
    const nodeId = NodeId.make(id + ":node");
    const reply = replies.shift() ?? { markdown: "Done." };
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
      ...(reply.delegate
        ? {
            delegatedCompletion: {
              disposition: "open" as const,
              nextGeneration: 2,
              delivery: {
                generation: 1,
                messageId: MessageId.make(id + ":wake"),
                taskIds: [nodeId],
              },
            },
          }
        : {}),
      status: reply.pending ? "running" : "completed",
      requestedAt: time,
      startedAt: time,
      completedAt: reply.pending ? null : time,
      checkpointId: null,
      contextHandoffId: null,
    };
    runs.set(threadId, [...previous, run]);
    const base = { threadId, runId: id, nodeId, occurredAt: time };
    if (reply.pending || reply.delegate) {
      const deferred = Deferred.makeUnsafe<void>();
      pendingEvents.set(id, { deferred, threadId, run });
    }
    if (reply.pending) {
      if (reply.markdown) {
        stored.push({
          sequence: stored.length + 1,
          commandId: null,
          event: {
            ...base,
            id: EventId.make(id + ":partial"),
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
              streaming: true,
              createdAt: time,
              updatedAt: time,
            },
          },
        });
      }
      return run;
    }
    const changedFile = reply.file ?? reply.externalFile;
    const tools = reply.file ? [undefined, ...(reply.images ?? [])] : (reply.images ?? []);
    const node = assistantNode(run);
    const events: OrchestrationV2DomainEvent[] = [
      {
        ...base,
        nodeId: node.id,
        id: EventId.make(id + ":assistant-node"),
        type: "node.updated",
        payload: node,
      },
      {
        ...base,
        nodeId: node.id,
        id: EventId.make(id + ":message"),
        type: "message.updated",
        payload: {
          id: MessageId.make(id + ":answer"),
          threadId,
          runId: id,
          nodeId: node.id,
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
      ...tools.map((image, index): OrchestrationV2DomainEvent => ({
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
          toolName: image ? "generate" : "write",
          input: {},
          ...(image === undefined
            ? {}
            : "path" in image
              ? { generatedImage: image }
              : {
                  generatedImage: "output",
                  output: {
                    content: [{ type: "image", mimeType: "image/png", data: image.data }],
                  },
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
          files: changedFile
            ? [{ path: changedFile, kind: "modified", additions: ordinal, deletions: 0 }]
            : [],
          capturedAt: time,
        },
      },
    ];
    const pageTool = (owner: ThreadId, title: string): OrchestrationV2TurnItem => {
      const attachmentId = createAttachmentId(owner, "html")!;
      pages.set(attachmentId, title);
      return {
        id: TurnItemId.make(attachmentId),
        type: "dynamic_tool",
        threadId: owner,
        nodeId,
        runId: owner === threadId ? id : null,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: tools.length + pages.size,
        status: "completed",
        title: null,
        startedAt: time,
        completedAt: time,
        updatedAt: time,
        toolName: "t3-code.html_render",
        input: {},
        output: { htmlRender: { attachmentId, title, height: 540 } },
      };
    };
    for (const title of reply.renders ?? []) {
      const payload = pageTool(threadId, title);
      events.push({ ...base, id: EventId.make(payload.id), type: "turn-item.updated", payload });
    }
    if (reply.imageChild) {
      const image = events.find((event) => event.type === "turn-item.updated");
      if (!image || image.payload.type !== "dynamic_tool") throw new Error("Missing image tool");
      const childThreadId = ThreadId.make(id + ":child");
      const item = image.payload;
      events[events.indexOf(image)] = {
        ...image,
        id: EventId.make(id + ":child"),
        payload: {
          ...item,
          id: TurnItemId.make(id + ":child"),
          type: "subagent",
          subagentId: nodeId,
          origin: "provider_native",
          driver: ProviderDriverKind.make("antigravity"),
          providerInstanceId: modelSelection.instanceId,
          childThreadId,
          prompt: "Draw",
          title: "image-generator",
          result: null,
        },
      };
      imported.set(childThreadId, {
        ...projection(childThreadId),
        turnItems: [
          { ...image.payload, threadId: childThreadId, runId: null, toolName: "generate_image" },
        ],
      });
    }
    if (reply.delegatedChildren?.length) {
      const makeImageTool = (
        ownerThreadId: ThreadId,
        toolId: string,
        image: { path: string } | { data: string },
        ordinalIndex: number,
      ) => ({
        id: TurnItemId.make(toolId),
        type: "dynamic_tool" as const,
        threadId: ownerThreadId,
        nodeId,
        runId: null,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: ordinalIndex + 1,
        status: "completed" as const,
        title: null,
        startedAt: time,
        completedAt: time,
        updatedAt: time,
        toolName: "imagegen",
        input: {},
        ...("path" in image
          ? { generatedImage: image }
          : {
              generatedImage: "output" as const,
              output: { content: [{ type: "image", mimeType: "image/png", data: image.data }] },
            }),
      });
      for (const [childIndex, child] of reply.delegatedChildren.entries()) {
        const childThreadId = ThreadId.make(id + ":delegate:" + childIndex);
        const childNodeId = NodeId.make(id + ":delegate-node:" + childIndex);
        events.push({
          ...base,
          id: EventId.make(id + ":delegate-item:" + childIndex),
          type: "turn-item.updated",
          payload: {
            id: TurnItemId.make(id + ":delegate-item:" + childIndex),
            type: "subagent",
            threadId,
            nodeId: childNodeId,
            runId: id,
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: childIndex + 1,
            status: child.status ?? "completed",
            title: "Delegated task",
            startedAt: time,
            completedAt: time,
            updatedAt: time,
            subagentId: childNodeId,
            origin: "app_owned",
            driver: ProviderDriverKind.make(child.driver ?? "codex"),
            providerInstanceId: modelSelection.instanceId,
            childThreadId,
            prompt: "Generate mockups",
            result: null,
          },
        });
        const childTurnItems: OrchestrationV2TurnItem[] = (child.images ?? []).map(
          (image, imageIndex) =>
            makeImageTool(childThreadId, childThreadId + ":img:" + imageIndex, image, imageIndex),
        );
        for (const title of child.renders ?? [])
          childTurnItems.push(pageTool(childThreadId, title));
        if (child.nestedAntigravityImages?.length) {
          const grandChildThreadId = ThreadId.make(childThreadId + ":ag");
          const grandChildNodeId = NodeId.make(childThreadId + ":ag-node");
          childTurnItems.push({
            id: TurnItemId.make(childThreadId + ":ag-item"),
            type: "subagent",
            threadId: childThreadId,
            nodeId: grandChildNodeId,
            runId: null,
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: childTurnItems.length + 1,
            status: "idle",
            title: "image-generator",
            startedAt: time,
            completedAt: null,
            updatedAt: time,
            subagentId: grandChildNodeId,
            origin: "provider_native",
            driver: ProviderDriverKind.make("antigravity"),
            providerInstanceId: modelSelection.instanceId,
            childThreadId: grandChildThreadId,
            prompt: "Draw",
            result: null,
          });
          imported.set(grandChildThreadId, {
            ...projection(grandChildThreadId),
            turnItems: child.nestedAntigravityImages.map((image, imageIndex) =>
              makeImageTool(
                grandChildThreadId,
                grandChildThreadId + ":img:" + imageIndex,
                image,
                imageIndex,
              ),
            ),
          });
        }
        imported.set(childThreadId, {
          ...projection(childThreadId),
          turnItems: childTurnItems,
        });
      }
    }
    for (const event of events)
      stored.push({ sequence: stored.length + 1, commandId: null, event });
    return run;
  };

  const deliver = Effect.fnUntraced(function* (parentRunId: RunId, stop = false) {
    const entry = pendingEvents.get(parentRunId);
    const delivery = entry?.run.delegatedCompletion?.delivery;
    if (!entry || !delivery) throw new Error("No pending delivery");
    const { threadId, run } = entry;
    pendingEvents.delete(parentRunId);
    const updated: OrchestrationV2Run = {
      ...run,
      delegatedCompletion: {
        disposition: stop ? "stopped" : "open",
        nextGeneration: 2,
        delivery: null,
      },
    };
    runs.set(
      threadId,
      (runs.get(threadId) ?? []).map((r) => (r.id === run.id ? updated : r)),
    );
    stored.push({
      sequence: stored.length + 1,
      commandId: null,
      event: {
        id: EventId.make(run.id + ":released"),
        threadId,
        runId: run.id,
        occurredAt: time,
        type: "run.updated",
        payload: updated,
      },
    });
    const wake = stop ? undefined : start(threadId, delivery.messageId);
    if (wake)
      stored.push({
        sequence: stored.length + 1,
        commandId: null,
        event: {
          id: EventId.make(wake.id + ":delivery"),
          threadId,
          runId: wake.id,
          occurredAt: time,
          type: "message.updated",
          payload: {
            id: delivery.messageId,
            role: "user",
            threadId,
            runId: wake.id,
            nodeId: wake.rootNodeId,
            text: "Child finished",
            attachments: [],
            streaming: false,
            createdBy: "agent",
            creationSource: "server",
            createdAt: time,
            updatedAt: time,
            delegatedCompletion: { parentRunId, generation: 1, taskIds: delivery.taskIds },
          },
        },
      });
    yield* Deferred.succeed(entry.deferred, undefined);
    return wake;
  });

  const layer = Canvas.layer.pipe(
    Layer.provideMerge(CanvasRepository.layer),

    Layer.provideMerge(
      Layer.mergeAll(
        Layer.mock(ProjectService.ProjectService)({
          getById: (id) =>
            Effect.succeedSome({
              id,
              title: "Project",
              workspaceRoot: "/workspace/" + id,
              defaultModelSelection: null,
              scripts: [],
              createdAt: timestamp,
              updatedAt: timestamp,
              deletedAt: null,
            }),
        }),
        Layer.mock(AgentSessionScanner.AgentSessionScanner)({
          recentThreads: (root) => {
            scans.push(root);
            return scan.fail
              ? Stream.fail(
                  new AgentSessionScanError({ operation: "read-settings", cause: "offline" }),
                )
              : Stream.fromIterable(native);
          },
        }),
        ServerSettings.layerTest(),
        Layer.mock(TextGeneration.TextGeneration)({
          generateThreadTitle: ({ message }) => {
            titleRequests.push(message);
            return titles.result;
          },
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
          getThreadShell: (threadId) =>
            Effect.succeed(
              ProjectionStore.threadShellFromProjection(
                imported.get(threadId) ?? projection(threadId),
              ),
            ),
          getThreadRecords: (threadId) =>
            Effect.sync(
              () =>
                imported.get(threadId) ?? {
                  ...projection(threadId),
                  thread: { ...projection(threadId).thread, ...workspace },
                  runs: runs.get(threadId) ?? [],
                  nodes: stored.flatMap(({ event }) =>
                    event.type === "node.updated" && event.threadId === threadId
                      ? [event.payload]
                      : [],
                  ),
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
                },
            ),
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
              const active =
                input.mode === "steer" ? imported.get(input.threadId)?.runs.at(-1) : undefined;
              const run = active ?? start(input.threadId, input.messageId);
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
                delivery: active ? "steered" : "started",
              } as const;
            }),
          streamDomainEvents,
          streamStoredEventsFrom: (inlet) =>
            Stream.suspend(function read(
              after = inlet?.afterSequence ?? 0,
            ): Stream.Stream<OrchestrationV2StoredEvent> {
              const events = Stream.fromIterable(
                stored
                  .filter(
                    ({ sequence, event }) =>
                      sequence > after &&
                      (inlet?.threadId === undefined || event.threadId === inlet.threadId),
                  )
                  .map(projectStoredEventForWire),
              );
              const pending = [...pendingEvents.values()].find(
                (entry) => inlet?.threadId === undefined || entry.threadId === inlet.threadId,
              );
              if (!pending) return events;
              const cursor = stored.length;
              return Stream.concat(
                events,
                Stream.unwrap(
                  Deferred.await(pending.deferred).pipe(Effect.map(() => read(cursor))),
                ),
              );
            }),
          interruptThread: (input) =>
            Effect.gen(function* () {
              interrupts.push(input);
              const entry = input.runId ? pendingEvents.get(input.runId) : undefined;
              if (!entry) return { type: "no_active_run" as const };
              pendingEvents.delete(entry.run.id);
              const stoppedRun: OrchestrationV2Run = {
                ...entry.run,
                status: "interrupted",
                completedAt: time,
              };
              runs.set(
                entry.threadId,
                (runs.get(entry.threadId) ?? []).map((candidate) =>
                  candidate.id === stoppedRun.id ? stoppedRun : candidate,
                ),
              );
              stored.push({
                sequence: stored.length + 1,
                commandId: input.commandId,
                event: {
                  id: EventId.make(stoppedRun.id + ":interrupted"),
                  threadId: entry.threadId,
                  runId: stoppedRun.id,
                  ...(stoppedRun.rootNodeId && { nodeId: stoppedRun.rootNodeId }),
                  occurredAt: time,
                  type: "run.updated",
                  payload: stoppedRun,
                },
              });
              yield* Deferred.succeed(entry.deferred, undefined);
              return {
                type: "interrupt_requested" as const,
                run: stoppedRun,
                dispatch: { sequence: stored.length, storedEvents: [] },
              };
            }),
          dispatch: (command) =>
            Effect.gen(function* () {
              if (command.type === "thread.stop") {
                const entry = [...pendingEvents.values()].find(
                  (e) => e.threadId === command.threadId,
                );
                if (entry) yield* deliver(entry.run.id, true);
              }
              if (command.type === "checkpoint.rollback") rollbacks.push(command);
              return { sequence: stored.length, storedEvents: [] };
            }),
        }),
        Layer.mock(CheckpointDiffQuery.CheckpointDiffQuery)({
          getTurnDiff: (input, format) =>
            Effect.sync(() => {
              diffQueries.push(input);
              return {
                ...input,
                diff:
                  format === "numstat"
                    ? "2\t1\tearlier.ts\0"
                    : "diff --git a/src/main.ts b/src/main.ts\n--- a/src/main.ts\n+++ b/src/main.ts\n@@ -1 +1 @@\n-old\n+new\n",
              };
            }),
        }),
        ServerConfig.layerTest(process.cwd(), { prefix: "t3-canvas-test-" }),
      ),
    ),
    Layer.provideMerge(ProjectionStore.layer),
    Layer.provideMerge(NodeCrypto.layerDigest),
    Layer.provideMerge(Sqlite.layerMemory),
    Layer.provideMerge(NodeServices.layer),
  );
  return {
    layer,
    start,
    emit: Effect.fn("test.emit")(function* (runId: RunId, event: OrchestrationV2DomainEvent) {
      const entry = pendingEvents.get(runId)!;
      stored.push({ sequence: stored.length + 1, commandId: null, event });
      pendingEvents.set(runId, { ...entry, deferred: Deferred.makeUnsafe<void>() });
      yield* Deferred.succeed(entry.deferred, undefined);
    }),
    titleRequests,
    titles,
    deliver,
    imported,
    native,
    scans,
    scan,
    replies,
    pages,
    launches,
    sends,
    interrupts,
    rollbacks,
    diffQueries,
    workspace,
  };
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
      if (event.type === "deleted" || event.type === "focus") return false;
      if (event.type === "snapshot") {
        const edge = event.snapshot.edges.find((entry) => entry.id === started.edgeId);
        return !edge || edge.toolSummary?.status !== "running";
      }
      return (
        event.delta.deleteEdgeIds.includes(started.edgeId) ||
        event.delta.upsertEdges.some(
          (edge) => edge.id === started.edgeId && edge.toolSummary?.status !== "running",
        )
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

function nativeSession(providerSessionId: string) {
  const provider = {
    provider: "codex" as const,
    providerInstanceId: modelSelection.instanceId,
    providerSessionId,
  };
  return {
    _tag: "Importable",
    worktree: null,
    source: {
      ...provider,
      filePath: "/private/" + providerSessionId,
      size: 20,
      mtimeMs: 1,
      device: 1,
      inode: 1,
      birthtimeMs: 1,
    },
    thread: {
      ...provider,
      source: provider.provider,
      title: "External",
      model: "native-model",
      createdAt: timestamp,
      updatedAt: "2026-12-12T00:00:00Z",
      omittedMessageCount: 0,
      messages: [
        { role: "assistant", text: "Welcome", createdAt: timestamp },
        { role: "user", text: "Pending", createdAt: timestamp },
      ],
    },
  } satisfies AgentSessionScanner.AgentSessionRecentThread;
}

const seedSession = Effect.fn("test.seedSession")(function* (threadId: ThreadId) {
  const store = yield* ProjectionStore.ProjectionStoreV2;
  const activeProviderThreadId = ProviderThreadId.make(threadId + "-provider");
  const driver = ProviderDriverKind.make("codex");
  const base = { threadId, occurredAt: time };
  yield* store.apply({
    ...base,
    id: EventId.make(threadId),
    type: "thread.created",
    payload: { ...projection(threadId).thread, activeProviderThreadId },
  });
  yield* store.apply({
    ...base,
    id: EventId.make(threadId + "-native"),
    type: "provider-thread.updated",
    payload: {
      id: activeProviderThreadId,
      appThreadId: threadId,
      providerInstanceId: modelSelection.instanceId,
      driver,
      providerSessionId: null,
      ownerNodeId: null,
      nativeThreadRef: { driver, nativeId: "native-" + threadId, strength: "strong" },
      nativeConversationHeadRef: null,
      status: "idle",
      firstRunOrdinal: 1,
      lastRunOrdinal: 1,
      handoffIds: [],
      forkedFrom: null,
      createdAt: time,
      updatedAt: time,
    },
  });
  const history = [
    ["user", "Question"],
    ["assistant", "Answer"],
    ["assistant", "Details"],
    ["user", "  "],
    ["user", "More"],
    ["assistant", "## Final"],
  ] as const;
  for (const [index, [role, text]] of history.entries()) {
    const id = threadId + "-msg-" + index;
    yield* store.apply({
      ...base,
      id: EventId.make(id),
      type: "message.updated",
      payload: {
        id: MessageId.make(id),
        threadId,
        nodeId: null,
        runId: null,
        role,
        text,
        createdBy: "user",
        creationSource: "web",
        attachments: [],
        streaming: false,
        createdAt: time,
        updatedAt: time,
      },
    });
  }
});

describe("CanvasOrchestrationService", () => {
  it.effect(
    "creates linked batches around fixed anchors and focuses without changing revision",
    () => {
      const fixture = makeFixture();
      return Effect.gen(function* () {
        const service = yield* Canvas.CanvasOrchestrationService;
        const canvasId = (yield* service.create({ projectId })).board.id;
        const unrelated = card(canvasId, "top", "Unrelated", 0);
        const root = { ...card(canvasId, "root", "Question", 800), position: { x: 800, y: 2000 } };
        yield* service.saveGraph({ canvasId, createNodes: [unrelated, root] });
        const batch = yield* service.createCards({
          canvasId,
          fromNodeId: root.id,
          edgeKind: "spawn",
          cards: [
            { id: "a", kind: "response", markdown: "```ts\nconst a = 1;\n```" },
            { id: "b", kind: "note", markdown: "Explanation" },
          ],
          edges: [
            { source: root.id, target: "a", edgeKind: "spawn" },
            { source: "a", target: "b" },
          ],
        });
        const [a, b] = batch.upsertNodes;
        expect(batch.upsertEdges.map((e) => [e.sourceNodeId, e.targetNodeId])).toEqual([
          [root.id, a!.id],
          [root.id, b!.id],
          [a!.id, b!.id],
        ]);
        expect(a).toMatchObject({
          runStatus: "completed",
          parsedBlocks: [{ type: "code", language: "ts" }],
        });
        expect(a!.position.y).toBeGreaterThan(root.position.y);
        const next = yield* service.createCards({
          canvasId,
          fromNodeId: root.id,
          cards: [{ kind: "note", markdown: "More" }],
        });
        expect(next.upsertNodes[0]!.position.x).toBeGreaterThan(a!.position.x);
        expect(next.upsertNodes[0]!.position.y).toBeGreaterThan(root.position.y);
        const input = { canvasId, sourceNodeId: b!.id, targetNodeId: a!.id };
        const first = yield* service.connectNodes(input);
        expect(first.created).toBe(true);
        expect(yield* service.connectNodes(input)).toMatchObject({
          created: false,
          edge: first.edge,
        });
        const pullEvent = yield* Stream.toPull(service.subscribe({ canvasId }));
        const [initial] = yield* pullEvent;
        expect(initial).toMatchObject({ type: "snapshot" });
        yield* service.focusNodes({ canvasId, nodeIds: [a!.id, b!.id] });
        expect(yield* pullEvent).toMatchObject([
          { type: "focus", canvasId, nodeIds: [a!.id, b!.id] },
        ]);
        const after = yield* service.get({ canvasId });
        expect(after.nodes.find((n) => n.id === root.id)?.position).toEqual(root.position);
        expect(after.revision).toBe(next.revision + 1);
        expect(
          yield* Effect.flip(service.connectNodes({ ...input, targetNodeId: b!.id })),
        ).toMatchObject({ _tag: "CanvasValidationError" });
        yield* service.saveGraph({ canvasId, settle: { nodeIds: [root.id], settled: true } });
        expect(yield* Effect.flip(service.connectNodes(input))).toMatchObject({
          _tag: "CanvasValidationError",
        });
        for (const id of [root.id, CanvasNodeId.make("missing")]) {
          expect(yield* Effect.flip(service.focusNodes({ canvasId, nodeIds: [id] }))).toMatchObject(
            { _tag: "CanvasValidationError" },
          );
          expect(
            yield* Effect.flip(
              service.createCards({
                canvasId,
                cards: [{ id: "new", kind: "note", markdown: "Hi" }],
                edges: [{ source: "new", target: id }],
              }),
            ),
          ).toMatchObject({ _tag: "CanvasValidationError" });
        }
      }).pipe(Effect.scoped, Effect.provide(fixture.layer));
    },
  );

  it.effect("resolves a response's backing thread to its board and prompt", () => {
    const fixture = makeFixture();
    return Effect.gen(function* () {
      const service = yield* Canvas.CanvasOrchestrationService;
      const canvasId = (yield* service.create({ projectId })).board.id;
      const root = card(canvasId, "root", "Question");
      yield* service.saveGraph({ canvasId, createNodes: [root] });
      fixture.replies.push({ markdown: "Answer" });
      const run = yield* service.runPrompt({ canvasId, promptNodeId: root.id, modelSelection });
      const snapshot = yield* settle(service, run);
      const response = snapshot.nodes.find((n) => n.id === run.targetNodeId)!;
      const rootThreadId = response.backingThreadId!;
      const context = { canvasId, currentNodeId: response.id, currentPromptNodeId: root.id };
      expect(yield* service.resolveCanvasForThread(rootThreadId)).toEqual(context);
      const child = projection(ThreadId.make("child"));
      fixture.imported.set(child.thread.id, {
        ...child,
        thread: {
          ...child.thread,
          lineage: { rootThreadId, parentThreadId: rootThreadId, relationshipToParent: "subagent" },
        },
      });
      expect(yield* service.resolveCanvasForThread(child.thread.id)).toEqual(context);
      expect(yield* service.resolveCanvasForThread(ThreadId.make("unrelated"))).toBeUndefined();
    }).pipe(Effect.provide(fixture.layer));
  });

  it.effect("keeps one response per alternative through completion and isolates follow-ups", () => {
    const fixture = makeFixture();
    return Effect.gen(function* () {
      const service = yield* Canvas.CanvasOrchestrationService;
      const canvasId = (yield* service.create({ projectId })).board.id;
      const root = card(canvasId, "root", "Explore three approaches", 3000);
      yield* service.saveGraph({ canvasId, createNodes: [root] });
      fixture.replies.push({ markdown: "Working", delegate: true }, { markdown: "Done" });
      const run = yield* service.runPrompt({ canvasId, promptNodeId: root.id, modelSelection });
      expect(fixture.launches[0]?.initialMessage?.text).toContain("canvas_create_cards");
      const cards = ["Alpha", "Beta", "Gamma"].map((title) => ({
        kind: "response" as const,
        title,
        markdown: "Plan " + title,
      }));
      const batch = yield* service.createCards({
        canvasId,
        fromNodeId: root.id,
        edgeKind: "spawn",
        runningResponseId: run.targetNodeId,
        cards,
      });
      expect(batch.upsertNodes[0]?.id).toBe(run.targetNodeId);
      const xs = batch.upsertNodes.map((n) => n.position.x);
      expect(xs[0]).toBeLessThan(xs[1]!);
      expect(xs[1]).toBeLessThan(xs[2]!);
      yield* fixture.deliver(run.runId);
      const done = yield* settle(service, run);
      expect(done.nodes).toHaveLength(4);
      expect(done.edges).toHaveLength(3);
      for (const [index, node] of batch.upsertNodes.entries()) {
        expect(done.nodes.find((n) => n.id === node.id)).toMatchObject({
          ...cards[index],
          runStatus: "completed",
        });
        expect(done.edges).toContainEqual(
          expect.objectContaining({
            sourceNodeId: root.id,
            targetNodeId: node.id,
            edgeKind: "spawn",
          }),
        );
      }
      const next = card(canvasId, "next", "Expand this");
      yield* service.saveGraph({
        canvasId,
        createNodes: [next],
        upsertEdges: [pull(canvasId, run.targetNodeId, next.id)],
      });
      const follow = yield* service.runPrompt({ canvasId, promptNodeId: next.id, modelSelection });
      expect(follow.dispatchMode).toBe("FRESH_SCOPED_SESSION");
      const packet = fixture.launches.at(-1)?.initialMessage?.text;
      expect(packet).toContain("Plan Alpha");
      expect(packet).not.toMatch(/Plan Beta|Plan Gamma/);
      yield* settle(service, follow);
    }).pipe(Effect.provide(fixture.layer));
  });

  it.effect("settles connected cards and restores their geometry", () => {
    const fixture = makeFixture();
    return Effect.gen(function* () {
      const service = yield* Canvas.CanvasOrchestrationService;
      const canvasId = (yield* service.create({ projectId })).board.id;
      const root = card(canvasId, "root", "Root", 800);
      const child = card(canvasId, "child", "Child");
      const tucked = card(canvasId, "tucked", "Tucked");
      yield* service.saveGraph({
        canvasId,
        createNodes: [root, child, tucked],
        upsertEdges: [pull(canvasId, child.id, root.id)],
      });
      fixture.replies.push({ markdown: "Finished" });
      const run = yield* service.runPrompt({ canvasId, promptNodeId: root.id, modelSelection });
      yield* settle(service, run);
      yield* service.saveGraph({
        canvasId,
        edit: { type: "tuckPrompt", id: tucked.id, target: run.targetNodeId },
      });
      const change = (settled: boolean) =>
        service.saveGraph({ canvasId, settle: { nodeIds: [root.id], settled } });
      const before = yield* service.get({ canvasId });
      expect(before.board.lastRunCompletedAt).toBeDefined();
      const hidden = yield* change(true);
      expect(hidden.board.nodeCount).toBe(0);
      expect(hidden.board.lastRunCompletedAt).toBeUndefined();
      expect(hidden.upsertNodes).toHaveLength(4);
      for (const node of hidden.upsertNodes) expect(node.settledAt).toBe(node.updatedAt);
      expect((yield* service.get({ canvasId })).nodes.filter(isCanvasNodeVisible)).toEqual([]);
      const restored = yield* change(false);
      for (const node of restored.upsertNodes) {
        expect(node.settledAt).toBeUndefined();
        expect(node.position).toEqual(before.nodes.find((n) => n.id === node.id)!.position);
      }
      yield* change(true);
      yield* service.saveGraph({
        canvasId,
        createNodes: [{ ...card(canvasId, "obstacle", "Other"), width: 800 }],
      });
      const shifted = yield* change(false);
      const moved = shifted.upsertNodes.find((n) => n.id === child.id)!;
      expect(moved.position.x).toBe(896);
      for (const node of shifted.upsertNodes) {
        const old = before.nodes.find((n) => n.id === node.id)!.position;
        expect(node.position).toEqual({
          x: old.x + moved.position.x,
          y: old.y + moved.position.y,
        });
      }
    }).pipe(Effect.provide(fixture.layer));
  });

  it.effect("rejects settling a running component from its prompt", () => {
    const fixture = makeFixture();
    return Effect.gen(function* () {
      const service = yield* Canvas.CanvasOrchestrationService;
      const canvasId = (yield* service.create({ projectId })).board.id;
      const root = card(canvasId, "root", "Root");
      yield* service.saveGraph({ canvasId, createNodes: [root] });
      fixture.replies.push({ markdown: "", pending: true });
      yield* service.runPrompt({ canvasId, promptNodeId: root.id, modelSelection });
      expect(
        yield* Effect.flip(
          service.saveGraph({ canvasId, settle: { nodeIds: [root.id], settled: true } }),
        ),
      ).toMatchObject({ reason: "run_in_progress" });
    }).pipe(Effect.provide(fixture.layer));
  });

  it.effect("keeps the original pin time until a card is unpinned or deleted", () => {
    const fixture = makeFixture();
    return Effect.gen(function* () {
      const service = yield* Canvas.CanvasOrchestrationService;
      const canvasId = (yield* service.create({ projectId })).board.id;
      const prompt = card(canvasId, "root", "Remember this");
      yield* service.saveGraph({ canvasId, createNodes: [prompt] });
      const setPinned = (pinned: boolean) =>
        service.saveGraph({ canvasId, edit: { type: "setPinned", id: prompt.id, pinned } });

      yield* setPinned(true);
      const first = (yield* service.get({ canvasId })).nodes[0]!;
      expect(first.pinnedAt).toBe(first.updatedAt);
      yield* TestClock.adjust("1 second");
      yield* setPinned(true);
      const second = (yield* service.get({ canvasId })).nodes[0]!;
      expect(second.updatedAt).not.toBe(first.updatedAt);
      expect(second.pinnedAt).toBe(first.pinnedAt);

      yield* setPinned(false);
      expect((yield* service.get({ canvasId })).nodes[0]).not.toHaveProperty("pinnedAt");
      yield* setPinned(true);
      yield* service.saveGraph({ canvasId, deleteNodeIds: [prompt.id] });
      expect((yield* service.get({ canvasId })).nodes).toEqual([]);
    }).pipe(Effect.provide(fixture.layer));
  });

  it.effect("titles only untitled roots in the background using the raw prompt", () => {
    const fixture = makeFixture();
    return Effect.gen(function* () {
      const gate = yield* Deferred.make<void>();
      fixture.titles.result = Deferred.await(gate).pipe(Effect.as({ title: "  Stream repair  " }));
      const service = yield* Canvas.CanvasOrchestrationService;
      const canvasId = (yield* service.create({ projectId })).board.id;
      const root = card(canvasId, "root", "Fix the stream");
      const manual = card(canvasId, "manual", "Another question");
      yield* service.saveGraph({ canvasId, createNodes: [root, manual] });
      yield* service.saveGraph({
        canvasId,
        edit: { type: "renameThread", id: manual.id, title: "Mine" },
      });
      const run = yield* service.runPrompt({ canvasId, promptNodeId: root.id, modelSelection });
      yield* settle(service, run);
      yield* Deferred.succeed(gate, undefined);
      yield* service.subscribe({ canvasId }).pipe(
        Stream.filter(
          (event) =>
            event.type !== "deleted" &&
            event.type !== "focus" &&
            (event.type === "snapshot" ? event.snapshot.nodes : event.delta.upsertNodes).some(
              (node) => node.id === root.id && node.title === "Stream repair",
            ),
        ),
        Stream.runHead,
      );
      const follow = card(canvasId, "follow", "More");
      yield* service.saveGraph({
        canvasId,
        createNodes: [follow],
        upsertEdges: [pull(canvasId, run.targetNodeId, follow.id, { kind: "whole_card" })],
      });
      for (const prompt of [follow, manual]) {
        yield* settle(
          service,
          yield* service.runPrompt({ canvasId, promptNodeId: prompt.id, modelSelection }),
        );
      }
      expect(fixture.titleRequests).toEqual(["Fix the stream"]);
      const current = yield* service.get({ canvasId });
      expect(current.nodes.find((node) => node.id === manual.id)?.title).toBe("Mine");
    }).pipe(Effect.provide(fixture.layer));
  });

  it.effect(
    "lists project sessions, suppressing Canvas launches and native duplicates even when scanning fails",
    () => {
      const fixture = makeFixture();
      return Effect.gen(function* () {
        const service = yield* Canvas.CanvasOrchestrationService;
        const canvasId = (yield* service.create({ projectId, title: "List" })).board.id;
        const prompt = card(canvasId, "root", "Hello");
        yield* service.saveGraph({ canvasId, createNodes: [prompt] });
        const run = yield* service.runPrompt({ canvasId, promptNodeId: prompt.id, modelSelection });
        yield* settle(service, run);
        yield* seedSession(run.threadId);
        const threadId = ThreadId.make("local");
        yield* seedSession(threadId);
        fixture.native.push(nativeSession("native-local"), nativeSession("external"));
        const { sessions } = yield* service.listSessions({ projectId });
        expect(sessions).toMatchObject([
          { source: { kind: "agentSession", providerSessionId: "external" }, messageCount: 2 },
          { source: { kind: "thread", threadId }, messageCount: 5 },
        ]);
        expect(JSON.stringify(sessions)).not.toContain("/private/");
        fixture.scan.fail = true;
        expect((yield* service.listSessions({ projectId })).sessions).toEqual([sessions[1]]);
      }).pipe(Effect.provide(fixture.layer));
    },
  );

  it.effect(
    "imports a vertical thread spine and resumes only the final response in the same project",
    () => {
      const fixture = makeFixture();
      return Effect.gen(function* () {
        const service = yield* Canvas.CanvasOrchestrationService;
        const threadId = ThreadId.make("local");
        yield* seedSession(threadId);
        const store = yield* ProjectionStore.ProjectionStoreV2;
        fixture.imported.set(threadId, {
          ...projection(threadId),
          ...(yield* store.getThreadRecords(threadId, ["messages", "runs", "providerThreads"])),
        });
        const source = { kind: "thread", threadId } as const;
        const other = yield* service.create({ projectId: ProjectId.make("other"), title: "Other" });
        expect(
          yield* Effect.flip(service.importSession({ canvasId: other.board.id, source })),
        ).toMatchObject({ reason: "invalid_session" });
        const canvasId = (yield* service.create({ projectId, title: "Import" })).board.id;
        yield* service.saveGraph({
          canvasId,
          createNodes: [{ ...card(canvasId, "old", "Old", 300), width: 700 }],
        });
        const { delta, focusNodeId, importedNodeCount } = yield* service.importSession({
          canvasId,
          source,
        });
        expect(importedNodeCount).toBe(4);
        expect(delta.upsertNodes).toMatchObject([
          { kind: "prompt", promptText: "Question", title: "Canvas turn" },
          { kind: "response", markdown: "Answer\n\nDetails" },
          { kind: "prompt", promptText: "More" },
          {
            kind: "response",
            id: focusNodeId,
            backingThreadId: threadId,
            latestNativeThreadRef: "native-local",
            nativeRefConsumed: false,
          },
        ]);
        for (const [i, node] of delta.upsertNodes.entries()) {
          expect(node.position.x).toBeGreaterThan(1000);
          expect(node.position.x).toBe(delta.upsertNodes[0]?.position.x);
          if (i < 3) expect(node.backingThreadId).toBeUndefined();
          if (node.kind === "response") {
            expect(node.parsedBlocks?.length).toBeGreaterThan(0);
            expect(node.runStatus).toBe("completed");
          }
          if (i) {
            const previous = delta.upsertNodes[i - 1]!;
            expect(node.position.y).toBeGreaterThan(previous.position.y);
            expect(delta.upsertEdges[i - 1]).toMatchObject({
              sourceNodeId: previous.id,
              targetNodeId: node.id,
              ...(i === 2
                ? { edgeKind: "context", selector: { kind: "whole_card" } }
                : { edgeKind: "spawn" }),
            });
          }
        }
        const next = card(canvasId, "next", "Continue");
        yield* service.saveGraph({
          canvasId,
          createNodes: [next],
          upsertEdges: [pull(canvasId, focusNodeId, next.id)],
        });
        const run = yield* service.runPrompt({ canvasId, promptNodeId: next.id, modelSelection });
        expect(run).toMatchObject({ threadId, dispatchMode: "RESUME_HOT_SESSION" });
        yield* settle(service, run);
      }).pipe(Effect.provide(fixture.layer));
    },
  );

  it.effect(
    "re-scans the workspace for a matching native identity and imports cold with an unanswered tail",
    () => {
      const fixture = makeFixture();
      return Effect.gen(function* () {
        const service = yield* Canvas.CanvasOrchestrationService;
        const canvasId = (yield* service.create({ projectId, title: "External" })).board.id;
        fixture.native.push(nativeSession("external"));
        const source = {
          kind: "agentSession",
          provider: "codex",
          providerInstanceId: modelSelection.instanceId,
          providerSessionId: "external",
        } as const;
        for (const patch of [
          { providerSessionId: "missing" },
          { providerInstanceId: ProviderInstanceId.make("other") },
          { provider: "pi" },
        ] as const) {
          expect(
            yield* Effect.flip(
              service.importSession({ canvasId, source: { ...source, ...patch } }),
            ),
          ).toMatchObject({ reason: "invalid_session" });
        }
        const { delta, focusNodeId } = yield* service.importSession({ canvasId, source });
        expect(fixture.scans).toEqual(Array(4).fill("/workspace/" + projectId));
        expect(delta.upsertNodes).toMatchObject([
          { kind: "response", markdown: "Welcome" },
          { kind: "prompt", id: focusNodeId, promptText: "Pending", title: "External" },
        ]);
        expect(delta.upsertNodes.every((node) => !node.backingThreadId)).toBe(true);
      }).pipe(Effect.provide(fixture.layer));
    },
  );

  it.effect(
    "lists and cold-imports matching workspace threads from an external local T3 database",
    () => {
      const fixture = makeFixture();
      return Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-local-db-" });
        const externalDbPath = path.join(dir, "statev2.sqlite");
        const db = new NodeSqlite.DatabaseSync(externalDbPath);
        try {
          db.exec(`
            CREATE TABLE projection_projects (
              project_id TEXT PRIMARY KEY,
              title TEXT NOT NULL,
              workspace_root TEXT NOT NULL,
              deleted_at TEXT
            );
            CREATE TABLE orchestration_v2_projection_threads (
              thread_id TEXT PRIMARY KEY,
              project_id TEXT NOT NULL,
              title TEXT NOT NULL,
              provider_instance_id TEXT NOT NULL,
              updated_at TEXT NOT NULL,
              deleted_at TEXT,
              payload_json TEXT NOT NULL
            );
            CREATE TABLE orchestration_v2_projection_messages (
              message_id TEXT PRIMARY KEY,
              thread_id TEXT NOT NULL,
              role TEXT NOT NULL,
              created_at TEXT NOT NULL,
              payload_json TEXT NOT NULL
            );
            CREATE TABLE orchestration_v2_projection_provider_threads (
              provider_thread_id TEXT PRIMARY KEY,
              thread_id TEXT NOT NULL,
              provider_instance_id TEXT NOT NULL,
              provider_session_id TEXT,
              payload_json TEXT NOT NULL
            );
          `);
          db.prepare("INSERT INTO projection_projects VALUES (?, ?, ?, NULL), (?, ?, ?, NULL)").run(
            "ext-proj",
            "Wacky Notes",
            "/workspace/" + projectId,
            "other-proj",
            "Other",
            "/workspace/other",
          );
          db.prepare(
            "INSERT INTO orchestration_v2_projection_threads VALUES (?, ?, ?, ?, ?, NULL, ?)",
          ).run(
            "stable-retro",
            "ext-proj",
            "Retro Notes App Planning",
            "antigravity",
            "2026-12-13T10:00:00.000Z",
            JSON.stringify({ modelSelection: { model: "gemini-4-neon" } }),
          );
          db.prepare(
            "INSERT INTO orchestration_v2_projection_threads VALUES (?, ?, ?, ?, ?, NULL, ?)",
          ).run(
            "stable-subagent",
            "ext-proj",
            "Child task",
            "codex",
            "2026-12-13T11:00:00.000Z",
            JSON.stringify({ lineage: { relationshipToParent: "subagent" } }),
          );
          db.prepare(
            "INSERT INTO orchestration_v2_projection_threads VALUES (?, ?, ?, ?, ?, NULL, ?)",
          ).run(
            "stable-other",
            "other-proj",
            "Other Repo Thread",
            "antigravity",
            "2026-12-13T12:00:00.000Z",
            JSON.stringify({ modelSelection: { model: "gemini-4-neon" } }),
          );
          const insertMsg = db.prepare(
            "INSERT INTO orchestration_v2_projection_messages VALUES (?, ?, ?, ?, ?)",
          );
          insertMsg.run(
            "m1",
            "stable-retro",
            "user",
            "2026-12-13T09:59:00.000Z",
            JSON.stringify({ text: "Plan retro notes app" }),
          );
          insertMsg.run(
            "m2",
            "stable-retro",
            "assistant",
            "2026-12-13T10:00:00.000Z",
            JSON.stringify({ text: "## Architecture\n\nLocal-first markdown notes." }),
          );
          insertMsg.run(
            "m3",
            "stable-subagent",
            "user",
            "2026-12-13T11:00:00.000Z",
            JSON.stringify({ text: "Hidden child" }),
          );
          insertMsg.run(
            "m4",
            "stable-other",
            "user",
            "2026-12-13T12:00:00.000Z",
            JSON.stringify({ text: "Wrong project" }),
          );
          db.prepare(
            "INSERT INTO orchestration_v2_projection_provider_threads VALUES (?, ?, ?, ?, ?)",
          ).run(
            "pt1",
            "stable-retro",
            modelSelection.instanceId,
            null,
            JSON.stringify({ nativeThreadRef: { nativeId: "dedup-from-stable" } }),
          );
        } finally {
          db.close();
        }
        setLocalT3SessionsDbPathOverride(externalDbPath);
        return yield* Effect.gen(function* () {
          const service = yield* Canvas.CanvasOrchestrationService;
          fixture.native.push(nativeSession("dedup-from-stable"));
          const { sessions } = yield* service.listSessions({ projectId });
          expect(sessions).toMatchObject([
            {
              source: { kind: "localT3Thread", threadId: "stable-retro" },
              title: "Retro Notes App Planning",
              providerLabel: "antigravity",
              model: "gemini-4-neon",
              messageCount: 2,
            },
          ]);
          const canvasId = (yield* service.create({ projectId, title: "From Stable" })).board.id;
          expect(
            yield* Effect.flip(
              service.importSession({
                canvasId,
                source: { kind: "localT3Thread", threadId: ThreadId.make("stable-other") },
              }),
            ),
          ).toMatchObject({ reason: "invalid_session" });
          const { delta, focusNodeId, importedNodeCount } = yield* service.importSession({
            canvasId,
            source: { kind: "localT3Thread", threadId: ThreadId.make("stable-retro") },
          });
          expect(importedNodeCount).toBe(2);
          expect(delta.upsertNodes).toMatchObject([
            {
              kind: "prompt",
              promptText: "Plan retro notes app",
              title: "Retro Notes App Planning",
            },
            {
              kind: "response",
              id: focusNodeId,
              markdown: "## Architecture\n\nLocal-first markdown notes.",
            },
          ]);
          expect(delta.upsertNodes.every((node) => !node.backingThreadId)).toBe(true);
        }).pipe(Effect.ensuring(Effect.sync(() => setLocalT3SessionsDbPathOverride(undefined))));
      }).pipe(Effect.provide(fixture.layer));
    },
  );

  it.effect("streams board summary changes without broadcasting layout or content edits", () => {
    const fixture = makeFixture();
    return Effect.gen(function* () {
      const service = yield* Canvas.CanvasOrchestrationService;
      const other = yield* service.create({ projectId: ProjectId.make("other") });
      const events = yield* service
        .subscribeList({ projectId })
        .pipe(Stream.toQueue({ capacity: "unbounded" }));
      expect(yield* Queue.take(events)).toEqual({ type: "snapshot", boards: [] });
      yield* service.rename({ canvasId: other.board.id, title: "Unrelated" });
      const { board } = yield* service.create({ projectId, title: "Ideas" });
      const canvasId = board.id;
      expect(yield* Queue.take(events)).toEqual({ type: "upsert", board });
      const prompt = card(canvasId, "prompt", "First");
      const added = yield* service.saveGraph({ canvasId, createNodes: [prompt] });
      expect(yield* Queue.take(events)).toEqual({ type: "upsert", board: added.board });
      yield* service.saveGraph({ canvasId, layout: [{ id: prompt.id, width: 480 }] });
      yield* service.saveGraph({ canvasId, viewport: { x: 10, y: 20, zoom: 1 } });
      yield* service.saveGraph({
        canvasId,
        edit: { type: "prompt", id: prompt.id, promptText: "Revised" },
      });
      fixture.replies.push({ markdown: "Done" });
      const run = yield* service.runPrompt({ canvasId, promptNodeId: prompt.id, modelSelection });
      expect(yield* Queue.take(events)).toMatchObject({
        type: "upsert",
        board: { runningCount: 1 },
      });
      const done = yield* settle(service, run);
      const response = done.nodes.find(({ id }) => id === run.targetNodeId)!;
      expect(response.runCompletedAt).toBe(response.updatedAt);
      expect(done.board).toMatchObject({ runningCount: 0, lastRunCompletedAt: response.updatedAt });
      expect(done.board.lastRunFailedAt).toBeUndefined();
      expect(yield* Queue.take(events)).toEqual({ type: "upsert", board: done.board });
      const renamed = yield* service.rename({ canvasId, title: "Finished" });
      expect(yield* Queue.take(events)).toEqual({ type: "upsert", board: renamed });
      yield* service.remove({ canvasId });
      expect(yield* Queue.take(events)).toEqual({ type: "deleted", canvasId });
    }).pipe(Effect.scoped, Effect.provide(fixture.layer));
  });

  it.effect(
    "streams attention changes and counts a running card once across delegated requests",
    () =>
      Effect.gen(function* () {
        const live = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
        const fixture = makeFixture(Effect.void, Stream.fromQueue(live));
        yield* Effect.gen(function* () {
          const service = yield* Canvas.CanvasOrchestrationService;
          const store = yield* ProjectionStore.ProjectionStoreV2;
          const { board } = yield* service.create({ projectId, title: "Questions" });
          const canvasId = board.id;
          const prompt = card(canvasId, "prompt", "Ask me");
          yield* service.saveGraph({ canvasId, createNodes: [prompt] });
          fixture.replies.push({ markdown: "", pending: true });
          const { threadId, runId } = yield* service.runPrompt({
            canvasId,
            promptNodeId: prompt.id,
            modelSelection,
          });
          const events = yield* service
            .subscribeList({ projectId })
            .pipe(Stream.toQueue({ capacity: "unbounded" }));
          expect(yield* Queue.take(events)).toMatchObject({
            type: "snapshot",
            boards: [{ pendingAttentionCount: 0 }],
          });
          const child = ThreadId.make("child");
          yield* store.apply({
            id: EventId.make("child-created"),
            type: "thread.created",
            threadId: child,
            occurredAt: time,
            payload: {
              ...projection(child).thread,
              lineage: {
                rootThreadId: threadId,
                parentThreadId: threadId,
                relationshipToParent: "subagent",
              },
            },
          });
          fixture.imported.set(child, {
            ...projection(child),
            thread: yield* store.getThread(child),
          });
          const request = (
            id: ThreadId,
            status: "pending" | "resolved",
          ): OrchestrationV2DomainEvent => ({
            type: "runtime-request.updated",
            threadId: id,
            id: EventId.make(id + status),
            occurredAt: time,
            payload: {
              id: RuntimeRequestId.make(id + "-question"),
              nodeId: NodeId.make(id + "-node"),
              kind: "user_input",
              providerTurnId: null,
              nativeRequestRef: null,
              responseCapability: { type: "message" },
              status,
              createdAt: time,
              resolvedAt: status === "resolved" ? time : null,
            },
          });
          for (const owner of [threadId, child]) {
            for (const status of ["pending", "resolved"] as const) {
              const event = request(owner, status);
              yield* store.apply(event);
              if (owner === threadId) {
                yield* fixture.emit(runId, event);
                yield* TestClock.adjust("1 second");
              } else {
                yield* Queue.offer(live, event);
              }
              const pendingAttentionCount = status === "pending" ? 1 : 0;
              expect(yield* Queue.take(events)).toMatchObject({
                type: "upsert",
                board: { runningCount: 1, pendingAttentionCount },
              });
              expect((yield* service.list({ projectId })).boards[0]?.pendingAttentionCount).toBe(
                pendingAttentionCount,
              );
              expect((yield* service.get({ canvasId })).board.pendingAttentionCount).toBe(
                pendingAttentionCount,
              );
            }
          }
          yield* store.apply(request(child, "pending"));
          yield* store.apply(request(threadId, "pending"));
          expect((yield* service.get({ canvasId })).board.pendingAttentionCount).toBe(1);
        }).pipe(Effect.scoped, Effect.provide(fixture.layer));
      }),
  );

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
      expect(fixture.sends).toHaveLength(1);
      expect(fixture.sends[0]?.text).toContain("canvas_create_cards");
      expect(fixture.sends[0]?.text).toMatch(/Continue$/);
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
        const response = v1.nodes.find(({ id }) => id === first.targetNodeId);
        expect(response).toMatchObject({ kind: "response", markdown: "First change." });
        const diff = v1.nodes.find(({ kind }) => kind === "diff");
        if (!response || !diff) throw new Error("Missing response or sidecar diff");
        expect(diff).toMatchObject({
          kind: "diff",
          activeDiffVersion: 1,
          diffVersions: [{ version: 1, threadId: first.threadId }],
        });
        expect(diff.diffVersions?.[0]?.summaryMarkdown).toBeUndefined();
        expect(diff.position.x).toBeGreaterThan(response.position.x + CARD_WIDTH);
        expect(diff.position.y).toBe(response.position.y);
        expect(v1.edges.find((edge) => edge.targetNodeId === diff.id)).toMatchObject({
          sourceNodeId: response.id,
          edgeKind: "spawn",
          sourceHandle: "artifact-out",
          targetHandle: "artifact-in",
          producedDiffVersion: 1,
        });
        const draft = card(canvasId, "draft", "Later");
        const lines = pull(canvasId, diff.id, refine.id, {
          kind: "diff_lines",
          filePath: "src/main.ts",
          startLine: 4,
          endLine: 6,
          patchExcerpt: "+ changed",
        });
        const draftLines = pull(canvasId, diff.id, draft.id, lines.selector);
        yield* service.saveGraph({
          canvasId,
          createNodes: [draft],
          upsertEdges: [lines, draftLines],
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
        expect(v2.edges).toContainEqual(lines);
        expect(v2.edges.some((edge) => edge.id === draftLines.id)).toBe(false);
        expect(v2.edges.find(({ id }) => id === second.edgeId)).toMatchObject({
          targetNodeId: diff.id,
          edgeKind: "changes",
          producedDiffVersion: 2,
        });
        expect(v2.nodes.find(({ id }) => id === diff.id)).toMatchObject({
          activeDiffVersion: 2,
          diffVersions: [{ version: 1 }, { version: 2, summaryMarkdown: "Second change." }],
        });
        const question = card(canvasId, "question", "Explain this");
        yield* service.saveGraph({
          canvasId,
          createNodes: [question],
          upsertEdges: [pull(canvasId, diff.id, question.id)],
        });
        fixture.replies.push({
          markdown: "Explanation",
          read: "src/main.ts",
          externalFile: "unrelated.ts",
        });
        const answer = yield* service.runPrompt({
          canvasId,
          promptNodeId: question.id,
          modelSelection,
        });
        const answered = yield* settle(service, answer);
        expect(answered.nodes.find((n) => n.id === answer.targetNodeId)?.kind).toBe("response");
        expect(answered.nodes.find((n) => n.id === diff.id)?.diffVersions).toHaveLength(2);
        const compare = card(canvasId, "compare", "Compare");
        const files = pull(canvasId, diff.id, compare.id, {
          kind: "diff_files",
          filePaths: ["src/main.ts"],
        });
        const draftFiles = pull(canvasId, diff.id, draft.id, files.selector);
        yield* service.saveGraph({
          canvasId,
          createNodes: [compare],
          upsertEdges: [files, draftFiles, pull(canvasId, root.id, compare.id)],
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
          yield* Effect.flip(service.rollbackDiff({ canvasId, nodeId: diff.id, version: 1 })),
        ).toMatchObject({ reason: "invalid_version" });
        expect(fixture.rollbacks).toHaveLength(0);
        fixture.workspace.worktreePath = "/isolated";
        const rolledBack = yield* service.rollbackDiff({
          canvasId,
          nodeId: diff.id,
          version: 1,
        });
        expect(rolledBack.upsertNodes.find(({ id }) => id === diff.id)?.activeDiffVersion).toBe(1);
        const restored = yield* service.get({ canvasId });
        expect(restored.edges).toEqual(expect.arrayContaining([lines, files]));
        expect(restored.edges.some((edge) => edge.id === draftFiles.id)).toBe(false);
        expect(fixture.rollbacks[0]).toMatchObject({
          type: "checkpoint.rollback",
          threadId: first.threadId,
          restoreFiles: true,
          checkpointId: first.runId + ":checkpoint",
        });
      }).pipe(Effect.provide(fixture.layer));
    },
  );

  it.effect("follows a live delegation and restores its next wake with the final artifacts", () => {
    const fixture = makeFixture();
    return Effect.gen(function* () {
      const { canvasId, started, wake } = yield* Effect.gen(function* () {
        const service = yield* Canvas.CanvasOrchestrationService;
        const {
          board: { id: canvasId },
        } = yield* service.create({ projectId });
        const prompt = card(canvasId, "delegate", "Delegate this");
        yield* service.saveGraph({ canvasId, createNodes: [prompt] });
        fixture.replies.push(
          {
            markdown: "Delegating",
            delegate: true,
            file: "earlier.ts",
            images: [{ data: "iVBORw0KGgo=" }],
          },
          { markdown: "Checking", delegate: true },
        );
        const started = yield* service.runPrompt({
          canvasId,
          promptNodeId: prompt.id,
          modelSelection,
        });
        yield* TestClock.adjust("1 second");
        expect(
          (yield* service.get({ canvasId })).nodes.find((n) => n.id === started.targetNodeId),
        ).toMatchObject({ markdown: "Delegating", runStatus: "running" });
        const wake = yield* fixture.deliver(started.runId);
        if (!wake) throw new Error("Missing wake");
        yield* TestClock.adjust("1 second");
        const progress = yield* service.get({ canvasId });
        expect(progress.nodes.find((n) => n.id === started.targetNodeId)).toMatchObject({
          markdown: "Checking",
          latestRunId: wake.id,
          runStatus: "running",
        });
        expect(progress.edges.find((e) => e.id === started.edgeId)?.toolSummary?.runId).toBe(
          wake.id,
        );
        return { canvasId, started, wake };
      }).pipe(Effect.provide(Layer.fresh(Canvas.layer)), Effect.scoped);
      fixture.replies.push({ markdown: "Finished" });
      const final = yield* fixture.deliver(wake.id);
      const service = yield* Canvas.CanvasOrchestrationService;
      yield* service.get({ canvasId });
      const done = yield* settle(service, started);
      expect(done.nodes.find((n) => n.id === started.targetNodeId)).toMatchObject({
        markdown: "Finished",
        latestRunId: final?.id,
        runStatus: "completed",
      });
      expect(done.nodes.find((n) => n.kind === "diff")?.diffVersions?.[0]).toMatchObject({
        runId: final?.id,
        fromTurnCount: 0,
        appRunOrdinal: 3,
        filesChanged: [{ path: "earlier.ts", additions: 2, deletions: 1 }],
      });
      expect(done.nodes.filter((n) => n.kind === "image")).toHaveLength(1);
    }).pipe(Effect.provide(fixture.layer));
  });

  it.effect(
    "spawns images generated by completed delegated child threads and strips their embeds",
    () => {
      const fixture = makeFixture();
      return Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped();
        const service = yield* Canvas.CanvasOrchestrationService;
        const {
          board: { id: canvasId },
        } = yield* service.create({ projectId });
        const prompt = card(canvasId, "delegated-images", "Make 3 mockups with Codex");
        yield* service.saveGraph({ canvasId, createNodes: [prompt] });
        const png = Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=",
          "base64",
        );
        const mockup1 = path.join(dir, "mockup-1.png");
        const mockup2 = path.join(dir, "mockup-2.png");
        const nested = path.join(dir, "nested.png");
        const cancelled = path.join(dir, "cancelled.png");
        yield* fs.writeFile(mockup1, png);
        yield* fs.writeFile(mockup2, png);
        yield* fs.writeFile(nested, png);
        yield* fs.writeFile(cancelled, png);
        fixture.replies.push(
          {
            markdown: "Delegating to Codex",
            delegate: true,
            delegatedChildren: [
              {
                driver: "codex",
                status: "completed",
                images: [{ path: mockup1 }, { path: mockup2 }],
              },
              { driver: "codex", status: "cancelled", images: [{ path: cancelled }] },
              {
                driver: "antigravity",
                status: "completed",
                nestedAntigravityImages: [{ path: nested }],
              },
            ],
          },
          {
            markdown:
              "Here are the 3 mockups:\n\n![](<" +
              mockup1 +
              ">)\n\n![](<" +
              mockup2 +
              ">)\n\n![](<" +
              nested +
              ">)",
          },
        );
        const started = yield* service.runPrompt({
          canvasId,
          promptNodeId: prompt.id,
          modelSelection,
        });
        yield* TestClock.adjust("1 second");
        const wake = yield* fixture.deliver(started.runId);
        expect(wake).toBeDefined();
        const done = yield* settle(service, started);
        const response = done.nodes.find((n) => n.id === started.targetNodeId);
        expect(response).toMatchObject({
          kind: "response",
          runStatus: "completed",
          markdown: "Here are the 3 mockups:",
        });
        const imageNodes = done.nodes.filter((n) => n.kind === "image");
        expect(imageNodes).toHaveLength(3);
        expect(
          done.edges.filter(
            (e) =>
              e.sourceNodeId === started.targetNodeId &&
              e.edgeKind === "spawn" &&
              imageNodes.some((img) => img.id === e.targetNodeId),
          ),
        ).toHaveLength(3);
      }).pipe(Effect.provide(fixture.layer));
    },
  );

  it.effect(
    "keeps distinct published pages from the parent and delegates as reusable files",
    () => {
      const published = Deferred.makeUnsafe<void>();
      const fixture = makeFixture(Deferred.await(published));
      return Effect.gen(function* () {
        const service = yield* Canvas.CanvasOrchestrationService;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const { attachmentsDir } = yield* ServerConfig.ServerConfig;
        yield* fs.makeDirectory(attachmentsDir, { recursive: true });
        const {
          board: { id: canvasId },
        } = yield* service.create({ projectId });
        const prompt = card(canvasId, "design", "Show me two mockups");
        yield* service.saveGraph({ canvasId, createNodes: [prompt] });
        fixture.replies.push(
          {
            markdown: "Designing",
            delegate: true,
            delegatedChildren: [{ renders: ["Draft", "Alternative"] }],
          },
          { markdown: "Compare these.", renders: ["Final"] },
        );
        const started = yield* service.runPrompt({
          canvasId,
          promptNodeId: prompt.id,
          modelSelection,
        });
        yield* TestClock.adjust("1 second");
        yield* fixture.deliver(started.runId);
        for (const [id, title] of fixture.pages) {
          yield* fs.writeFileString(
            path.join(attachmentsDir, id + ".html"),
            title === "Alternative" ? "<p>B</p>" : "<p>A</p>",
          );
        }
        yield* Deferred.succeed(published, undefined);
        const result = yield* settle(service, started);
        const files = result.nodes.filter((node) => node.kind === "file");
        expect(files.map((node) => node.fileName).sort()).toEqual([
          "Alternative.html",
          "Final.html",
        ]);
        for (const file of files) {
          expect(file).toMatchObject({ htmlRenderHeight: 540, fileMimeType: "text/html" });
          expect(result.edges.find((edge) => edge.targetNodeId === file.id)).toMatchObject({
            sourceNodeId: started.targetNodeId,
            edgeKind: "spawn",
          });
        }
        for (const id of fixture.pages.keys())
          yield* fs.remove(path.join(attachmentsDir, id + ".html"));
        const next = card(canvasId, "combine", "Combine them");
        yield* service.saveGraph({
          canvasId,
          createNodes: [next],
          upsertEdges: files.map((file) => pull(canvasId, file.id, next.id)),
        });
        yield* settle(
          service,
          yield* service.runPrompt({ canvasId, promptNodeId: next.id, modelSelection }),
        );
        const attachments = fixture.launches.at(-1)?.initialMessage?.attachments ?? [];
        expect(attachments.map((file) => file.name).sort()).toEqual([
          "Alternative.html",
          "Final.html",
        ]);
      }).pipe(Effect.provide(fixture.layer));
    },
  );

  it.effect("steers only the running provider attempt with its current model", () => {
    const fixture = makeFixture();
    return Effect.gen(function* () {
      const service = yield* Canvas.CanvasOrchestrationService;
      const threads = yield* ThreadManagement.ThreadManagementService;
      const {
        board: { id: canvasId },
      } = yield* service.create({ projectId });
      const prompt = card(canvasId, "steer", "Build a page");
      yield* service.saveGraph({ canvasId, createNodes: [prompt] });
      fixture.replies.push({ markdown: "", pending: true });
      const { threadId, targetNodeId } = yield* service.runPrompt({
        canvasId,
        promptNodeId: prompt.id,
        modelSelection,
      });
      const [initial] = (yield* threads.getThreadRecords(threadId, ["runs"])).runs;
      if (!initial?.rootNodeId) throw new Error("Missing active run");
      const run = {
        ...initial,
        activeAttemptId: RunAttemptId.make("current"),
        modelSelection: { ...modelSelection, model: "active-model" },
      };
      const turn = {
        id: ProviderTurnId.make("turn"),
        nodeId: initial.rootNodeId,
        runAttemptId: run.activeAttemptId,
        providerThreadId: ProviderThreadId.make("provider"),
        nativeTurnRef: null,
        ordinal: 1,
        status: "running" as const,
        startedAt: time,
        completedAt: null,
      };
      const input = { canvasId, nodeId: targetNodeId, promptText: "  Use blue  " };
      for (const status of ["preparing", "starting", "completed"] as const) {
        fixture.imported.set(threadId, {
          ...projection(threadId),
          runs: [{ ...run, status }],
          providerTurns: [turn],
        });
        expect(yield* service.steerRun(input)).toEqual({ steered: false });
      }
      for (const providerTurns of [
        [],
        [{ ...turn, status: "pending" as const }],
        [{ ...turn, runAttemptId: RunAttemptId.make("previous") }],
      ]) {
        fixture.imported.set(threadId, { ...projection(threadId), runs: [run], providerTurns });
        expect(yield* service.steerRun(input)).toEqual({ steered: false });
      }
      fixture.imported.set(threadId, {
        ...projection(threadId),
        runs: [run],
        providerTurns: [turn],
      });
      for (const promptText of [" ", "/logout"]) {
        expect(yield* Effect.flip(service.steerRun({ ...input, promptText }))).toMatchObject({
          reason: "invalid_prompt",
        });
      }
      expect(yield* service.steerRun({ ...input, promptText: "/compact" })).toEqual({
        steered: false,
      });
      expect(fixture.sends).toHaveLength(0);
      expect(yield* service.steerRun(input)).toEqual({ steered: true, delivery: "steered" });
      expect(fixture.sends).toMatchObject([
        {
          projectId,
          threadId,
          mode: "steer",
          text: "Use blue",
          attachments: [],
          modelSelection: run.modelSelection,
          createdBy: "user",
          creationSource: "web",
        },
      ]);
    }).pipe(Effect.provide(fixture.layer));
  });

  it("replaces superseded assistant messages and items on restart, live and on restore", () => {
    const threadId = ThreadId.make("restart");
    const fixture = makeFixture();
    fixture.replies.push({ markdown: "", pending: true });
    const run = fixture.start(threadId, MessageId.make("initial"));
    const restarted = { ...run, rootNodeId: NodeId.make("new-root") };
    function answer(owner: OrchestrationV2Run, text: string) {
      const node = assistantNode(owner);
      const nodeId = node.id;
      const base = { threadId, runId: run.id, nodeId, text, streaming: false, updatedAt: time };
      const message = {
        ...base,
        id: MessageId.make(text),
        role: "assistant" as const,
        createdBy: "agent" as const,
        creationSource: "provider" as const,
        attachments: [],
        createdAt: time,
      };
      const item: OrchestrationV2TurnItem = {
        ...base,
        id: TurnItemId.make(text),
        type: "assistant_message",
        messageId: message.id,
        providerThreadId: null,
        providerTurnId: node.providerTurnId,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 1,
        status: "completed",
        title: null,
        startedAt: time,
        completedAt: time,
      };
      return { node, message, item };
    }
    const before = answer(run, "Old");
    const after = answer(restarted, "New");
    const original = makeCanvasTurn(run.id);
    original.restore({
      runs: [run],
      nodes: [before.node],
      messages: [before.message],
      turnItems: [before.item],
      providerThreads: [],
      providerTurns: [],
    });
    expect(original.markdown()).toBe("Old");

    const live = makeCanvasTurn(run.id);
    live.apply({ type: "run.updated", payload: run });
    for (const nodeId of [null, run.rootNodeId]) {
      live.apply({ type: "message.updated", payload: { ...before.message, nodeId } });
      expect(live.markdown()).toBe("Old");
    }
    live.apply({ type: "node.updated", payload: before.node });
    live.apply({ type: "message.updated", payload: before.message });
    expect(live.markdown()).toBe("Old");
    live.apply({ type: "turn-item.updated", payload: before.item });
    expect(live.markdown()).toBe("Old");
    live.apply({ type: "run.updated", payload: restarted });
    expect(live.markdown()).toBe("");
    live.apply({ type: "message.updated", payload: before.message });
    live.apply({ type: "message.updated", payload: after.message });
    live.apply({ type: "turn-item.updated", payload: after.item });
    expect(live.markdown()).toBe("");
    expect(live.apply({ type: "node.updated", payload: after.node })).toBe(true);
    live.apply({ type: "turn-item.updated", payload: before.item });
    expect(live.markdown()).toBe("New");
    for (const turnItems of [[], [before.item], [before.item, after.item]]) {
      const restored = makeCanvasTurn(run.id);
      restored.restore({
        runs: [restarted],
        nodes: [before.node, after.node],
        messages: turnItems.length === 2 ? [] : [before.message, after.message],
        turnItems,
        providerThreads: [],
        providerTurns: [],
      });
      expect(restored.markdown()).toBe("New");
    }
  });

  it.effect("stops a delegated cohort between turns without waiting for another wake", () => {
    const fixture = makeFixture();
    return Effect.gen(function* () {
      const service = yield* Canvas.CanvasOrchestrationService;
      const {
        board: { id: canvasId },
      } = yield* service.create({ projectId });
      const prompt = card(canvasId, "stop", "Delegate this");
      yield* service.saveGraph({ canvasId, createNodes: [prompt] });
      fixture.replies.push({ markdown: "Delegating", delegate: true });
      const started = yield* service.runPrompt({
        canvasId,
        promptNodeId: prompt.id,
        modelSelection,
      });
      yield* TestClock.adjust("1 second");
      expect(
        yield* service.steerRun({ canvasId, nodeId: started.targetNodeId, promptText: "Wait" }),
      ).toEqual({ steered: false });
      expect(fixture.sends).toHaveLength(0);
      expect(yield* service.cancelRun({ canvasId, nodeId: prompt.id })).toEqual({ stopped: true });
      const done = yield* settle(service, started);
      expect(done.nodes.find((n) => n.id === started.targetNodeId)?.runStatus).toBe("interrupted");
    }).pipe(Effect.provide(fixture.layer));
  });

  it.effect("interrupts the active wake even before Canvas has saved its new run id", () => {
    const fixture = makeFixture();
    return Effect.gen(function* () {
      const service = yield* Canvas.CanvasOrchestrationService;
      const {
        board: { id: canvasId },
      } = yield* service.create({ projectId });
      const prompt = card(canvasId, "stop-wake", "Delegate this");
      yield* service.saveGraph({ canvasId, createNodes: [prompt] });
      fixture.replies.push(
        { markdown: "Delegating", delegate: true },
        { markdown: "Following up", pending: true },
      );
      const started = yield* service.runPrompt({
        canvasId,
        promptNodeId: prompt.id,
        modelSelection,
      });
      const wake = yield* fixture.deliver(started.runId);
      expect(yield* service.cancelRun({ canvasId, nodeId: prompt.id })).toEqual({ stopped: true });
      expect(fixture.interrupts[0]?.runId).toBe(wake?.id);
      const done = yield* settle(service, started);
      expect(done.nodes.find((n) => n.id === started.targetNodeId)).toMatchObject({
        runStatus: "interrupted",
        markdown: "Following up",
      });
    }).pipe(Effect.provide(fixture.layer));
  });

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
          kind: "response",
          runStatus: "completed",
          markdown: "Made a change.",
        });
        const diff = done.nodes.find((node) => node.kind === "diff");
        expect(diff).toMatchObject({
          kind: "diff",
          runStatus: "completed",
          diffVersions: [{ version: 1 }],
        });
        expect(done.edges.find((edge) => edge.targetNodeId === diff?.id)).toMatchObject({
          sourceNodeId: started.targetNodeId,
          edgeKind: "spawn",
          sourceHandle: "artifact-out",
          targetHandle: "artifact-in",
        });
        expect(fixture.launches).toHaveLength(1);
        expect(fixture.sends).toHaveLength(0);
      }).pipe(Effect.provide(fixture.layer));
    },
  );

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
      const block = {
        ...pull(canvasId, note.id, scoped.id, {
          kind: "markdown_blocks",
          blockIds: ["p-3"],
        }),
        id: CanvasEdgeId.make("block"),
      };
      const full = pull(canvasId, note.id, whole.id, { kind: "whole_card" });
      yield* service.saveGraph({
        canvasId,
        createNodes: [note, scoped, whole],
        upsertEdges: [section, block, full],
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
      expect(packet).toContain("Only the selected words here.");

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
      expect(images[0]?.position.x).toBeGreaterThan(parent.position.x + CARD_WIDTH);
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
      fixture.replies.push({
        markdown: "![](<" + file + ">)",
        images: [{ path: file }],
        imageChild: true,
      });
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

  it.effect("keeps running card layout through progress and image-only completion", () => {
    const hold = Deferred.makeUnsafe<void>();
    const fixture = makeFixture(Deferred.await(hold));
    return Effect.gen(function* () {
      const service = yield* Canvas.CanvasOrchestrationService;
      const {
        board: { id: canvasId },
      } = yield* service.create({ projectId });
      const prompt = { ...card(canvasId, "draw", "An oak"), imageAspectRatio: "auto" as const };
      yield* service.saveGraph({ canvasId, createNodes: [prompt] });
      fixture.replies.push({ markdown: "", images: [{ data: "iVBORw0KGgo=" }] });
      const run = yield* service.runPrompt({ canvasId, promptNodeId: prompt.id, modelSelection });
      const moved = { id: prompt.id, position: { x: 20, y: 30 }, width: 420 };
      const resized = {
        id: run.targetNodeId,
        position: { x: 510, y: 70 },
        width: 460,
        height: 340,
      };
      yield* service.saveGraph({ canvasId, layout: [moved, resized] });
      yield* Deferred.succeed(hold, undefined);
      const done = yield* settle(service, run);
      expect(done.nodes.find(({ id }) => id === prompt.id)).toMatchObject({
        ...moved,
        tuckedIntoNodeId: run.targetNodeId,
      });
      const imageNode = done.nodes.find(({ id }) => id === run.targetNodeId);
      expect(imageNode).toMatchObject({
        ...resized,
        kind: "image",
      });
      expect(imageNode?.runStatus).toBeUndefined();
      expect(imageNode?.runCompletedAt).toBeUndefined();
      expect(done.board.lastRunCompletedAt).toBeUndefined();
    }).pipe(Effect.scoped, Effect.provide(fixture.layer));
  });

  it.effect(
    "attaches generated images and diffs beside the response and preserves upstream hints",
    () => {
      const fixture = makeFixture();
      return Effect.gen(function* () {
        const service = yield* Canvas.CanvasOrchestrationService;
        const { board } = yield* service.create({ projectId });
        const canvasId = board.id;
        const root = card(canvasId, "root", "Change the design");
        const follow = card(canvasId, "follow", "Describe this");
        const inspectDiff = card(canvasId, "inspect", "Review this change");
        yield* service.saveGraph({ canvasId, createNodes: [root, follow, inspectDiff] });
        fixture.replies.push({
          markdown: "Changed.",
          file: "src/main.ts",
          images: [{ data: "iVBORw0KGgo=" }],
        });
        const run = yield* service.runPrompt({ canvasId, promptNodeId: root.id, modelSelection });
        const result = yield* settle(service, run);
        const response = result.nodes.find((node) => node.id === run.targetNodeId);
        const image = result.nodes.find((node) => node.kind === "image");
        const diff = result.nodes.find((node) => node.kind === "diff");
        if (!response || !image || !diff) throw new Error("Missing response, image, or diff");
        expect(response.kind).toBe("response");
        expect(response.runCompletedAt).toBe(response.updatedAt);
        expect(image.runCompletedAt).toBeUndefined();
        expect(diff.runCompletedAt).toBeUndefined();
        expect(image.position.x).toBe(diff.position.x);
        expect(diff.position.y).toBeGreaterThan(image.position.y + 408);
        for (const artifact of [image, diff]) {
          expect(result.edges.find((edge) => edge.targetNodeId === artifact.id)).toMatchObject({
            sourceNodeId: response.id,
            sourceHandle: "artifact-out",
            targetHandle: "artifact-in",
          });
        }
        yield* service.saveGraph({
          canvasId,
          upsertEdges: [
            pull(canvasId, image.id, follow.id),
            pull(canvasId, diff.id, inspectDiff.id),
            pull(canvasId, root.id, inspectDiff.id),
          ],
        });
        const next = yield* service.runPrompt({
          canvasId,
          promptNodeId: follow.id,
          modelSelection,
        });
        yield* settle(service, next);
        const imagePacket = fixture.launches.at(-1)?.initialMessage?.text;
        expect(imagePacket).toContain("Changed.");
        expect(imagePacket?.split('scope="image"')[1]).toContain(
          "Upstream turn inspected: src/main.ts",
        );
        const diffRun = yield* service.runPrompt({
          canvasId,
          promptNodeId: inspectDiff.id,
          modelSelection,
        });
        yield* settle(service, diffRun);
        const diffPacket = fixture.launches.at(-1)?.initialMessage?.text;
        expect(diffPacket).toContain("+new");
        expect(diffPacket).toContain("Upstream turn inspected: src/main.ts");
      }).pipe(Effect.scoped, Effect.provide(fixture.layer));
    },
  );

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
        runCompletedAt: expect.any(String),
      });
      expect(result.board.lastRunFailedAt).toBe(
        result.nodes.find(({ id }) => id === started.targetNodeId)?.runCompletedAt,
      );
      expect(result.board.lastRunCompletedAt).toBe(result.board.lastRunFailedAt);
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
      const second = card(canvasId, "second", "", 420);
      const saved = yield* service.saveGraph({
        canvasId,
        createNodes: [image, note, first, second],
        upsertEdges: [
          pull(canvasId, image.id, first.id),
          pull(canvasId, image.id, second.id),
          pull(canvasId, note.id, first.id),
        ],
      });
      const annotated = yield* service.saveGraph({
        canvasId,
        edit: {
          type: "prompt",
          id: second.id,
          annotations: [
            {
              record: {
                version: 1,
                kind: "preview-annotation",
                contextId: ComposerContextId.make("preview-annotation_page"),
                label: "Page",
                annotationId: "page",
                pageUrl: "https://example.org",
                pageTitle: "Page",
                comment: "Change this header",
                targetSummary: "1 marked region",
                styleChanges: [],
              },
              screenshot: {
                type: "image",
                id: uploadedId,
                name: "page.png",
                mimeType: "image/png",
                sizeBytes: 3,
              },
            },
            {
              record: {
                version: 1,
                kind: "review-comment",
                contextId: ComposerContextId.make("review-comment_file"),
                label: "header.ts",
                sectionId: "unstaged",
                sectionTitle: "Working tree",
                filePath: "src/header.ts",
                startIndex: 1,
                endIndex: 2,
                rangeLabel: "+2 to +3",
                text: "Match the mockup",
                diff: "+const color = 'green'",
              },
            },
          ],
        },
      });
      expect(annotated.upsertNodes[0]?.annotations?.[0]?.screenshot?.id).not.toBe(uploadedId);
      const savedImageId = saved.upsertNodes.find(({ id }) => id === image.id)?.imageAttachmentId;
      expect(savedImageId).toBeDefined();
      expect(savedImageId).not.toBe(uploadedId);
      yield* fs.remove(uploadedPath);
      for (const prompt of [first, second]) {
        if (prompt === second) {
          const flattened = ChatAttachmentId.make(createPendingAttachmentId());
          yield* fs.writeFile(path.join(attachmentsDir, flattened + ".png"), Uint8Array.of(4, 5));
          const edit = {
            type: "saveSketch",
            id: image.id,
            imageAttachmentId: flattened,
            imageName: "mockup.png",
            imageMimeType: "image/png",
            imageSketch: {
              elements: [],
              comments: [
                { id: "a", x: 10, y: 10, text: " Move this " },
                { id: "b", x: 15, y: 15, text: " " },
                { id: "c", x: 20, y: 20, text: "Keep this" },
              ],
            },
          } as const;
          const changed = yield* service.saveGraph({ canvasId, edit });
          expect(changed.upsertNodes[0]?.imageAttachmentId).not.toBe(flattened);
          const reopened = yield* service.saveGraph({ canvasId, edit });
          expect(reopened.upsertNodes[0]?.sourceImageAttachmentId).toBe(savedImageId);
        }
        const run = yield* service.runPrompt({
          canvasId,
          promptNodeId: prompt.id,
          modelSelection,
        });
        expect(run.dispatchMode).toBe("FRESH_SCOPED_SESSION");
        yield* settle(service, run);
      }
      const attachments = fixture.launches.map(({ initialMessage }) =>
        initialMessage?.attachments.at(-1),
      );
      expect(attachments).toMatchObject([
        { type: "image", name: "mockup.png", mimeType: "image/png", sizeBytes: 3 },
        { type: "image", name: "mockup.png", mimeType: "image/png", sizeBytes: 2 },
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
      const message = fixture.launches[1]?.initialMessage;
      expect(message?.attachments).toHaveLength(2);
      expect(message?.attachments[0]).toMatchObject({ name: "page.png", sizeBytes: 3 });
      expect(message?.text).toContain(
        "Image comments on mockup.png:\n[1] Move this\n[2] Keep this",
      );
      const restored = yield* service.saveGraph({
        canvasId,
        edit: { type: "restoreImage", id: image.id },
      });
      expect(restored.upsertNodes[0]?.imageAttachmentId).toBe(savedImageId);
      expect(restored.upsertNodes[0]?.imageSketch).toBeUndefined();
      expect(restored.upsertNodes[0]?.sourceImageAttachmentId).toBeUndefined();
      expect(message?.text).toContain("https://example.org");
      expect(message?.text).toContain("Change this header");
      expect(message?.text).toContain("src/header.ts");
      expect(message?.text).toContain("+2 to +3");
      expect(message?.text).toContain("Match the mockup");
      expect(message?.text).toContain("+const color = 'green'");
      expect(message?.text).toContain("Address the attached comments.");
      expect(fixture.launches[1]?.title).toBe("Change this header");
      expect(fixture.titleRequests).toContain("Change this header");
      const snapshot = yield* service.get({ canvasId });
      const sent = snapshot.nodes.find((node) => node.id === second.id);
      if (!sent) throw new Error("Missing annotated prompt");
      expect(sent.promptText).toBe("");
      expect(sent.annotations).toEqual(annotated.upsertNodes[0]?.annotations);
      expect(contextSlices(snapshot, sent, pull(canvasId, sent.id, first.id))[0]).toMatchObject({
        breadcrumb: 'Root Prompt: "Change this header Match the mockup"',
        content: "Change this header\nMatch the mockup",
      });
    }).pipe(Effect.provide(fixture.layer));
  });

  it.effect(
    "cancelling an active generation before any output removes the placeholder card and unlocks the prompt",
    () => {
      const fixture = makeFixture();
      return Effect.gen(function* () {
        const service = yield* Canvas.CanvasOrchestrationService;
        const { board } = yield* service.create({ projectId });
        const canvasId = board.id;
        const prompt = card(canvasId, "prompt-cancel-empty", "Forgot to attach image");
        yield* service.saveGraph({ canvasId, createNodes: [prompt] });
        fixture.replies.push({ markdown: "", pending: true });

        const started = yield* service.runPrompt({
          canvasId,
          promptNodeId: prompt.id,
          modelSelection,
        });
        const cancelled = yield* service.cancelRun({ canvasId, nodeId: prompt.id });
        expect(cancelled).toEqual({ stopped: true });
        expect(fixture.interrupts).toHaveLength(1);
        expect(fixture.interrupts[0]).toMatchObject({
          projectId,
          threadId: started.threadId,
          runId: started.runId,
          followRestart: true,
        });

        const settled = yield* settle(service, started);
        expect(settled.nodes.map((node) => node.id)).toEqual([prompt.id]);
        expect(settled.edges).toHaveLength(0);

        const late = yield* service.saveGraph({
          canvasId,
          layout: [{ id: started.targetNodeId, width: 480 }],
        });
        expect(late.layout).toEqual([]);

        const idleCancel = yield* service.cancelRun({ canvasId, nodeId: prompt.id });
        expect(idleCancel).toEqual({ stopped: false });

        fixture.replies.push({ markdown: "Updated with image." });
        const rerun = yield* service.runPrompt({
          canvasId,
          promptNodeId: prompt.id,
          modelSelection,
        });
        const finalBoard = yield* settle(service, rerun);
        expect(finalBoard.nodes.find((node) => node.id === rerun.targetNodeId)).toMatchObject({
          kind: "response",
          markdown: "Updated with image.",
          runStatus: "completed",
        });
      }).pipe(Effect.scoped, Effect.provide(fixture.layer));
    },
  );

  it.effect(
    "cancelling a response card with partial output preserves the interrupted response",
    () => {
      const fixture = makeFixture();
      return Effect.gen(function* () {
        const service = yield* Canvas.CanvasOrchestrationService;
        const { board } = yield* service.create({ projectId });
        const canvasId = board.id;
        const prompt = card(canvasId, "prompt-cancel-partial", "Draft a plan");
        yield* service.saveGraph({ canvasId, createNodes: [prompt] });
        fixture.replies.push({ markdown: "Partial plan so far...", pending: true });

        const started = yield* service.runPrompt({
          canvasId,
          promptNodeId: prompt.id,
          modelSelection,
        });
        const cancelled = yield* service.cancelRun({ canvasId, nodeId: started.targetNodeId });
        expect(cancelled).toEqual({ stopped: true });

        const settled = yield* settle(service, started);
        expect(settled.nodes.find((node) => node.id === started.targetNodeId)).toMatchObject({
          kind: "response",
          markdown: "Partial plan so far...",
          runStatus: "interrupted",
        });
        expect(
          settled.nodes.find((node) => node.id === started.targetNodeId)?.runCompletedAt,
        ).toBeUndefined();
        expect(settled.board.lastRunCompletedAt).toBeUndefined();
        expect(settled.edges.find((edge) => edge.id === started.edgeId)?.toolSummary?.status).toBe(
          "interrupted",
        );
      }).pipe(Effect.scoped, Effect.provide(fixture.layer));
    },
  );

  it.effect(
    "re-anchors context and spawn edge handles while guarding spawn endpoints and metadata",
    () => {
      const fixture = makeFixture();
      return Effect.gen(function* () {
        const service = yield* Canvas.CanvasOrchestrationService;
        const { board } = yield* service.create({ projectId });
        const canvasId = board.id;
        const note = {
          ...card(canvasId, "note", ""),
          kind: "note" as const,
          markdown: "Reference note",
        };
        const prompt = card(canvasId, "prompt", "Use the note");
        const wire = {
          ...pull(canvasId, note.id, prompt.id),
          sourceHandle: "right",
          targetHandle: "left",
        };
        yield* service.saveGraph({
          canvasId,
          createNodes: [note, prompt],
          upsertEdges: [wire],
        });
        const started = yield* service.runPrompt({
          canvasId,
          promptNodeId: prompt.id,
          modelSelection,
        });
        const settled = yield* settle(service, started);
        const spawn = settled.edges.find((edge) => edge.id === started.edgeId);
        expect(spawn).toMatchObject({
          edgeKind: "spawn",
          sourceHandle: "bottom",
          targetHandle: "top",
        });
        if (!spawn) throw new Error("Missing spawn edge");

        const { toolSummary: _, ...spawnWithoutSummary } = spawn;
        yield* service.saveGraph({
          canvasId,
          upsertEdges: [
            { ...wire, sourceHandle: "bottom", targetHandle: "right" },
            {
              ...spawnWithoutSummary,
              sourceHandle: "right",
              targetHandle: "left",
            },
          ],
        });
        const after = yield* service.get({ canvasId });
        expect(after.edges.find((edge) => edge.id === wire.id)).toMatchObject({
          sourceHandle: "bottom",
          targetHandle: "right",
        });
        expect(after.edges.find((edge) => edge.id === spawn.id)).toMatchObject({
          sourceHandle: "right",
          targetHandle: "left",
          toolSummary: spawn.toolSummary,
        });

        const forged = yield* Effect.flip(
          service.saveGraph({
            canvasId,
            upsertEdges: [
              {
                ...spawn,
                id: CanvasEdgeId.make("forged-spawn"),
              },
            ],
          }),
        );
        expect(forged).toMatchObject({ _tag: "CanvasValidationError", reason: "invalid_graph" });

        const rewiredSpawn = yield* Effect.flip(
          service.saveGraph({
            canvasId,
            upsertEdges: [{ ...spawn, sourceNodeId: note.id }],
          }),
        );
        expect(rewiredSpawn).toMatchObject({
          _tag: "CanvasValidationError",
          reason: "invalid_graph",
        });
      }).pipe(Effect.scoped, Effect.provide(fixture.layer));
    },
  );

  it.effect(
    "promotes pending file uploads with sidecars, sends them as file attachments, and cleans up on delete",
    () => {
      const fixture = makeFixture();
      return Effect.gen(function* () {
        const service = yield* Canvas.CanvasOrchestrationService;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const { attachmentsDir } = yield* ServerConfig.ServerConfig;
        const videoPendingId = ChatAttachmentId.make(createPendingAttachmentId(".mp4"));
        const docPendingId = ChatAttachmentId.make(createPendingAttachmentId(".docx"));
        const videoPendingPath = path.join(attachmentsDir, videoPendingId + ".mp4");
        const docPendingPath = path.join(attachmentsDir, docPendingId + ".docx");
        yield* fs.makeDirectory(attachmentsDir, { recursive: true });
        yield* fs.writeFile(videoPendingPath, Uint8Array.of(0, 0, 0, 24, 102, 116, 121, 112));
        yield* fs.writeFile(docPendingPath, Uint8Array.of(80, 75, 3, 4));
        yield* fs.writeFileString(docPendingPath + ".txt", "Extracted document text");

        const { board } = yield* service.create({ projectId });
        const canvasId = board.id;
        const videoCard = {
          ...card(canvasId, "video", "", -200),
          kind: "file",
          fileAttachmentId: videoPendingId,
          fileName: "demo.mp4",
          fileMimeType: "video/mp4",
          fileSizeBytes: 8,
        } satisfies CanvasNode;
        const emptyFileCard = {
          ...card(canvasId, "doc", "", 0),
          kind: "file",
        } satisfies CanvasNode;
        const prompt = card(canvasId, "prompt", "Summarize these files", 420);

        const created = yield* service.saveGraph({
          canvasId,
          createNodes: [videoCard, emptyFileCard, prompt],
          upsertEdges: [pull(canvasId, videoCard.id, prompt.id)],
        });
        const promotedVideo = created.upsertNodes.find((node) => node.id === videoCard.id);
        expect(promotedVideo?.fileAttachmentId).toBeDefined();
        expect(promotedVideo?.fileAttachmentId).not.toBe(videoPendingId);
        expect(promotedVideo?.fileAttachmentId?.endsWith("-mp4")).toBe(true);
        const canvasVideoPath = path.join(attachmentsDir, promotedVideo!.fileAttachmentId + ".mp4");
        expect(yield* fs.exists(canvasVideoPath)).toBe(true);

        const attached = yield* service.saveGraph({
          canvasId,
          edit: {
            type: "attachFile",
            id: emptyFileCard.id,
            fileAttachmentId: docPendingId,
            fileName: "spec.docx",
            fileMimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            fileSizeBytes: 4,
          },
          upsertEdges: [pull(canvasId, emptyFileCard.id, prompt.id)],
        });
        const promotedDoc = attached.upsertNodes.find((node) => node.id === emptyFileCard.id);
        expect(promotedDoc?.fileAttachmentId?.endsWith("-docx")).toBe(true);
        const canvasDocPath = path.join(attachmentsDir, promotedDoc!.fileAttachmentId + ".docx");
        expect(yield* fs.exists(canvasDocPath + ".txt")).toBe(true);

        const run = yield* service.runPrompt({
          canvasId,
          promptNodeId: prompt.id,
          modelSelection,
        });
        yield* settle(service, run);
        const sent = fixture.launches.at(-1)?.initialMessage;
        expect(sent?.text).toContain('scope="file"');
        expect(sent?.text).toContain("<filename>demo.mp4</filename>");
        expect(sent?.text).toContain("<filename>spec.docx</filename>");
        expect(sent?.attachments).toHaveLength(2);
        expect(sent?.attachments.map((attachment) => [attachment.type, attachment.name])).toEqual([
          ["file", "demo.mp4"],
          ["file", "spec.docx"],
        ]);
        const threadDocAttachment = sent?.attachments[1];
        const threadDocPath = path.join(attachmentsDir, threadDocAttachment!.id + ".docx");
        expect(yield* fs.exists(threadDocPath)).toBe(true);
        expect(yield* fs.exists(threadDocPath + ".txt")).toBe(true);

        yield* service.saveGraph({ canvasId, deleteNodeIds: [videoCard.id] });
        expect(yield* fs.exists(canvasVideoPath)).toBe(false);
        expect(yield* fs.exists(canvasDocPath)).toBe(true);
        expect(yield* fs.exists(threadDocPath)).toBe(true);

        yield* service.remove({ canvasId });
        expect(yield* fs.exists(canvasDocPath)).toBe(false);
        expect(yield* fs.exists(canvasDocPath + ".txt")).toBe(false);
        expect(yield* fs.exists(threadDocPath)).toBe(true);
      }).pipe(Effect.scoped, Effect.provide(fixture.layer));
    },
  );
});
