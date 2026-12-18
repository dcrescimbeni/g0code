import { tidyCanvas } from "@t3tools/shared/canvasTidy";
import { isSlashCommand } from "@t3tools/shared/composerTrigger";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as ServerSettings from "../serverSettings.ts";
import * as Schedule from "effect/Schedule";
import * as Cause from "effect/Cause";
import {
  formatComposerContextReference,
  projectComposerContextForProvider,
} from "@t3tools/shared/composerContextReferences";
import * as AgentSessionScanner from "../project/AgentSessionScanner.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import { listLocalT3Sessions, readLocalT3Session } from "./localT3Sessions.ts";
import {
  bestCanvasHandles,
  CARD_WIDTH,
  placeCanvasArtifact,
  placeCanvasCard,
  placeCanvasChild,
  isCanvasNodeVisible,
  canResumeCanvasThread,
  hasUpstreamPrompt,
  hotResumeSource,
  diffThreadId,
  canvasDiffRange,
} from "@t3tools/shared/canvasGraph";
import {
  CanvasEdgeId,
  CanvasError,
  CanvasId,
  CanvasNodeId,
  CanvasNotFoundError,
  CanvasValidationError,
  type ChatAttachment,
  ChatAttachmentId,
  ChatFileAttachment,
  ChatImageAttachment,
  CommandId,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  DEFAULT_RUNTIME_MODE,
  MessageId,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
  ThreadId,
  type CanvasArrowToolSummary,
  type CanvasBoard,
  type CanvasBoardListEvent,
  type CanvasDelta,
  type CanvasCreateInput,
  type CanvasDeleteInput,
  type CanvasDiffVersionCheckpoint,
  type CanvasEdge,
  type CanvasGetInput,
  type CanvasListSessionsInput,
  type CanvasListSessionsResult,
  type CanvasImportSessionInput,
  type CanvasImportSessionResult,
  type ProjectId,
  type CanvasListInput,
  type CanvasNode,
  type CanvasRenameInput,
  type CanvasRollbackDiffInput,
  type CanvasRpcError,
  type CanvasCancelRunInput,
  type CanvasCancelRunResult,
  type CanvasSteerRunInput,
  type CanvasSteerRunResult,
  type CanvasRunPromptInput,
  type CanvasRunPromptResult,
  type CanvasSaveGraphInput,
  type CanvasSnapshot,
  type CanvasStreamEvent,
  type CanvasSubscribeInput,
  type OrchestrationV2TurnItem,
  type RunId,
} from "@t3tools/contracts";
import {
  buildScopedContextPacket,
  extractFirstFencedCodeBlock,
  parsePerforatedMarkdown,
  replaceCodeBlockInMarkdown,
} from "@t3tools/shared/canvasMarkdown";
import { htmlRenderFileName, type HtmlRenderReference } from "@t3tools/shared/htmlRender";
import { removeGeneratedImageEmbeds } from "@t3tools/shared/generatedImageMarkdown";
import { imageMimeTypeFromBytes, isSvgAttachment } from "@t3tools/shared/image";
import { randomUuidV4 } from "@t3tools/provider-core/server/randomUuid";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Mime from "effect/http/Mime";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as RcMap from "effect/RcMap";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import {
  attachmentFileExtension,
  createDeterministicAttachmentId,
  parseThreadSegmentFromAttachmentId,
  PENDING_ATTACHMENT_THREAD_SEGMENT,
  resolveAttachmentPath,
  resolveAttachmentPathById,
  toSafeThreadAttachmentSegment,
} from "../attachmentStore.ts";
import { parseTurnDiffFilesFromNumstat } from "../checkpointing/Diffs.ts";
import * as CheckpointDiffQuery from "../checkpointing/CheckpointDiffQuery.ts";
import * as ServerConfig from "../config.ts";
import { inferImageExtension } from "../imageMime.ts";
import { isProviderSignOutPrompt } from "../orchestration-v2/CommandPolicy.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as CanvasRepository from "../persistence/CanvasRepository.ts";
import { diffSelectionEdges, resolveCanvasChanges, settlementMembers } from "./canvasChanges.ts";
import {
  annotationTexts,
  canvasResponsePrompt,
  contextSlices,
  focusedDiff,
  incomingContext,
  withImageParents,
} from "./canvasContext.ts";
import {
  canvasDelegation,
  artifactChildThreadIds,
  makeCanvasTurn,
  type CanvasGeneratedImage,
} from "./canvasTurn.ts";

type LinkKind = "context" | "spawn";
type CreateCardsInput = CanvasGetInput & {
  cards: readonly { id?: string; kind: "note" | "response"; title?: string; markdown: string }[];
  fromNodeId?: CanvasNodeId;
  runningResponseId?: CanvasNodeId;
  edgeKind?: LinkKind;
  autoLayout?: boolean;
  edges?: readonly { source: string; target: string; edgeKind?: LinkKind }[];
};
type ConnectNodesInput = CanvasGetInput & {
  sourceNodeId: CanvasNodeId;
  targetNodeId: CanvasNodeId;
  edgeKind?: LinkKind;
};

const makeEdge = Effect.fnUntraced(function* (
  source: CanvasNode,
  target: CanvasNode,
  edgeKind: LinkKind = "context",
) {
  return {
    id: CanvasEdgeId.make(yield* randomUuidV4),
    canvasId: source.canvasId,
    sourceNodeId: source.id,
    targetNodeId: target.id,
    edgeKind,
    ...(edgeKind === "context" && { selector: { kind: "whole_card" as const } }),
  };
});

function edgeHandles(source: CanvasNode, target: CanvasNode) {
  const a = cardBox(source),
    b = cardBox(target);
  return a.y + a.height <= b.y
    ? { sourceHandle: "bottom", targetHandle: "top" }
    : bestCanvasHandles(a, b);
}

export class CanvasOrchestrationService extends Context.Service<
  CanvasOrchestrationService,
  {
    readonly resolveCanvasForThread: (
      threadId: ThreadId,
    ) => Effect.Effect<
      | { canvasId: CanvasId; currentNodeId?: CanvasNodeId; currentPromptNodeId?: CanvasNodeId }
      | undefined,
      CanvasRpcError
    >;
    readonly createCards: (input: CreateCardsInput) => Effect.Effect<CanvasDelta, CanvasRpcError>;
    readonly connectNodes: (
      input: ConnectNodesInput,
    ) => Effect.Effect<
      | { created: true; edge: CanvasEdge; delta: CanvasDelta }
      | { created: false; edge: CanvasEdge; revision: number },
      CanvasRpcError
    >;
    readonly focusNodes: (
      input: CanvasGetInput & { nodeIds: readonly CanvasNodeId[] },
    ) => Effect.Effect<void, CanvasRpcError>;
    readonly listSessions: (
      input: CanvasListSessionsInput,
    ) => Effect.Effect<CanvasListSessionsResult, CanvasRpcError>;
    readonly importSession: (
      input: CanvasImportSessionInput,
    ) => Effect.Effect<CanvasImportSessionResult, CanvasRpcError>;
    readonly list: (
      input: CanvasListInput,
    ) => Effect.Effect<{ readonly boards: ReadonlyArray<CanvasBoard> }, CanvasRpcError>;
    readonly subscribeList: (
      input: CanvasListInput,
    ) => Stream.Stream<CanvasBoardListEvent, CanvasRpcError>;
    readonly get: (input: CanvasGetInput) => Effect.Effect<CanvasSnapshot, CanvasRpcError>;
    readonly subscribe: (
      input: CanvasSubscribeInput,
    ) => Stream.Stream<CanvasStreamEvent, CanvasRpcError>;
    readonly create: (input: CanvasCreateInput) => Effect.Effect<CanvasSnapshot, CanvasRpcError>;
    readonly rename: (input: CanvasRenameInput) => Effect.Effect<CanvasBoard, CanvasRpcError>;
    readonly remove: (
      input: CanvasDeleteInput,
    ) => Effect.Effect<{ readonly deleted: boolean }, CanvasRpcError>;
    readonly saveGraph: (input: CanvasSaveGraphInput) => Effect.Effect<CanvasDelta, CanvasRpcError>;
    readonly runPrompt: (
      input: CanvasRunPromptInput,
    ) => Effect.Effect<CanvasRunPromptResult, CanvasRpcError>;
    readonly cancelRun: (
      input: CanvasCancelRunInput,
    ) => Effect.Effect<CanvasCancelRunResult, CanvasRpcError>;
    readonly steerRun: (
      input: CanvasSteerRunInput,
    ) => Effect.Effect<CanvasSteerRunResult, CanvasRpcError>;
    readonly rollbackDiff: (
      input: CanvasRollbackDiffInput,
    ) => Effect.Effect<CanvasDelta, CanvasRpcError>;
  }
>()("t3/canvas/CanvasOrchestrationService") {}

function runningCard(snapshot: CanvasSnapshot, nodeId: CanvasNodeId) {
  const edge = snapshot.edges.find(
    (candidate) =>
      candidate.toolSummary?.status === "running" &&
      (candidate.sourceNodeId === nodeId || candidate.targetNodeId === nodeId),
  );
  const response = snapshot.nodes.find(
    (candidate) =>
      candidate.runStatus === "running" &&
      (candidate.id === nodeId || candidate.id === edge?.targetNodeId),
  );
  const threadId = response?.backingThreadId ?? edge?.toolSummary?.threadId;
  const runId = response?.latestRunId ?? edge?.toolSummary?.runId;
  return { threadId, runId };
}

function sameStrings(a: ReadonlyArray<string>, b: ReadonlyArray<string>) {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

const nowIso = DateTime.now.pipe(Effect.map(DateTime.formatIso));
const decodeImageAttachment = Schema.decodeEffect(ChatImageAttachment);
const decodeFileAttachment = Schema.decodeEffect(ChatFileAttachment);

function estimatedNodeHeight(kind: CanvasNode["kind"]) {
  switch (kind) {
    case "response":
      return 500;
    case "diff":
      return 460;
    case "image":
      return 408;
    case "file":
      return 488;
    case "note":
      return 220;
    case "prompt":
      return 240;
  }
}

function cardBox(node: CanvasNode) {
  return {
    ...node.position,
    width: node.width ?? CARD_WIDTH,
    height: node.height ?? estimatedNodeHeight(node.kind),
  };
}

function restoreThread(
  snapshot: CanvasSnapshot,
  members: readonly CanvasNode[],
  updatedAt: string,
) {
  const occupied = snapshot.nodes.filter(isCanvasNodeVisible).map(cardBox);
  const cards = members.filter((node) => !node.tuckedIntoNodeId).map(cardBox);
  const overlaps = cards.some((a) =>
    occupied.some(
      (b) =>
        a.x < b.x + b.width + 48 &&
        b.x < a.x + a.width + 48 &&
        a.y < b.y + b.height + 48 &&
        b.y < a.y + a.height + 48,
    ),
  );
  const dx = overlaps
    ? Math.max(...occupied.map((b) => b.x + b.width)) + 96 - Math.min(...cards.map((b) => b.x))
    : 0;
  const dy = overlaps
    ? Math.min(...occupied.map((b) => b.y)) - Math.min(...cards.map((b) => b.y))
    : 0;
  const move = ({ x, y }: CanvasNode["position"]) => ({ x: x + dx, y: y + dy });
  return members.map(({ settledAt: _, ...node }) => ({
    ...node,
    updatedAt,
    position: move(node.position),
  }));
}

function editCode(
  node: CanvasNode,
  blockId: string,
  markdown: string,
  history: Pick<
    NonNullable<CanvasNode["parsedBlocks"]>[number],
    "codeVersions" | "activeCodeVersion"
  >,
) {
  const original = node.markdown ?? "";
  const blocks = node.parsedBlocks ?? parsePerforatedMarkdown(original);
  const text = replaceCodeBlockInMarkdown(original, blocks, blockId, markdown);
  const parsedBlocks = parsePerforatedMarkdown(text, blocks);
  if (!parsedBlocks.some((block) => block.blockId === blockId && block.markdown === markdown)) {
    return undefined;
  }
  return {
    ...node,
    markdown: text,
    parsedBlocks: parsedBlocks.map((block) =>
      block.blockId === blockId ? { ...block, ...history } : block,
    ),
  };
}

function targetCodeBlock(input: CanvasRunPromptInput, context: ReturnType<typeof incomingContext>) {
  if (input.targetCodeBlock) return input.targetCodeBlock;
  if (context.length !== 1) return undefined;
  const entry = context[0];
  if (entry?.source.kind !== "response" || entry.edge.selector?.kind !== "markdown_blocks")
    return undefined;
  const [blockId, extra] = entry.edge.selector.blockIds;
  if (
    blockId &&
    extra === undefined &&
    entry.source.parsedBlocks?.some((block) => block.type === "code" && block.blockId === blockId)
  ) {
    return { responseNodeId: entry.source.id, blockId };
  }
  return undefined;
}

const PROVIDER_REFUSAL = /\b(?:40[13]|forbidden|unauthori[sz]ed|quota|usage limit)\b/iu;

function meaningfulTitle(title: string) {
  const trimmed = title.trim();
  return trimmed === "New thread" ? "" : trimmed;
}

function isThreadRoot(snapshot: CanvasSnapshot, prompt: CanvasNode) {
  if (!isCanvasNodeVisible(prompt)) return false;
  const visible = new Map(
    snapshot.nodes.filter(isCanvasNodeVisible).map((node) => [node.id, node]),
  );
  const incoming = Map.groupBy(
    snapshot.edges.filter((edge) => edge.edgeKind === "context" || edge.edgeKind === "spawn"),
    (edge) => edge.targetNodeId,
  );
  return !hasUpstreamPrompt(prompt.id, visible, incoming);
}

type SessionMessage = AgentSessionScanner.AgentSessionThreadMessage;

function sessionCards(messages: readonly SessionMessage[]) {
  const cards: SessionMessage[] = [];
  for (const message of messages) {
    if (!message.text.trim()) continue;
    const last = cards.at(-1);
    if (last?.role === message.role) {
      cards[cards.length - 1] = { ...last, text: last.text + "\n\n" + message.text };
    } else cards.push(message);
  }
  return cards;
}

function estimateImportedNodeHeight(kind: "prompt" | "response", text: string) {
  const lines = text
    .split("\n")
    .reduce((count, line) => count + Math.max(1, Math.ceil(line.length / 40)), 0);
  return kind === "prompt"
    ? Math.min(404, Math.max(200, 148 + lines * 22))
    : Math.min(564, Math.max(240, 148 + lines * 22));
}

const make = Effect.gen(function* () {
  const scanner = yield* AgentSessionScanner.AgentSessionScanner;
  const projects = yield* ProjectService.ProjectService;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const generatingTitles = new Set<CanvasNodeId>();
  const generator = yield* TextGeneration.TextGeneration;
  const repo = yield* CanvasRepository.CanvasRepository;
  const launcher = yield* ThreadLaunchService.ThreadLaunchService;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const diffs = yield* CheckpointDiffQuery.CheckpointDiffQuery;
  const fs = yield* FileSystem.FileSystem;
  const digest = yield* Digest.Digest;
  const config = yield* ServerConfig.ServerConfig;
  const scope = yield* Scope.Scope;
  const events = yield* PubSub.unbounded<CanvasStreamEvent>();
  const listEvents = yield* PubSub.unbounded<CanvasBoardListEvent>();
  const fingerprints = new Map<CanvasId, string>();
  const fingerprint = (board: CanvasBoard) =>
    JSON.stringify([
      board.title,
      board.nodeCount,
      board.runningCount,
      board.pendingAttentionCount,
      board.lastRunCompletedAt,
      board.lastRunFailedAt,
    ]);
  const publishBoard = Effect.fnUntraced(function* (board: CanvasBoard) {
    const next = fingerprint(board);
    if (fingerprints.get(board.id) === next) return;
    fingerprints.set(board.id, next);
    yield* PubSub.publish(listEvents, { type: "upsert", board });
  });
  const refreshBoard = Effect.fn("CanvasOrchestrationService.refreshBoard")(function* (
    canvasId: CanvasId,
  ) {
    const head = yield* repo.getBoard(canvasId);
    if (head) yield* publishBoard(head.board);
  });
  const writes = yield* RcMap.make({ lookup: (_id: CanvasId) => Semaphore.make(1) });
  const locked = <A, E, R>(effect: Effect.Effect<A, E, R>, { canvasId }: CanvasGetInput) =>
    RcMap.get(writes, canvasId).pipe(
      Effect.flatMap((lock) => lock.withPermits(1)(effect)),
      Effect.scoped,
    );
  const activeArtifacts = new Set<CanvasNodeId>();
  const activeBoards = new Map<ThreadId, CanvasId>();

  // A child's runtime requests arrive on its own stream, outside the backing thread's observer.
  const refreshChildRequest = Effect.fn("CanvasOrchestrationService.refreshChildRequest")(
    function* (threadId: ThreadId) {
      const { thread } = yield* threads.getThreadRecords(threadId, []);
      if (thread.lineage.relationshipToParent !== "subagent") return;
      const canvasId = activeBoards.get(thread.lineage.rootThreadId);
      if (canvasId) yield* refreshBoard(canvasId);
    },
  );
  yield* threads.streamDomainEvents.pipe(
    Stream.filter(
      (event) =>
        event.type === "runtime-request.updated" &&
        activeBoards.size > 0 &&
        !activeBoards.has(event.threadId),
    ),
    Stream.runForEach((event) =>
      refreshChildRequest(event.threadId).pipe(Effect.ignore({ log: true })),
    ),
    Effect.ignore({ log: true }),
    Effect.forkIn(scope),
  );

  const load = Effect.fn("CanvasOrchestrationService.load")(function* (
    canvasId: CanvasId,
    only?: CanvasRepository.CanvasSelection,
  ) {
    return yield* repo
      .get(canvasId, only)
      .pipe(Effect.mapError((cause) => new CanvasError({ operation: "get", canvasId, cause })));
  });

  const read = Effect.fn("CanvasOrchestrationService.read")(function* ({
    canvasId,
  }: CanvasGetInput) {
    const snapshot = yield* load(canvasId);
    return snapshot ?? (yield* new CanvasNotFoundError({ canvasId }));
  });

  const publish = Effect.fn("CanvasOrchestrationService.publish")(function* (canvasId: CanvasId) {
    const snapshot = yield* read({ canvasId });
    yield* publishBoard(snapshot.board);
    yield* PubSub.publish(events, { type: "snapshot", snapshot });
    return snapshot;
  });

  const save = Effect.fn("CanvasOrchestrationService.persist")(function* (
    input: CanvasRepository.CanvasGraphChanges,
    layoutOnly = false,
  ) {
    const updatedAt = yield* nowIso;
    const head = yield* repo
      .saveGraph(input, updatedAt)
      .pipe(
        Effect.mapError(
          (cause) => new CanvasError({ operation: "saveGraph", canvasId: input.canvasId, cause }),
        ),
      );
    if (!head) return yield* new CanvasNotFoundError({ canvasId: input.canvasId });
    const delta: CanvasDelta = {
      ...head,
      upsertNodes: layoutOnly ? [] : (input.upsertNodes ?? []),
      ...(layoutOnly && {
        layout: (input.upsertNodes ?? []).map(({ id, position, width, height, updatedAt }) => ({
          id,
          position,
          ...(width !== undefined && { width }),
          ...(height !== undefined && { height }),
          updatedAt,
        })),
      }),
      upsertEdges: input.upsertEdges ?? [],
      deleteEdgeIds: input.deleteEdgeIds ?? [],
      deleteNodeIds: input.deleteNodeIds ?? [],
    };
    yield* publishBoard(head.board);
    yield* PubSub.publish(events, { type: "delta", delta });
    return delta;
  });

  const screenshotSource = (canvasId: CanvasId, image: ChatImageAttachment) => ({
    canvasId,
    imageAttachmentId: image.id,
    imageName: image.name,
    imageMimeType: image.mimeType,
  });

  const generateTitle = Effect.fn("CanvasOrchestrationService.generateTitle")(function* (
    canvasId: CanvasId,
    projectId: ProjectId,
    promptNodeId: CanvasNodeId,
    message: string,
    attachments: readonly ChatAttachment[],
  ) {
    const project = yield* projects.getById(projectId);
    if (Option.isNone(project)) return;
    const { settings } = resolveProjectSettings(yield* serverSettings.getSettings, projectId);
    const result = yield* generator
      .generateThreadTitle({
        cwd: project.value.workspaceRoot,
        message,
        projectTitle: project.value.title,
        attachments,
        instructions: settings.threadTitleInstructions,
        modelSelection: settings.textGenerationModelSelection,
        projectId,
      })
      .pipe(
        Effect.retry({
          times: 2,
          schedule: Schedule.exponential("2 seconds"),
          while: (error) => !PROVIDER_REFUSAL.test(error.detail),
        }),
      );
    const title = meaningfulTitle(result.title);
    if (!title) return;
    yield* locked(
      Effect.gen(function* () {
        const snapshot = yield* load(canvasId);
        const current = snapshot?.nodes.find((node) => node.id === promptNodeId);
        if (current?.kind !== "prompt" || current.title?.trim()) return;
        yield* save({ canvasId, upsertNodes: [{ ...current, title, updatedAt: yield* nowIso }] });
      }),
      { canvasId },
    );
  });

  const copyImage = Effect.fn("CanvasOrchestrationService.copyImage")(function* (
    node: Pick<CanvasNode, "canvasId" | "imageAttachmentId" | "imageName" | "imageMimeType">,
    owner: CanvasId | ThreadId,
    key: string,
  ) {
    const canvasId = node.canvasId;
    const id = node.imageAttachmentId;
    const path =
      id && resolveAttachmentPathById({ attachmentsDir: config.attachmentsDir, attachmentId: id });
    if (!id || !path)
      return yield* new CanvasValidationError({ canvasId, reason: "invalid_selector" });
    const copyId = createDeterministicAttachmentId(owner, key + ":" + id);
    if (!copyId) return yield* new CanvasValidationError({ canvasId, reason: "invalid_selector" });
    const imageError = (cause: unknown) =>
      new CanvasError({ operation: "copyImage", canvasId, cause });
    const info = yield* fs.stat(path).pipe(Effect.mapError(imageError));
    const copy = yield* decodeImageAttachment({
      type: "image",
      id: ChatAttachmentId.make(copyId),
      name: node.imageName?.trim() || "Image",
      mimeType: Option.getOrElse(Mime.getType(path), () => node.imageMimeType ?? ""),
      sizeBytes: Number(info.size),
    }).pipe(
      Effect.tapError((cause) =>
        Effect.logDebug("canvas image validation failed", { canvasId, cause }),
      ),
      Effect.mapError(() => new CanvasValidationError({ canvasId, reason: "invalid_selector" })),
    );
    const destination = resolveAttachmentPath({
      attachmentsDir: config.attachmentsDir,
      attachment: copy,
    });
    if (!destination)
      return yield* new CanvasValidationError({ canvasId, reason: "invalid_selector" });
    yield* fs.copyFile(path, destination).pipe(Effect.mapError(imageError));
    return copy;
  });

  // Shares enclosing copyFile span.
  const linkOrCopy = Effect.fnUntraced(function* (source: string, destination: string) {
    if (source === destination) return;
    yield* fs.link(source, destination).pipe(
      Effect.catch((error) => {
        if (error.reason._tag === "AlreadyExists") return Effect.void;
        return fs.copyFile(source, destination);
      }),
    );
  });

  const copyFile = Effect.fn("CanvasOrchestrationService.copyFile")(function* (
    node: Pick<CanvasNode, "canvasId" | "fileAttachmentId" | "fileName" | "fileMimeType">,
    owner: CanvasId | ThreadId,
    key: string,
  ) {
    const canvasId = node.canvasId;
    const id = node.fileAttachmentId;
    const path =
      id && resolveAttachmentPathById({ attachmentsDir: config.attachmentsDir, attachmentId: id });
    if (!id || !path)
      return yield* new CanvasValidationError({ canvasId, reason: "invalid_selector" });
    const rawName = node.fileName?.trim() || "File";
    const mimeType =
      node.fileMimeType?.trim() ||
      Option.getOrElse(Mime.getType(path), () => "application/octet-stream");
    const name =
      isSvgAttachment({ name: rawName, mimeType }) && !/\.svg$/i.test(rawName)
        ? `${rawName}.svg`
        : rawName;
    const extension = attachmentFileExtension(name);
    const copyId = createDeterministicAttachmentId(owner, key + ":" + id, extension);
    if (!copyId) return yield* new CanvasValidationError({ canvasId, reason: "invalid_selector" });
    const fileError = (cause: unknown) =>
      new CanvasError({ operation: "copyFile", canvasId, cause });
    const info = yield* fs.stat(path).pipe(Effect.mapError(fileError));
    if (info.type !== "File")
      return yield* new CanvasValidationError({ canvasId, reason: "invalid_selector" });
    const copy = yield* decodeFileAttachment({
      type: "file",
      id: ChatAttachmentId.make(copyId),
      name,
      mimeType: mimeType.toLowerCase(),
      sizeBytes: Number(info.size),
    }).pipe(
      Effect.tapError((cause) =>
        Effect.logDebug("canvas image validation failed", { canvasId, cause }),
      ),
      Effect.mapError(() => new CanvasValidationError({ canvasId, reason: "invalid_selector" })),
    );
    const destination = resolveAttachmentPath({
      attachmentsDir: config.attachmentsDir,
      attachment: copy,
    });
    if (!destination)
      return yield* new CanvasValidationError({ canvasId, reason: "invalid_selector" });
    yield* linkOrCopy(path, destination).pipe(Effect.mapError(fileError));
    const sidecar = `${path}.txt`;
    if (yield* fs.exists(sidecar).pipe(Effect.orElseSucceed(() => false))) {
      yield* linkOrCopy(sidecar, `${destination}.txt`).pipe(Effect.ignore);
    }
    return copy;
  });

  const ownedAttachmentIds = (nodes: readonly CanvasNode[]) =>
    new Set(
      nodes.flatMap((node) => [
        ...(node.imageAttachmentId ? [node.imageAttachmentId] : []),
        ...(node.sourceImageAttachmentId ? [node.sourceImageAttachmentId] : []),
        ...(node.fileAttachmentId ? [node.fileAttachmentId] : []),
        ...(node.annotations?.flatMap(({ screenshot }) => (screenshot ? [screenshot.id] : [])) ??
          []),
      ]),
    );

  const removeCanvasAttachments = Effect.fn("CanvasOrchestrationService.removeCanvasAttachments")(
    function* (canvasId: CanvasId, ids: Iterable<ChatAttachmentId>) {
      const segment = toSafeThreadAttachmentSegment(canvasId);
      if (!segment) return;
      for (const attachmentId of ids) {
        if (parseThreadSegmentFromAttachmentId(attachmentId) !== segment) continue;
        const filePath = resolveAttachmentPathById({
          attachmentsDir: config.attachmentsDir,
          attachmentId,
        });
        if (!filePath) continue;
        yield* fs.remove(filePath, { force: true }).pipe(Effect.ignore);
        yield* fs.remove(`${filePath}.txt`, { force: true }).pipe(Effect.ignore);
      }
    },
  );

  const storeGeneratedImage = Effect.fn("CanvasOrchestrationService.storeGeneratedImage")(
    function* (canvasId: CanvasId, runId: RunId, source: CanvasGeneratedImage, index: number) {
      if ("path" in source) {
        const stat = yield* fs.stat(source.path);
        if (stat.type !== "File" || stat.size > PROVIDER_SEND_TURN_MAX_IMAGE_BYTES) return;
      }
      const bytes =
        "path" in source ? yield* fs.readFile(source.path) : Buffer.from(source.data, "base64");
      const mimeType = imageMimeTypeFromBytes(bytes);
      const id = createDeterministicAttachmentId(canvasId, runId + ":image:" + index);
      if (!id || !mimeType || bytes.byteLength > PROVIDER_SEND_TURN_MAX_IMAGE_BYTES) return;
      const name = "image-" + (index + 1) + inferImageExtension({ mimeType, fileName: "" });
      const attachment: ChatImageAttachment = {
        type: "image",
        id: ChatAttachmentId.make(id),
        name,
        mimeType,
        sizeBytes: bytes.byteLength,
      };
      const path = resolveAttachmentPath({ attachmentsDir: config.attachmentsDir, attachment });
      if (!path) return;
      yield* fs.makeDirectory(config.attachmentsDir, { recursive: true });
      yield* fs.writeFile(path, bytes);
      return { attachment, source };
    },
  );

  const storeHtmlRender = Effect.fn("CanvasOrchestrationService.storeHtmlRender")(function* (
    canvasId: CanvasId,
    runId: RunId,
    owner: ThreadId,
    { attachmentId, title, height }: HtmlRenderReference,
    hashes: Set<string> | undefined,
  ) {
    if (parseThreadSegmentFromAttachmentId(attachmentId) !== toSafeThreadAttachmentSegment(owner))
      return;
    // A delegate and its parent can publish identical HTML under different attachment ids.
    let hash;
    if (hashes) {
      const path = resolveAttachmentPathById({
        attachmentsDir: config.attachmentsDir,
        attachmentId,
      });
      if (!path) return;
      hash = yield* digest.digestHex(Digest.sha256, yield* fs.readFile(path));
      if (hashes.has(hash)) return;
    }
    const file = yield* copyFile(
      {
        canvasId,
        fileAttachmentId: ChatAttachmentId.make(attachmentId),
        fileName: htmlRenderFileName(title),
        fileMimeType: "text/html",
      },
      canvasId,
      runId,
    );
    if (hash) hashes?.add(hash);
    return {
      kind: "file" as const,
      title,
      htmlRenderHeight: height,
      fileAttachmentId: file.id,
      fileName: file.name,
      fileMimeType: file.mimeType,
      fileSizeBytes: file.sizeBytes,
    };
  });

  type Observation = {
    canvasId: CanvasId;
    node: CanvasNode;
    edge: CanvasEdge & { toolSummary: CanvasArrowToolSummary };
    runId: RunId;
    threadId: ThreadId;
    afterSequence?: number;
  };
  const readDelegation = Effect.fn("CanvasOrchestrationService.readDelegation")(function* (
    threadId: ThreadId,
    runId: RunId,
  ) {
    const records = yield* threads.getThreadRecords(threadId, ["runs", "messages", "subagents"], {
      delegatedTaskMessagesOnly: true,
      omitSettledSubagents: true,
    });
    return { ...canvasDelegation(runId, records), projectId: records.thread.projectId };
  });

  const observe = Effect.fn("CanvasOrchestrationService.observe")(function* (input: Observation) {
    const { canvasId, node, edge, threadId } = input;
    let runId =
      input.afterSequence === undefined
        ? yield* threads.resolveRestartRunId(threadId, input.runId)
        : input.runId;
    let cohortRunIds: readonly RunId[] = [runId];
    let turn = makeCanvasTurn(runId);
    let pending = false;
    let stopped = false;
    const refreshDelegation = Effect.fnUntraced(function* (restore: boolean) {
      const work = yield* readDelegation(threadId, runId);
      pending = work.pending;
      stopped = work.stopped;
      cohortRunIds = work.runIds;
      if (!restore && (!work.current || work.current.id === runId)) return;
      runId = work.current?.id ?? runId;
      turn = makeCanvasTurn(runId);
      const records = yield* threads.getThreadRecords(
        threadId,
        ["runs", "nodes", "messages", "turnItems", "providerThreads", "providerTurns"],
        { runIds: [runId], nodeRunId: runId, messageRunIds: [runId], turnItemRunId: runId },
      );
      turn.restore(records);
    });
    const finished = () => stopped || (turn.finished && (turn.status !== "completed" || !pending));
    let previousMarkdown: string | undefined;
    let previousSummary: CanvasArrowToolSummary | undefined;

    const saveProgress = Effect.fn("CanvasOrchestrationService.saveProgress")(function* () {
      const markdown = turn.markdown();
      const toolSummary = { ...turn.summary(edge.toolSummary), runId, status: "running" as const };
      if (
        markdown === previousMarkdown &&
        previousSummary &&
        toolSummary.runId === previousSummary.runId &&
        toolSummary.turnId === previousSummary.turnId &&
        toolSummary.totalCalls === previousSummary.totalCalls &&
        sameStrings(toolSummary.filesRead, previousSummary.filesRead) &&
        sameStrings(toolSummary.filesEdited, previousSummary.filesEdited) &&
        sameStrings(toolSummary.commandsRun, previousSummary.commandsRun)
      )
        return true;
      previousMarkdown = markdown;
      previousSummary = toolSummary;
      return yield* locked(
        Effect.gen(function* () {
          const snapshot = yield* load(canvasId, { nodeIds: [node.id], edgeId: edge.id });
          const live = snapshot?.nodes.find(({ id }) => id === node.id);
          const liveEdge = snapshot?.edges.find(({ id }) => id === edge.id);
          if (!live || !liveEdge) return false;
          yield* save({
            canvasId,
            upsertNodes: [
              {
                ...live,
                latestRunId: runId,
                ...(!live.pendingTarget?.publishedCards && {
                  markdown,
                  parsedBlocks: parsePerforatedMarkdown(markdown, live.parsedBlocks),
                }),
                updatedAt: yield* nowIso,
              },
            ],
            upsertEdges: [{ ...liveEdge, toolSummary }],
          });
          return true;
        }),
        { canvasId },
      );
    });

    const consume = Effect.gen(function* () {
      let afterSequence = input.afterSequence;
      if (afterSequence === undefined) {
        // Read the cursor first. Replaying an update already in the projection is idempotent.
        afterSequence = yield* threads.getThreadEventSequence(threadId);
        yield* refreshDelegation(true);
        if (!(yield* saveProgress()) || finished()) return;
        yield* refreshBoard(canvasId);
      }
      yield* threads.streamStoredEventsFrom({ threadId, afterSequence }).pipe(
        Stream.groupedWithin(64, "120 millis"),
        Stream.runForEachWhile((batch) =>
          Effect.gen(function* () {
            let changed = false;
            let delegationChanged = false;
            let requestsChanged = false;
            for (const { event } of batch) {
              if (event.type === "runtime-request.updated") requestsChanged = true;
              if (
                (event.type === "subagent.updated" && event.payload.origin === "app_owned") ||
                (event.type === "message.updated" && event.payload.delegatedCompletion) ||
                (event.type === "run.updated" && (pending || event.payload.delegatedCompletion))
              )
                delegationChanged = true;
              changed = turn.apply(event) || changed;
            }
            if (delegationChanged) {
              yield* refreshDelegation(false);
              changed = true;
            }
            if (requestsChanged || delegationChanged) yield* refreshBoard(canvasId);
            if (!changed) return true;
            const present = yield* saveProgress();
            return present && !finished();
          }),
        ),
      );
    });
    const watched = yield* Effect.result(consume);
    const captured = turn.finished
      ? yield* threads
          .awaitRunCheckpoint(threadId, runId)
          .pipe(
            Effect.mapError(
              (cause) => new CanvasError({ operation: "awaitRunCheckpoint", canvasId, cause }),
            ),
          )
      : undefined;
    if (captured?.run) turn.apply({ type: "run.updated", payload: captured.run });

    // The bounded event stream omits inline image bytes.
    if (turn.needsImageOutput) {
      const { turnItems } = yield* threads
        .getThreadRecords(threadId, ["turnItems"], {
          turnItemRunId: runId,
          turnItemTypes: ["dynamic_tool"],
        })
        .pipe(
          Effect.mapError((cause) => new CanvasError({ operation: "readImages", canvasId, cause })),
        );
      for (const payload of turnItems) turn.apply({ type: "turn-item.updated", payload });
    }
    const earlierRunIds = cohortRunIds.filter((id) => id !== runId);
    const earlierRunSet = new Set(earlierRunIds);
    const earlierItems = earlierRunIds.length
      ? yield* threads
          .getThreadRecords(threadId, ["turnItems"], {
            turnItemRunIds: earlierRunIds,
            turnItemTypes: ["dynamic_tool", "subagent", "file_change", "command_execution"],
          })
          .pipe(
            Effect.map(({ turnItems }) =>
              turnItems.filter((item) => item.runId !== null && earlierRunSet.has(item.runId)),
            ),
            Effect.orElseSucceed(() => []),
          )
      : [];
    const mayModifyFiles = turn.mayModifyFiles(earlierItems);
    const earlier =
      turn.finished && earlierRunIds.length && mayModifyFiles
        ? yield* Effect.forEach(earlierRunIds, (id) =>
            threads.awaitRunCheckpoint(threadId, id).pipe(
              Effect.map((result) => result.checkpoint),
              Effect.orElseSucceed(() => undefined),
            ),
          )
        : [];
    const ready = [...earlier, captured?.checkpoint]
      .flatMap((checkpoint) =>
        mayModifyFiles && checkpoint?.status === "ready" && checkpoint.appRunOrdinal !== null
          ? [{ ...checkpoint, appRunOrdinal: checkpoint.appRunOrdinal }]
          : [],
      )
      .sort((a, b) => a.appRunOrdinal - b.appRunOrdinal);
    const checkpoint = ready.at(-1);
    const first = ready[0];
    const fromTurnCount =
      first && first !== checkpoint ? Math.max(0, first.appRunOrdinal - 1) : undefined;
    const files =
      fromTurnCount !== undefined && checkpoint
        ? yield* diffs
            .getTurnDiff(
              {
                threadId,
                fromTurnCount,
                toTurnCount: checkpoint.appRunOrdinal,
                ignoreWhitespace: false,
              },
              "numstat",
            )
            .pipe(
              Effect.map((result) => [
                ...parseTurnDiffFilesFromNumstat(result.diff),
                ...(result.repositories ?? []).flatMap((repo) =>
                  parseTurnDiffFilesFromNumstat(repo.diff).map((file) => ({
                    ...file,
                    path: (repo.relativePath ? repo.relativePath + "/" : "") + file.path,
                  })),
                ),
              ]),
              Effect.catch((cause) =>
                Effect.logWarning("canvas cohort diff unavailable", { threadId, cause }).pipe(
                  Effect.as([]),
                ),
              ),
            )
        : (checkpoint?.files ?? []);
    const visited = new Set<ThreadId>([threadId]);
    const queue: ThreadId[] = [];
    const enqueue = (childThreadIds: readonly ThreadId[]) => {
      for (const childThreadId of childThreadIds) {
        if (visited.has(childThreadId)) continue;
        visited.add(childThreadId);
        queue.push(childThreadId);
      }
    };
    enqueue(artifactChildThreadIds(earlierItems));
    enqueue(turn.artifactChildThreads());
    const childItems: OrchestrationV2TurnItem[] = [];
    while (queue.length) {
      const batch = queue.splice(0);
      const results = yield* Effect.forEach(batch, (childThreadId) =>
        threads
          .getThreadRecords(childThreadId, ["turnItems"], {
            turnItemTypes: ["dynamic_tool", "subagent"],
          })
          .pipe(
            Effect.map(({ turnItems }) => turnItems),
            Effect.orElseSucceed(() => []),
          ),
      );
      for (const items of results) {
        childItems.push(...items);
        enqueue(artifactChildThreadIds(items));
      }
    }
    const { images: generated, pages } = turn.generatedArtifacts([...earlierItems, ...childItems]);
    const images = (yield* Effect.forEach(generated, (source, index) =>
      storeGeneratedImage(canvasId, runId, source, index).pipe(
        Effect.orElseSucceed(() => undefined),
      ),
    )).filter((image) => image !== undefined);
    const pageHashes = pages.length > 1 ? new Set<string>() : undefined;
    const filesFromRenders = yield* Effect.forEach(pages, ({ threadId: owner, render }) =>
      storeHtmlRender(canvasId, runId, owner, render, pageHashes).pipe(
        Effect.catch((cause) =>
          Effect.logWarning("Could not add HTML render to canvas", { canvasId, runId, cause }).pipe(
            Effect.as(undefined),
          ),
        ),
      ),
    );
    const artifacts = [
      ...images.map(({ attachment }) => ({
        kind: "image" as const,
        imageAttachmentId: attachment.id,
        imageName: attachment.name,
        imageMimeType: attachment.mimeType,
      })),
      ...filesFromRenders.filter((page) => page !== undefined),
    ];
    const reply = removeGeneratedImageEmbeds(
      turn.markdown(),
      images.flatMap(({ source }) => ("path" in source ? [source.path] : [])),
    );
    yield* locked(
      Effect.gen(function* () {
        const snapshot = yield* load(canvasId);
        const live = snapshot?.nodes.find(({ id }) => id === node.id);
        const liveEdge = snapshot?.edges.find(({ id }) => id === edge.id);
        if (
          !snapshot ||
          !live ||
          !liveEdge ||
          (live.latestRunId !== input.runId && live.latestRunId !== runId) ||
          live.runStatus !== "running"
        )
          return;
        const prompt = snapshot.nodes.find(({ id }) => id === edge.sourceNodeId);
        const updatedAt = yield* nowIso;
        const missingImage =
          images.length < generated.length || (prompt?.imageAspectRatio && images.length === 0);
        const status = stopped
          ? "interrupted"
          : turn.status === "running" || (turn.status === "completed" && missingImage)
            ? "failed"
            : turn.status;
        const { pendingTarget, ...settled } = live;
        const markdown = pendingTarget?.publishedCards ? (live.markdown ?? "") : reply;
        const completion =
          status === "completed" || status === "failed" ? { runCompletedAt: updatedAt } : {};
        const outcome = {
          ...settled,
          latestRunId: runId,
          runStatus: status,
          ...completion,
          updatedAt,
          ...(turn.nativeThreadRef === undefined
            ? {}
            : { latestNativeThreadRef: turn.nativeThreadRef }),
          ...(status === "failed"
            ? { runError: missingImage ? "image_generation_failed" : "The canvas turn failed." }
            : {}),
        } satisfies CanvasNode;
        const toolSummary = { ...turn.summary(edge.toolSummary, files), runId, status };
        const finishedEdge = { ...liveEdge, toolSummary };
        const diffOrdinal = checkpoint && files.length ? checkpoint.appRunOrdinal : null;
        if (
          status === "interrupted" &&
          !markdown.trim() &&
          artifacts.length === 0 &&
          diffOrdinal === null &&
          toolSummary.totalCalls === 0
        ) {
          yield* save({
            canvasId,
            deleteNodeIds: [live.id],
            deleteEdgeIds: [edge.id],
          });
          return;
        }
        const artifactsOnly =
          artifacts.length > 0 &&
          !markdown.trim() &&
          diffOrdinal === null &&
          status === "completed";
        const tuck =
          artifactsOnly &&
          artifacts.length === 1 &&
          artifacts[0]?.kind === "image" &&
          prompt?.imageAspectRatio &&
          !snapshot.edges.some(
            (other) =>
              other.id !== edge.id &&
              (other.sourceNodeId === prompt.id || other.targetNodeId === prompt.id),
          );
        const moved = live.position.x !== node.position.x || live.position.y !== node.position.y;
        const visibleBoxes = () =>
          snapshot.nodes
            .filter((entry) => entry.id !== live.id && isCanvasNodeVisible(entry))
            .map(cardBox);
        const buildArtifacts = Effect.fnUntraced(function* (
          parent?: CanvasNode,
          occupied = artifacts.length ? visibleBoxes() : [],
        ) {
          const artifactNodes: CanvasNode[] = [];
          const artifactEdges: CanvasEdge[] = [];
          for (const artifact of artifacts) {
            const reuse = artifactsOnly && artifactNodes.length === 0;
            const id = reuse ? live.id : CanvasNodeId.make(yield* randomUuidV4);
            const height = estimatedNodeHeight(artifact.kind);
            const card: CanvasNode = {
              id,
              canvasId,
              ...artifact,
              position:
                tuck && !moved
                  ? prompt.position
                  : reuse
                    ? live.position
                    : parent
                      ? placeCanvasArtifact(cardBox(parent), occupied, height)
                      : placeCanvasCard(live.position, occupied, height),
              ...(reuse && live.width !== undefined && { width: live.width }),
              ...(reuse && live.height !== undefined && { height: live.height }),
              latestRunId: runId,
              backingThreadId: threadId,
              createdAt: updatedAt,
              updatedAt,
            };
            occupied.push(cardBox(card));
            artifactNodes.push(card);
            artifactEdges.push(
              reuse
                ? finishedEdge
                : parent
                  ? {
                      id: CanvasEdgeId.make(yield* randomUuidV4),
                      canvasId,
                      sourceNodeId: parent.id,
                      targetNodeId: id,
                      edgeKind: "spawn",
                      sourceHandle: "artifact-out",
                      targetHandle: "artifact-in",
                    }
                  : {
                      ...finishedEdge,
                      id: CanvasEdgeId.make(yield* randomUuidV4),
                      targetNodeId: id,
                    },
            );
          }
          return { artifactNodes, artifactEdges };
        });
        if (artifactsOnly) {
          const { artifactNodes, artifactEdges } = yield* buildArtifacts();
          yield* save({
            canvasId,
            upsertNodes: tuck
              ? [...artifactNodes, { ...prompt, tuckedIntoNodeId: live.id, updatedAt }]
              : artifactNodes,
            upsertEdges: artifactEdges,
          });
          return;
        }
        if (checkpoint && diffOrdinal !== null) {
          const existing = snapshot.nodes.find(
            ({ id, kind }) => id === pendingTarget?.diffNodeId && kind === "diff",
          );
          const sidecar = !existing && Boolean(markdown.trim());
          const versions = existing?.diffVersions ?? [];
          const version = Math.max(0, ...versions.map((candidate) => candidate.version)) + 1;
          const entry: CanvasDiffVersionCheckpoint = {
            ...(existing?.activeDiffVersion !== undefined && {
              parentVersion: existing.activeDiffVersion,
            }),
            threadId,
            version,
            turnId: turn.turnId,
            runId,
            triggerPromptNodeId: edge.sourceNodeId,
            checkpointId: checkpoint.id,
            scopeId: checkpoint.scopeId,
            appRunOrdinal: diffOrdinal,
            gitCheckpointRef: checkpoint.ref,
            ...(fromTurnCount !== undefined && { fromTurnCount }),
            filesChanged: files.map(({ path, additions, deletions }) => ({
              path,
              additions,
              deletions,
            })),
            ...(!sidecar && { summaryMarkdown: markdown }),
            createdAt: DateTime.formatIso(checkpoint.capturedAt),
          };
          if (sidecar) {
            const responseNode: CanvasNode = {
              ...outcome,
              markdown,
              parsedBlocks: parsePerforatedMarkdown(markdown, live.parsedBlocks),
            };
            const occupied = visibleBoxes();
            const { artifactNodes, artifactEdges } = yield* buildArtifacts(responseNode, occupied);
            const diffId = CanvasNodeId.make(yield* randomUuidV4);
            const diff: CanvasNode = {
              id: diffId,
              canvasId,
              kind: "diff",
              position: placeCanvasArtifact(
                cardBox(responseNode),
                occupied,
                estimatedNodeHeight("diff"),
              ),
              backingThreadId: threadId,
              latestRunId: runId,
              ...(turn.nativeThreadRef === undefined
                ? {}
                : { latestNativeThreadRef: turn.nativeThreadRef }),
              runStatus: status,
              diffVersions: [entry],
              activeDiffVersion: version,
              createdAt: updatedAt,
              updatedAt,
            };
            const diffEdge: CanvasEdge = {
              id: CanvasEdgeId.make(yield* randomUuidV4),
              canvasId,
              sourceNodeId: responseNode.id,
              targetNodeId: diffId,
              edgeKind: "spawn",
              sourceHandle: "artifact-out",
              targetHandle: "artifact-in",
              producedDiffVersion: version,
            };
            yield* save({
              canvasId,
              upsertNodes: [responseNode, ...artifactNodes, diff],
              upsertEdges: [finishedEdge, ...artifactEdges, diffEdge],
            });
            return;
          }
          const { runCompletedAt: _ignored, ...diffBase } = existing ?? outcome;
          const diff: CanvasNode = {
            ...diffBase,
            kind: "diff",
            backingThreadId: threadId,
            latestRunId: runId,
            ...(turn.nativeThreadRef === undefined
              ? {}
              : { latestNativeThreadRef: turn.nativeThreadRef }),
            runStatus: status,
            diffVersions: [...versions, entry],
            activeDiffVersion: version,
            updatedAt,
          };
          const { artifactNodes, artifactEdges } = yield* buildArtifacts(diff);
          yield* save({
            canvasId,
            upsertNodes: [diff, ...artifactNodes],
            upsertEdges: [
              ...artifactEdges,
              {
                ...finishedEdge,
                targetNodeId: diff.id,
                edgeKind: existing ? "changes" : "spawn",
                producedDiffVersion: version,
              },
            ],
            ...(existing
              ? {
                  deleteNodeIds: [live.id],
                  deleteEdgeIds: [edge.id, ...diffSelectionEdges(snapshot, existing.id)],
                }
              : {}),
          });
          return;
        }
        const target = pendingTarget?.codeTarget;
        const replacement =
          status === "completed" && target ? extractFirstFencedCodeBlock(markdown) : null;
        const source =
          target &&
          snapshot.nodes.find(
            ({ id, kind }) => id === target.responseNodeId && kind === "response",
          );
        const block = source?.parsedBlocks?.find(
          ({ blockId, type }) => blockId === target?.blockId && type === "code",
        );
        if (source && block && replacement) {
          const originalEdge = snapshot.edges.find(
            ({ targetNodeId, edgeKind }) => targetNodeId === source.id && edgeKind === "spawn",
          );
          const versions = block.codeVersions ?? [
            {
              version: 1,
              turnId: originalEdge?.toolSummary?.turnId ?? source.latestRunId ?? runId,
              triggerPromptNodeId: originalEdge?.sourceNodeId ?? edge.sourceNodeId,
              markdown: block.markdown,
              createdAt: source.createdAt,
            },
          ];
          const version = Math.max(0, ...versions.map((candidate) => candidate.version)) + 1;
          const updated = editCode(source, block.blockId, replacement.markdown, {
            codeVersions: [
              ...versions,
              {
                version,
                turnId: turn.turnId,
                triggerPromptNodeId: edge.sourceNodeId,
                markdown: replacement.markdown,
                createdAt: updatedAt,
              },
            ],
            activeCodeVersion: version,
          });
          if (updated) {
            const { artifactNodes, artifactEdges } = yield* buildArtifacts(updated);
            yield* save({
              canvasId,
              upsertNodes: [
                {
                  ...updated,
                  runStatus: "completed",
                  runCompletedAt: updatedAt,
                  nativeRefConsumed: true,
                  updatedAt,
                },
                ...artifactNodes,
              ],
              deleteNodeIds: [live.id],
              deleteEdgeIds: [edge.id],
              upsertEdges: [
                ...artifactEdges,
                {
                  ...finishedEdge,
                  targetNodeId: source.id,
                  edgeKind: "changes",
                  producedCodeBlockId: block.blockId,
                  producedCodeVersion: version,
                },
              ],
            });
            return;
          }
        }
        const { artifactNodes, artifactEdges } = yield* buildArtifacts(outcome);
        yield* save({
          canvasId,
          upsertNodes: [
            ...artifactNodes,
            {
              ...outcome,
              markdown,
              parsedBlocks: parsePerforatedMarkdown(markdown, live.parsedBlocks),
            },
          ],
          upsertEdges: [finishedEdge, ...artifactEdges],
        });
      }),
      { canvasId },
    );
    if (watched._tag === "Failure") {
      return yield* new CanvasError({ operation: "observe", canvasId, cause: watched.failure });
    }
  });

  const watch = Effect.fn("CanvasOrchestrationService.watch")(function* (input: Observation) {
    const { diffNodeId, codeTarget } = input.node.pendingTarget ?? {};
    const ids = [
      input.edge.sourceNodeId,
      input.node.id,
      ...(diffNodeId ? [diffNodeId] : []),
      ...(codeTarget ? [codeTarget.responseNodeId] : []),
    ];
    activeBoards.set(input.threadId, input.canvasId);
    for (const id of ids) activeArtifacts.add(id);
    yield* observe(input).pipe(
      Effect.interruptible,
      Effect.ensuring(
        Effect.sync(() => {
          activeBoards.delete(input.threadId);
          for (const id of ids) activeArtifacts.delete(id);
        }),
      ),
      Effect.ignoreCause({ log: true }),
      Effect.forkIn(scope),
    );
  });

  const get = Effect.fn("CanvasOrchestrationService.get")(function* (input: CanvasGetInput) {
    const snapshot = yield* read(input);
    for (const node of snapshot.nodes) {
      if (node.runStatus !== "running" || activeArtifacts.has(node.id)) continue;
      const edge = snapshot.edges.find(
        (entry) =>
          entry.targetNodeId === node.id &&
          entry.toolSummary?.runId === node.latestRunId &&
          entry.toolSummary?.threadId === node.backingThreadId,
      );
      const summary = edge?.toolSummary;
      if (!edge || !summary?.runId) continue;
      yield* watch({
        canvasId: input.canvasId,
        node,
        edge: { ...edge, toolSummary: summary },
        runId: summary.runId,
        threadId: summary.threadId,
      });
    }
    return snapshot;
  });

  const recentSessions = (projectId: ProjectId) =>
    Stream.unwrap(
      projects
        .getById(projectId)
        .pipe(
          Effect.map((project) =>
            Option.isSome(project)
              ? scanner.recentThreads(project.value.workspaceRoot)
              : Stream.empty,
          ),
        ),
    ).pipe(Stream.filter((entry) => entry._tag === "Importable"));

  const listSessions = Effect.fn("CanvasOrchestrationService.listSessions")(function* ({
    projectId,
  }: CanvasListSessionsInput) {
    const limit = 50;
    const index = yield* repo
      .sessionIndex(projectId, limit)
      .pipe(Effect.mapError((cause) => new CanvasError({ operation: "listSessions", cause })));
    const represented = new Set(
      index.native.flatMap(({ instanceId, sessionId, nativeId }) =>
        [sessionId, nativeId].flatMap((id) => (id ? [instanceId + "\0" + id] : [])),
      ),
    );
    const localThreadIds = new Set(index.threads.map(({ threadId }) => threadId));
    const sessions: Array<CanvasListSessionsResult["sessions"][number]> = index.threads.map(
      ({ threadId, ...summary }) => ({
        source: { kind: "thread", threadId: ThreadId.make(threadId) },
        ...summary,
      }),
    );
    const project = yield* projects
      .getById(projectId)
      .pipe(Effect.orElseSucceed(() => Option.none()));
    if (Option.isSome(project)) {
      const localT3 = listLocalT3Sessions({
        currentDbPath: config.dbPath,
        workspaceRoot: project.value.workspaceRoot,
        limit,
      });
      for (const { instanceId, sessionId, nativeId } of localT3.native) {
        if (sessionId) represented.add(instanceId + "\0" + sessionId);
        if (nativeId) represented.add(instanceId + "\0" + nativeId);
      }
      for (const { threadId, ...summary } of localT3.threads) {
        if (localThreadIds.has(threadId)) continue;
        sessions.push({
          source: { kind: "localT3Thread", threadId: ThreadId.make(threadId) },
          ...summary,
        });
      }
    }
    yield* recentSessions(projectId).pipe(
      Stream.runForEach(({ thread, source }) =>
        Effect.sync(() => {
          const {
            providerInstanceId,
            providerSessionId,
            source: provider,
            title,
            model,
            updatedAt,
          } = thread;
          const prefix = providerInstanceId + "\0";
          if (
            represented.has(prefix + providerSessionId) ||
            represented.has(prefix + source.filePath)
          )
            return;
          const messageCount = thread.messages.filter(({ text }) => text.trim()).length;
          if (messageCount)
            sessions.push({
              source: { kind: "agentSession", provider, providerInstanceId, providerSessionId },
              title,
              model,
              updatedAt,
              messageCount,
              providerLabel: { claudeAgent: "Claude Code", codex: "Codex", pi: "Pi" }[provider],
            });
        }),
      ),
      Effect.ignore,
    );
    sessions.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    return { sessions: sessions.slice(0, limit) };
  });

  const resolveSession = Effect.fn("CanvasOrchestrationService.resolveSession")(function* (
    projectId: ProjectId,
    { canvasId, source }: CanvasImportSessionInput,
  ) {
    const invalid = new CanvasValidationError({ canvasId, reason: "invalid_session" });
    const failure = (cause: unknown) =>
      new CanvasError({ operation: "importSession", canvasId, cause });
    if (source.kind === "localT3Thread") {
      const project = yield* projects.getById(projectId).pipe(Effect.mapError(failure));
      if (Option.isNone(project)) return yield* invalid;
      const session = readLocalT3Session({
        currentDbPath: config.dbPath,
        workspaceRoot: project.value.workspaceRoot,
        threadId: source.threadId,
      });
      if (!session) return yield* invalid;
      return { ...session, resume: undefined };
    }
    if (source.kind === "agentSession") {
      const match = yield* recentSessions(projectId).pipe(
        Stream.filter(
          ({ thread }) =>
            thread.source === source.provider &&
            thread.providerInstanceId === source.providerInstanceId &&
            thread.providerSessionId === source.providerSessionId,
        ),
        Stream.runHead,
        Effect.mapError(failure),
      );
      if (Option.isNone(match)) return yield* invalid;
      return {
        title: match.value.thread.title,
        messages: match.value.thread.messages,
        resume: undefined,
      };
    }
    const { thread, messages, runs, providerThreads } = yield* threads
      .getThreadRecords(source.threadId, ["messages", "runs", "providerThreads"])
      .pipe(
        Effect.mapError((error) => {
          const cause = "cause" in error ? error.cause : error;
          return cause &&
            typeof cause === "object" &&
            "_tag" in cause &&
            cause._tag === "ProjectionStoreThreadNotFoundError"
            ? invalid
            : failure(error);
        }),
      );
    if (thread.projectId !== projectId || thread.deletedAt !== null) return yield* invalid;
    const latest = runs.findLast(({ status }) => status !== "rolled_back");
    const provider =
      providerThreads.find(({ id }) => id === thread.activeProviderThreadId) ??
      providerThreads.find(({ id }) => id === latest?.providerThreadId);
    const nativeId = provider?.nativeThreadRef?.nativeId;
    return {
      title: thread.title,
      messages: messages.flatMap(({ role, text, createdAt }) =>
        role === "assistant" || role === "user"
          ? [{ role, text, createdAt: DateTime.formatIso(createdAt) }]
          : [],
      ),
      resume: {
        backingThreadId: thread.id,
        nativeRefConsumed: false,
        ...(latest && { latestRunId: latest.id }),
        ...(nativeId && { latestNativeThreadRef: nativeId }),
      },
    };
  });

  const importSession = Effect.fn("CanvasOrchestrationService.importSession")(function* (
    input: CanvasImportSessionInput,
  ) {
    const { canvasId } = input;
    const head = yield* load(canvasId, { nodeIds: [] });
    if (!head) return yield* new CanvasNotFoundError({ canvasId });
    const { messages, resume, title } = yield* resolveSession(head.board.projectId, input);
    const cards = sessionCards(messages);
    const firstPrompt = cards.find((card) => card.role === "user");
    const threadTitle = meaningfulTitle(title);
    if (!cards.length)
      return yield* new CanvasValidationError({ canvasId, reason: "invalid_session" });
    return yield* locked(
      Effect.gen(function* () {
        const snapshot = yield* read(input);
        const visible = snapshot.nodes.filter(isCanvasNodeVisible).map(cardBox);
        const x = visible.reduce((right, box) => Math.max(right, box.x + box.width + 112), 0);
        let y = visible.length ? Math.min(...visible.map((box) => box.y)) : 0;
        const updatedAt = yield* nowIso;
        const upsertNodes: CanvasNode[] = [];
        const upsertEdges: CanvasEdge[] = [];
        const lastResponse = cards.findLast((card) => card.role === "assistant");
        for (const card of cards) {
          const id = CanvasNodeId.make(yield* randomUuidV4);
          const base = { id, canvasId, position: { x, y }, createdAt: card.createdAt, updatedAt };
          const node = (
            card.role === "user"
              ? {
                  ...base,
                  kind: "prompt",
                  promptText: card.text,
                  ...(card === firstPrompt && threadTitle && { title: threadTitle }),
                }
              : {
                  ...base,
                  kind: "response",
                  markdown: card.text,
                  parsedBlocks: parsePerforatedMarkdown(card.text),
                  runStatus: "completed",
                  ...(card === lastResponse && resume),
                }
          ) satisfies CanvasNode;
          const previous = upsertNodes.at(-1);
          if (previous)
            upsertEdges.push({
              id: CanvasEdgeId.make(yield* randomUuidV4),
              canvasId,
              sourceNodeId: previous.id,
              targetNodeId: id,
              ...(node.kind === "response"
                ? { edgeKind: "spawn" }
                : { edgeKind: "context", selector: { kind: "whole_card" } }),
            });
          upsertNodes.push(node);
          y += estimateImportedNodeHeight(node.kind, card.text) + 96;
        }
        const delta = yield* save({ canvasId, upsertNodes, upsertEdges });
        return {
          delta,
          focusNodeId: upsertNodes[upsertNodes.length - 1]!.id,
          importedNodeCount: upsertNodes.length,
        };
      }),
      input,
    );
  });

  const list = Effect.fn("CanvasOrchestrationService.list")(function* ({
    projectId,
  }: CanvasListInput) {
    const boards = yield* repo
      .list(projectId)
      .pipe(Effect.mapError((cause) => new CanvasError({ operation: "list", cause })));
    return { boards };
  });

  for (const board of yield* repo.list().pipe(Effect.orElseSucceed(() => []))) {
    fingerprints.set(board.id, fingerprint(board));
    if (board.runningCount > 0) {
      const input = { canvasId: board.id };
      yield* locked(get(input), input).pipe(Effect.ignore, Effect.forkIn(scope));
    }
  }

  return CanvasOrchestrationService.of({
    resolveCanvasForThread: Effect.fn("CanvasOrchestrationService.resolveCanvasForThread")(
      function* (threadId) {
        const failure = (cause: unknown) =>
          new CanvasError({ operation: "resolveCanvasForThread", cause });
        let canvasId = yield* repo.findCanvasIdByThreadId(threadId).pipe(Effect.mapError(failure));
        if (!canvasId) {
          const shell = yield* threads.getThreadShell(threadId).pipe(Effect.mapError(failure));
          if (shell?.lineage.relationshipToParent !== "subagent") return;
          threadId = shell.lineage.rootThreadId;
          canvasId = yield* repo.findCanvasIdByThreadId(threadId).pipe(Effect.mapError(failure));
        }
        if (!canvasId) return;
        const { nodes, edges } = yield* read({ canvasId });
        const current = nodes
          .filter((n) => n.kind === "response" && n.backingThreadId === threadId)
          .sort(
            (a, b) =>
              Number(b.runStatus === "running") - Number(a.runStatus === "running") ||
              b.updatedAt.localeCompare(a.updatedAt),
          )[0];
        const prompt =
          current &&
          edges.find(
            (e) =>
              e.edgeKind === "spawn" &&
              e.targetNodeId === current.id &&
              nodes.some((n) => n.id === e.sourceNodeId && n.kind === "prompt"),
          );
        return {
          canvasId,
          ...(current && { currentNodeId: current.id }),
          ...(prompt && { currentPromptNodeId: prompt.sourceNodeId }),
        };
      },
    ),
    createCards: Effect.fn("CanvasOrchestrationService.createCards")(function* (
      input: CreateCardsInput,
    ) {
      const { canvasId, cards, fromNodeId } = input;
      const invalid = new CanvasValidationError({ canvasId, reason: "invalid_graph" });
      if (!cards.length || cards.length > 12) return yield* invalid;
      const snapshot = yield* read(input);
      const refs = new Map<string, CanvasNode>(snapshot.nodes.map((n) => [n.id, n]));
      const running = input.runningResponseId && refs.get(input.runningResponseId);
      const originalEdge =
        running &&
        running.runStatus === "running" &&
        !running.pendingTarget?.publishedCards &&
        snapshot.edges.find(
          (edge) =>
            edge.sourceNodeId === fromNodeId &&
            edge.targetNodeId === running.id &&
            edge.edgeKind === "spawn",
        );
      const time = yield* nowIso;
      let nodes: CanvasNode[] = [];
      for (const { id: ref, kind, title, markdown } of cards) {
        if (ref !== undefined && (!ref.trim() || refs.has(ref))) return yield* invalid;
        const trimmedTitle = title?.trim();
        const first = nodes.length === 0 && originalEdge && running;
        const node: CanvasNode = {
          ...(first
            ? {
                ...first,
                pendingTarget: { publishedCards: true },
                // A follow-up should see this card, not the whole batch in the native conversation.
                nativeRefConsumed: true,
              }
            : {
                id: CanvasNodeId.make(yield* randomUuidV4),
                canvasId,
                kind,
                ...(kind === "response" && { runStatus: "completed" as const }),
                createdAt: time,
              }),
          position:
            first && input.autoLayout === false
              ? first.position
              : { x: nodes.length * (CARD_WIDTH + 96), y: 0 },
          ...(trimmedTitle && { title: trimmedTitle }),
          markdown,
          parsedBlocks: parsePerforatedMarkdown(markdown),
          updatedAt: time,
        };
        nodes.push(node);
        if (ref) refs.set(ref, node);
      }
      const edges: CanvasEdge[] = [];
      const seenEdges = new Set<string>();
      const pushEdge = Effect.fnUntraced(function* (
        source: CanvasNode,
        target: CanvasNode,
        kind: LinkKind = "context",
      ) {
        const key = `${source.id}\0${target.id}\0${kind}`;
        if (seenEdges.has(key)) return;
        seenEdges.add(key);
        edges.push(yield* makeEdge(source, target, kind));
      });
      if (fromNodeId) {
        const source = snapshot.nodes.find((n) => n.id === fromNodeId);
        if (!source || source.settledAt) return yield* invalid;
        for (const target of nodes) {
          if (originalEdge && target.id === originalEdge.targetNodeId) edges.push(originalEdge);
          else yield* pushEdge(source, target, input.edgeKind);
        }
      }
      for (const link of input.edges ?? []) {
        const source = refs.get(link.source);
        const target = refs.get(link.target);
        if (!source || !target || source.settledAt || target.settledAt || source === target)
          return yield* invalid;
        yield* pushEdge(source, target, link.edgeKind);
      }
      if (input.autoLayout !== false) {
        const endpoints = new Set(edges.flatMap((e) => [e.sourceNodeId, e.targetNodeId]));
        const existing = originalEdge
          ? snapshot.nodes.filter((n) => n.id !== originalEdge.targetNodeId)
          : snapshot.nodes;
        const anchors = existing.filter((n) => endpoints.has(n.id) && isCanvasNodeVisible(n));
        const group = [...anchors, ...nodes];
        const layout = tidyCanvas(
          group,
          group.map((n) => ({ id: n.id, ...cardBox(n) })),
          edges,
        )?.changes.layout;
        const position = (node: CanvasNode) =>
          layout?.find((p) => p.id === node.id)?.position ?? node.position;
        const anchor = anchors[0];
        const dx = anchor ? anchor.position.x - position(anchor).x : 0;
        const dy = anchor ? anchor.position.y - position(anchor).y : 0;
        nodes = nodes.map((n) => ({
          ...n,
          position: { x: position(n).x + dx, y: position(n).y + dy },
        }));
        const occupied = existing.filter(isCanvasNodeVisible).map(cardBox);
        const boxes = nodes.map(cardBox);
        const overlaps = boxes.some((a) =>
          occupied.some(
            (b) =>
              a.x < b.x + b.width + 48 &&
              b.x < a.x + a.width + 48 &&
              a.y < b.y + b.height + 48 &&
              b.y < a.y + a.height + 48,
          ),
        );
        if (overlaps) {
          const minY = Math.min(...boxes.map((b) => b.y));
          const maxY = Math.max(...boxes.map((b) => b.y + b.height));
          const band = occupied.filter((b) => b.y < maxY + 48 && b.y + b.height + 48 > minY);
          const shiftX =
            Math.max(...(band.length ? band : occupied).map((b) => b.x + b.width)) +
            96 -
            Math.min(...boxes.map((b) => b.x));
          nodes = nodes.map((n) => ({
            ...n,
            position: { x: n.position.x + shiftX, y: n.position.y },
          }));
        }
      }
      const byId = new Map([...snapshot.nodes, ...nodes].map((n) => [n.id, n]));
      const upsertEdges = edges.map((edge) => ({
        ...edge,
        ...edgeHandles(byId.get(edge.sourceNodeId)!, byId.get(edge.targetNodeId)!),
      }));
      return yield* save({ canvasId, upsertNodes: nodes, upsertEdges });
    }, locked),
    connectNodes: Effect.fn("CanvasOrchestrationService.connectNodes")(function* (
      input: ConnectNodesInput,
    ) {
      const { canvasId, sourceNodeId, targetNodeId, edgeKind = "context" } = input;
      const snapshot = yield* read(input);
      const source = snapshot.nodes.find((n) => n.id === sourceNodeId);
      const target = snapshot.nodes.find((n) => n.id === targetNodeId);
      if (!source || !target || source.settledAt || target.settledAt || source === target)
        return yield* new CanvasValidationError({ canvasId, reason: "invalid_graph" });
      const existing = snapshot.edges.find(
        (e) =>
          e.sourceNodeId === sourceNodeId &&
          e.targetNodeId === targetNodeId &&
          e.edgeKind === edgeKind,
      );
      if (existing) return { created: false as const, edge: existing, revision: snapshot.revision };
      const edge = {
        ...(yield* makeEdge(source, target, edgeKind)),
        ...edgeHandles(source, target),
      };
      const delta = yield* save({ canvasId, upsertEdges: [edge] });
      return { created: true as const, edge, delta };
    }, locked),
    focusNodes: Effect.fn("CanvasOrchestrationService.focusNodes")(function* ({
      canvasId,
      nodeIds,
    }) {
      const { nodes } = yield* read({ canvasId });
      if (
        !nodeIds.length ||
        nodeIds.length > 20 ||
        !nodeIds.every((id) => nodes.some((n) => n.id === id && isCanvasNodeVisible(n)))
      )
        return yield* new CanvasValidationError({ canvasId, reason: "invalid_graph" });
      yield* PubSub.publish(events, {
        type: "focus",
        canvasId,
        nodeIds,
        focusId: yield* randomUuidV4,
      });
    }),
    listSessions,
    importSession,
    list,
    subscribeList: (input) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const subscription = yield* PubSub.subscribe(listEvents);
          const { boards } = yield* list(input);
          return Stream.concat(
            Stream.succeed<CanvasBoardListEvent>({ type: "snapshot", boards }),
            Stream.fromSubscription(subscription).pipe(
              Stream.filter(
                (event) =>
                  event.type !== "upsert" ||
                  input.projectId === undefined ||
                  event.board.projectId === input.projectId,
              ),
            ),
          );
        }),
      ),
    get: Effect.fn("CanvasOrchestrationService.open")(get, locked),
    subscribe: ({ canvasId }) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const subscription = yield* PubSub.subscribe(events);
          const snapshot = yield* locked(get({ canvasId }), { canvasId });
          const updates = Stream.fromSubscription(subscription).pipe(
            Stream.filter((event) => {
              if (event.type === "deleted" || event.type === "focus")
                return event.canvasId === canvasId;
              const change = event.type === "delta" ? event.delta : event.snapshot;
              return change.board.id === canvasId && change.revision > snapshot.revision;
            }),
            Stream.takeUntil((event) => event.type === "deleted"),
          );
          return Stream.concat(
            Stream.succeed<CanvasStreamEvent>({ type: "snapshot", snapshot }),
            updates,
          );
        }),
      ),
    create: Effect.fn("CanvasOrchestrationService.create")(function* (input) {
      const title = input.title?.trim() ?? "Untitled canvas";
      const canvasId = CanvasId.make(yield* randomUuidV4);
      if (!title) return yield* new CanvasValidationError({ canvasId, reason: "blank_title" });
      const time = yield* nowIso;
      yield* repo
        .create({
          id: canvasId,
          title,
          projectId: input.projectId,
          nodeCount: 0,
          runningCount: 0,
          pendingAttentionCount: 0,
          createdAt: time,
          updatedAt: time,
        })
        .pipe(
          Effect.mapError((cause) => new CanvasError({ operation: "create", canvasId, cause })),
        );
      const snapshot = yield* read({ canvasId });
      yield* publishBoard(snapshot.board);
      return snapshot;
    }),
    rename: Effect.fn("CanvasOrchestrationService.rename")(function* ({ canvasId, title }) {
      yield* get({ canvasId });
      const name = title.trim();
      if (!name) return yield* new CanvasValidationError({ canvasId, reason: "blank_title" });
      yield* repo
        .rename(canvasId, name, yield* nowIso)
        .pipe(
          Effect.mapError((cause) => new CanvasError({ operation: "rename", canvasId, cause })),
        );
      return (yield* publish(canvasId)).board;
    }, locked),
    remove: Effect.fn("CanvasOrchestrationService.remove")(function* ({ canvasId }) {
      const snapshot = yield* load(canvasId).pipe(Effect.orElseSucceed(() => undefined));
      const deleted = yield* repo
        .remove(canvasId)
        .pipe(
          Effect.mapError((cause) => new CanvasError({ operation: "delete", canvasId, cause })),
        );
      if (deleted) {
        if (snapshot) yield* removeCanvasAttachments(canvasId, ownedAttachmentIds(snapshot.nodes));
        fingerprints.delete(canvasId);
        yield* PubSub.publish(listEvents, { type: "deleted", canvasId });
        yield* PubSub.publish(events, { type: "deleted", canvasId });
      }
      return { deleted };
    }, locked),
    saveGraph: Effect.fn("CanvasOrchestrationService.saveGraph")(function* (input) {
      const { canvasId } = input;
      if (
        !input.createNodes?.length &&
        !input.edit &&
        !input.settle &&
        !input.deleteNodeIds?.length &&
        !input.upsertEdges?.length &&
        !input.deleteEdgeIds?.length
      ) {
        if (!input.layout?.length) return yield* save(input);
        const partial = yield* load(canvasId, { nodeIds: input.layout.map((patch) => patch.id) });
        if (!partial) return yield* new CanvasNotFoundError({ canvasId });
        const changes = resolveCanvasChanges(partial, input, yield* nowIso);
        if (!changes)
          return yield* new CanvasValidationError({ canvasId, reason: "invalid_graph" });
        return yield* save(changes, true);
      }
      const snapshot = yield* get({ canvasId });
      if (input.settle) {
        const members = settlementMembers(snapshot, input.settle);
        if (!members)
          return yield* new CanvasValidationError({ canvasId, reason: "invalid_graph" });
        const ids = new Set(members.map((node) => node.id));
        if (
          input.settle.settled &&
          (members.some((node) => node.runStatus === "running" || activeArtifacts.has(node.id)) ||
            snapshot.edges.some(
              (edge) =>
                edge.toolSummary?.status === "running" &&
                (ids.has(edge.sourceNodeId) || ids.has(edge.targetNodeId)),
            ))
        ) {
          return yield* new CanvasValidationError({ canvasId, reason: "run_in_progress" });
        }
        const updatedAt = yield* nowIso;
        const upsertNodes = input.settle.settled
          ? members.map((node) => ({ ...node, updatedAt, settledAt: updatedAt }))
          : restoreThread(snapshot, members, updatedAt);
        return yield* save({ canvasId, upsertNodes });
      }
      if (
        input.deleteNodeIds?.some((id) => activeArtifacts.has(id)) ||
        snapshot.edges.some(
          (edge) =>
            edge.toolSummary?.status === "running" && input.deleteEdgeIds?.includes(edge.id),
        )
      )
        return yield* new CanvasValidationError({ canvasId, reason: "run_in_progress" });
      const changes = resolveCanvasChanges(snapshot, input, yield* nowIso);
      if (!changes) return yield* new CanvasValidationError({ canvasId, reason: "invalid_graph" });
      const upsertNodes = yield* Effect.forEach(changes.upsertNodes, (node) =>
        Effect.gen(function* () {
          if (node.kind === "prompt" && node.annotations?.length) {
            const annotations = yield* Effect.forEach(node.annotations, (entry) =>
              Effect.gen(function* () {
                const image = entry.screenshot;
                if (
                  !image ||
                  parseThreadSegmentFromAttachmentId(image.id) !== PENDING_ATTACHMENT_THREAD_SEGMENT
                )
                  return entry;
                const screenshot = yield* copyImage(
                  screenshotSource(canvasId, image),
                  canvasId,
                  node.id,
                );
                return { ...entry, screenshot };
              }),
            );
            return { ...node, annotations };
          }
          if (
            input.edit?.id === node.id &&
            node.imageAttachmentId &&
            snapshot.nodes.find(({ id }) => id === node.id)?.sourceImageAttachmentId ===
              node.imageAttachmentId
          ) {
            const path = resolveAttachmentPathById({
              attachmentsDir: config.attachmentsDir,
              attachmentId: node.imageAttachmentId,
            });
            const imageMimeType = path && Option.getOrUndefined(Mime.getType(path));
            if (imageMimeType)
              return {
                ...node,
                imageMimeType,
                imageName:
                  (node.imageName ?? "Image").replace(/\.[^.]+$/, "") +
                  inferImageExtension({ mimeType: imageMimeType }),
              };
          }
          if (
            node.kind === "file" &&
            node.fileAttachmentId &&
            parseThreadSegmentFromAttachmentId(node.fileAttachmentId) ===
              PENDING_ATTACHMENT_THREAD_SEGMENT
          ) {
            const file = yield* copyFile(node, canvasId, node.id);
            return {
              ...node,
              fileAttachmentId: file.id,
              fileName: file.name,
              fileMimeType: file.mimeType,
              fileSizeBytes: file.sizeBytes,
            };
          }
          if (
            node.kind !== "image" ||
            !node.imageAttachmentId ||
            parseThreadSegmentFromAttachmentId(node.imageAttachmentId) !==
              PENDING_ATTACHMENT_THREAD_SEGMENT
          )
            return node;
          const image = yield* copyImage(node, canvasId, node.id);
          return {
            ...node,
            imageAttachmentId: image.id,
            imageName: image.name,
            imageMimeType: image.mimeType,
          };
        }),
      );
      const delta = yield* save({ ...changes, upsertNodes });
      if (changes.deleteNodeIds?.length) {
        const deletedSet = new Set(changes.deleteNodeIds);
        const upsertedById = new Map(upsertNodes.map((node) => [node.id, node]));
        const retainedNodes = [
          ...snapshot.nodes
            .filter((node) => !deletedSet.has(node.id))
            .map((node) => upsertedById.get(node.id) ?? node),
          ...upsertNodes.filter(
            (node) => !snapshot.nodes.some((existing) => existing.id === node.id),
          ),
        ];
        const retained = ownedAttachmentIds(retainedNodes);
        const orphaned = [
          ...ownedAttachmentIds(snapshot.nodes.filter((n) => deletedSet.has(n.id))),
        ].filter((id) => !retained.has(id));
        if (orphaned.length) yield* removeCanvasAttachments(canvasId, orphaned);
      }
      return delta;
    }, locked),
    runPrompt: Effect.fn("CanvasOrchestrationService.runPrompt")(
      function* (input) {
        const { canvasId, promptNodeId } = input;
        const snapshot = yield* get({ canvasId });
        const promptNode = snapshot.nodes.find(
          ({ id, kind }) => id === promptNodeId && kind === "prompt",
        );
        const annotations = promptNode?.annotations ?? [];
        const rawText = input.promptText ?? promptNode?.promptText ?? "";
        if (
          !promptNode ||
          promptNode.settledAt ||
          (!rawText.trim() && !annotations.length) ||
          isProviderSignOutPrompt({ text: rawText, attachments: [] })
        ) {
          return yield* new CanvasValidationError({ canvasId, reason: "invalid_prompt" });
        }
        const providerPromptText = rawText.trim() ? rawText : "Address the attached comments.";
        const titleText = rawText.trim()
          ? rawText
          : annotationTexts(annotations)[0] || providerPromptText;
        const records = annotations.map(({ record }) => record);
        const expandedPrompt = records.length
          ? providerPromptText +
            "\n\n" +
            projectComposerContextForProvider({
              text: records.map((record) => formatComposerContextReference(record)).join(" "),
              records,
            })
          : providerPromptText;
        const context = incomingContext(snapshot, promptNode);
        const aspectRatio = promptNode.imageAspectRatio;
        const codeTarget = aspectRatio ? undefined : targetCodeBlock(input, context);
        if (
          codeTarget &&
          !snapshot.nodes.some(
            (node) =>
              node.id === codeTarget.responseNodeId &&
              node.kind === "response" &&
              node.parsedBlocks?.some(
                (block) => block.blockId === codeTarget.blockId && block.type === "code",
              ),
          )
        )
          return yield* new CanvasValidationError({ canvasId, reason: "invalid_selector" });

        const diffSource = aspectRatio
          ? undefined
          : context.find(({ source }) => source.kind === "diff")?.source;
        const targetArtifactIds = [
          ...new Set([
            promptNodeId,
            ...(diffSource ? [diffSource.id] : []),
            ...(codeTarget ? [codeTarget.responseNodeId] : []),
          ]),
        ];
        if (targetArtifactIds.some((id) => activeArtifacts.has(id))) {
          return yield* new CanvasValidationError({ canvasId, reason: "run_in_progress" });
        }

        const source = aspectRatio ? undefined : hotResumeSource(context);
        const selector = context[0]?.edge.selector ?? { kind: "whole_card" };
        const candidate = source?.backingThreadId;
        const thread = candidate
          ? yield* threads
              .getThreadRecords(candidate, ["runs"])
              .pipe(
                Effect.mapError(
                  (cause) => new CanvasError({ operation: "readBackingThread", canvasId, cause }),
                ),
              )
          : undefined;
        const hotThread = canResumeCanvasThread(source, thread, snapshot.board.projectId)
          ? candidate
          : undefined;
        const dispatchMode = hotThread
          ? ("RESUME_HOT_SESSION" as const)
          : ("FRESH_SCOPED_SESSION" as const);
        const images = [
          ...annotations.flatMap(({ screenshot }) =>
            screenshot ? [screenshotSource(canvasId, screenshot)] : [],
          ),
          ...new Map(
            context.flatMap(({ source }) =>
              source.kind === "image" ? [[source.imageAttachmentId, source] as const] : [],
            ),
          ).values(),
        ];
        const files = [
          ...new Map(
            context.flatMap(({ source }) =>
              source.kind === "file" && source.fileAttachmentId
                ? [[source.fileAttachmentId, source] as const]
                : [],
            ),
          ).values(),
        ];
        const userPrompt = aspectRatio
          ? [
              "Use your image generation tool to create an image" +
                (images.length ? " using the attached reference images" : "") +
                (aspectRatio === "auto" ? "." : " with aspect ratio " + aspectRatio + "."),
              "Return only the generated image. If generation is unavailable, explain why.",
              expandedPrompt,
            ].join("\n\n")
          : expandedPrompt;
        const formatPrompt = (text: string) =>
          aspectRatio ||
          codeTarget ||
          diffSource ||
          isSlashCommand({ text: userPrompt, attachments: [] })
            ? text
            : canvasResponsePrompt(text);
        const projectId = snapshot.board.projectId;
        const commandId = CommandId.make(yield* randomUuidV4);
        const messageId = MessageId.make(yield* randomUuidV4);
        const dispatchError = (cause: unknown) =>
          new CanvasError({ operation: "runPrompt", canvasId, cause });
        const threadId = hotThread ?? ThreadId.make(yield* randomUuidV4);
        const attachments = yield* Effect.all([
          Effect.forEach(images, (image) => copyImage(image, threadId, messageId)),
          Effect.forEach(files, (file) => copyFile(file, threadId, messageId)),
        ]).pipe(Effect.map(([copiedImages, copiedFiles]) => [...copiedImages, ...copiedFiles]));
        let runId: RunId;
        let afterSequence: number;
        if (hotThread) {
          afterSequence = yield* threads
            .getThreadEventSequence(threadId)
            .pipe(Effect.mapError(dispatchError));
          if (input.runtimeMode && input.runtimeMode !== thread?.thread.runtimeMode) {
            yield* threads
              .dispatch({
                type: "thread.runtime-mode.set",
                commandId: CommandId.make(commandId + ":runtime"),
                threadId,
                runtimeMode: input.runtimeMode,
              })
              .pipe(Effect.mapError(dispatchError));
          }
          if (input.interactionMode && input.interactionMode !== thread?.thread.interactionMode) {
            yield* threads
              .dispatch({
                type: "thread.interaction-mode.set",
                commandId: CommandId.make(commandId + ":interaction"),
                threadId,
                interactionMode: input.interactionMode,
              })
              .pipe(Effect.mapError(dispatchError));
          }
          const focus =
            selector.kind === "diff_files"
              ? "Focus on files: " + selector.filePaths.join(", ")
              : selector.kind === "diff_lines"
                ? "Focus on " +
                  selector.filePath +
                  ":" +
                  selector.startLine +
                  "-" +
                  selector.endLine +
                  ":\n" +
                  selector.patchExcerpt
                : "";
          const sent = yield* threads
            .sendToThread({
              projectId,
              commandId,
              threadId,
              messageId,
              text: formatPrompt(focus ? focus + "\n\n" + userPrompt : userPrompt),
              attachments,
              modelSelection: input.modelSelection,
              mode: "queue",
              createdBy: "user",
              creationSource: "web",
            })
            .pipe(Effect.mapError(dispatchError));
          runId = sent.run.id;
        } else {
          const scoped = aspectRatio === undefined ? withImageParents(snapshot, context) : context;
          const slices = (yield* Effect.forEach(scoped, ({ source, edge }) =>
            Effect.gen(function* () {
              let patch: string | undefined;
              if (
                source.kind === "diff" &&
                (edge.selector === undefined ||
                  edge.selector.kind === "whole_card" ||
                  edge.selector.kind === "diff_files")
              ) {
                const version = source.diffVersions?.find(
                  ({ version }) => version === source.activeDiffVersion,
                );
                const owner = version && diffThreadId(snapshot.edges, source, version);
                if (!version || !owner)
                  return yield* new CanvasValidationError({ canvasId, reason: "invalid_selector" });
                const diff = yield* diffs
                  .getTurnDiff({ threadId: owner, ...canvasDiffRange(version) })
                  .pipe(
                    Effect.mapError(
                      (cause) => new CanvasError({ operation: "readDiff", canvasId, cause }),
                    ),
                  );
                patch = focusedDiff(
                  diff,
                  edge.selector?.kind === "diff_files" ? edge.selector.filePaths : undefined,
                );
              }
              const selected = contextSlices(snapshot, source, edge, patch);
              if (!selected.length)
                return yield* new CanvasValidationError({ canvasId, reason: "invalid_selector" });
              return selected;
            }),
          )).flat();
          const launched = yield* launcher
            .launch({
              projectId,
              commandId,
              threadId,
              title: titleText.replace(/\s+/g, " ").trim().slice(0, 100),
              modelSelection: input.modelSelection,
              runtimeMode: input.runtimeMode ?? DEFAULT_RUNTIME_MODE,
              interactionMode: input.interactionMode ?? DEFAULT_PROVIDER_INTERACTION_MODE,
              workspaceStrategy: { type: "root" },
              initialMessage: {
                messageId,
                text: formatPrompt(buildScopedContextPacket({ slices, userPrompt })),
                attachments,
              },
              createdBy: "user",
              creationSource: "web",
            })
            .pipe(Effect.mapError(dispatchError));
          const run = launched.projection.runs.find(
            ({ userMessageId }) => userMessageId === messageId,
          );
          if (!run) return yield* dispatchError("The launched thread did not return a run.");
          runId = run.id;
          afterSequence = 0;
        }

        const updatedAt = yield* nowIso;
        const response: CanvasNode = {
          id: CanvasNodeId.make(yield* randomUuidV4),
          canvasId,
          kind: "response",
          position:
            input.responsePosition ??
            placeCanvasChild(
              [cardBox(promptNode)],
              snapshot.nodes.filter(isCanvasNodeVisible).map(cardBox),
            ),
          backingThreadId: threadId,
          latestRunId: runId,
          runStatus: "running",
          pendingTarget: {
            ...(diffSource && { diffNodeId: diffSource.id }),
            ...(codeTarget && { codeTarget }),
          },
          markdown: "",
          parsedBlocks: [],
          createdAt: updatedAt,
          updatedAt,
        };
        const edge = {
          id: CanvasEdgeId.make(yield* randomUuidV4),
          canvasId,
          sourceNodeId: promptNodeId,
          targetNodeId: response.id,
          ...bestCanvasHandles(cardBox(promptNode), cardBox(response)),
          edgeKind: "spawn",
          toolSummary: {
            totalCalls: 0,
            filesRead: [],
            filesEdited: [],
            commandsRun: [],
            status: "running",
            threadId,
            runId,
            turnId: runId,
          },
        } satisfies CanvasEdge;
        const started = yield* save({
          canvasId,
          ...(aspectRatio ? {} : { defaultModelSelection: input.modelSelection }),
          upsertNodes: [
            {
              ...promptNode,
              promptText: rawText,
              modelSelection: input.modelSelection,
              updatedAt,
            },
            response,
            ...(hotThread && source?.kind === "response"
              ? [{ ...source, nativeRefConsumed: true, updatedAt }]
              : []),
          ],
          upsertEdges: [edge],
        });
        yield* watch({ canvasId, node: response, edge, threadId, runId, afterSequence });
        if (
          !promptNode.title?.trim() &&
          !generatingTitles.has(promptNodeId) &&
          isThreadRoot(snapshot, promptNode)
        ) {
          generatingTitles.add(promptNodeId);
          yield* generateTitle(canvasId, projectId, promptNodeId, titleText, attachments).pipe(
            Effect.catchCause((cause) =>
              Cause.hasInterruptsOnly(cause)
                ? Effect.interrupt
                : Effect.logWarning("Canvas thread title generation failed", {
                    canvasId,
                    promptNodeId,
                    cause,
                  }),
            ),
            Effect.ensuring(Effect.sync(() => generatingTitles.delete(promptNodeId))),
            Effect.forkIn(scope),
          );
        }
        return {
          delta: started,
          dispatchMode,
          threadId,
          runId,
          targetNodeId: response.id,
          edgeId: edge.id,
        };
      },
      (effect, input) => locked(Effect.uninterruptible(effect), input),
    ),
    cancelRun: Effect.fn("CanvasOrchestrationService.cancelRun")(function* ({ canvasId, nodeId }) {
      const snapshot = yield* locked(get({ canvasId }), { canvasId });
      const { threadId, runId } = runningCard(snapshot, nodeId);
      if (!threadId || !runId) return { stopped: false };
      const work = yield* readDelegation(threadId, runId).pipe(
        Effect.mapError((cause) => new CanvasError({ operation: "cancelRun", canvasId, cause })),
      );
      if (work.pending) {
        if (work.otherActive || work.projectId !== snapshot.board.projectId)
          return { stopped: false };
        // A completed parent has no active turn to interrupt. Stop also cancels its children.
        yield* threads
          .dispatch({
            type: "thread.stop",
            threadId,
            commandId: CommandId.make(yield* randomUuidV4),
            reason: "Stopped from canvas",
          })
          .pipe(
            Effect.mapError(
              (cause) => new CanvasError({ operation: "cancelRun", canvasId, cause }),
            ),
          );
        return { stopped: true };
      }
      const result = yield* threads
        .interruptThread({
          projectId: snapshot.board.projectId,
          commandId: CommandId.make(yield* randomUuidV4),
          threadId,
          runId: work.current?.id ?? runId,
          followRestart: true,
          reason: "Stopped from canvas",
        })
        .pipe(
          Effect.catchTags({
            ThreadManagementThreadNotFoundError: () =>
              Effect.succeed({ type: "no_active_run" as const }),
            ThreadManagementRunNotFoundError: () =>
              Effect.succeed({ type: "no_active_run" as const }),
            ThreadManagementThreadNotInterruptibleError: () =>
              Effect.succeed({ type: "no_active_run" as const }),
          }),
          Effect.mapError((cause) => new CanvasError({ operation: "cancelRun", canvasId, cause })),
        );
      return { stopped: result.type === "interrupt_requested" };
    }),
    steerRun: Effect.fn("CanvasOrchestrationService.steerRun")(function* (input) {
      const { canvasId, nodeId } = input;
      const text = input.promptText.trim();
      if (!text || isProviderSignOutPrompt({ text, attachments: [] })) {
        return yield* new CanvasValidationError({ canvasId, reason: "invalid_prompt" });
      }
      // The orchestrator queues slash commands as separate turns, outside this card.
      if (isSlashCommand({ text, attachments: [] })) return { steered: false };
      const snapshot = yield* locked(get({ canvasId }), { canvasId });
      const { threadId, runId } = runningCard(snapshot, nodeId);
      if (!threadId || !runId) return { steered: false };
      const failure = (cause: unknown) =>
        new CanvasError({ operation: "steerRun", canvasId, cause });
      const work = yield* readDelegation(threadId, runId).pipe(Effect.mapError(failure));
      const projectId = snapshot.board.projectId;
      if (work.projectId !== projectId) return { steered: false };
      const targetRunId = work.current?.id ?? runId;
      const records = yield* threads
        .getThreadRecords(threadId, ["runs", "providerTurns"], {
          runIds: [targetRunId],
          runningProviderTurnsOnly: true,
        })
        .pipe(Effect.mapError(failure));
      const run = records.runs.find((candidate) => candidate.id === targetRunId);
      if (
        run?.status !== "running" ||
        run.activeAttemptId === null ||
        !records.providerTurns.some(
          (turn) => turn.runAttemptId === run.activeAttemptId && turn.status === "running",
        )
      )
        return { steered: false };
      const sent = yield* threads
        .sendToThread({
          projectId,
          commandId: CommandId.make(yield* randomUuidV4),
          threadId,
          messageId: MessageId.make(yield* randomUuidV4),
          text,
          attachments: [],
          modelSelection: run.modelSelection,
          mode: "steer",
          createdBy: "user",
          creationSource: "web",
        })
        .pipe(
          Effect.catchTags({
            ThreadManagementNoSteerableRunError: () => Effect.succeed(null),
            ThreadManagementThreadNotFoundError: () => Effect.succeed(null),
            ThreadManagementThreadArchivedError: () => Effect.succeed(null),
            OrchestratorSteerBlockedByQuestionError: () => Effect.succeed(null),
            OrchestratorDispatchError: (error) =>
              typeof error.cause === "string" &&
              (error.cause.endsWith("cannot be steered.") ||
                error.cause.startsWith("Wait for context compaction") ||
                error.cause.startsWith("No running provider turn"))
                ? Effect.succeed(null)
                : Effect.fail(error),
          }),
          Effect.mapError(failure),
        );
      return sent?.delivery === "steered" || sent?.delivery === "restarted"
        ? { steered: true, delivery: sent.delivery }
        : { steered: false };
    }),
    rollbackDiff: Effect.fn("CanvasOrchestrationService.rollbackDiff")(function* (input) {
      const { canvasId, nodeId, version, codeBlockId } = input;
      const snapshot = yield* get({ canvasId });
      const node = snapshot.nodes.find(({ id }) => id === nodeId);
      if (activeArtifacts.has(nodeId))
        return yield* new CanvasValidationError({ canvasId, reason: "run_in_progress" });
      const updatedAt = yield* nowIso;
      if (node?.kind === "response" && codeBlockId) {
        const block = node.parsedBlocks?.find(({ blockId }) => blockId === codeBlockId);
        const entry = block?.codeVersions?.find((candidate) => candidate.version === version);
        const restored =
          entry &&
          block?.codeVersions &&
          editCode(node, codeBlockId, entry.markdown, {
            codeVersions: block.codeVersions,
            activeCodeVersion: version,
          });
        if (restored) return yield* save({ canvasId, upsertNodes: [{ ...restored, updatedAt }] });
      }
      if (node?.kind === "diff" && !codeBlockId) {
        const entry = node.diffVersions?.find((candidate) => candidate.version === version);
        const threadId = entry && diffThreadId(snapshot.edges, node, entry);
        if (entry && threadId) {
          const owner = yield* threads
            .getThreadRecords(threadId, [])
            .pipe(
              Effect.mapError(
                (cause) => new CanvasError({ operation: "rollbackDiff", canvasId, cause }),
              ),
            );
          if (!owner.thread.worktreePath)
            return yield* new CanvasValidationError({ canvasId, reason: "invalid_version" });
          const commandId = CommandId.make(yield* randomUuidV4);
          const result = yield* threads
            .dispatch({
              type: "checkpoint.rollback",
              commandId,
              threadId,
              scopeId: entry.scopeId,
              checkpointId: entry.checkpointId,
              restoreFiles: true,
            })
            .pipe(
              Effect.mapError(
                (cause) => new CanvasError({ operation: "rollbackDiff", canvasId, cause }),
              ),
            );
          const requested = result.storedEvents.some(
            ({ event }) => event.type === "checkpoint.rollback-requested",
          );
          if (requested) {
            const settled = yield* threads
              .streamStoredEventsFrom({ threadId, afterSequence: result.sequence })
              .pipe(
                Stream.filter(
                  ({ event }) =>
                    (event.type === "provider-thread.updated" &&
                      event.payload.lastRunOrdinal === entry.appRunOrdinal) ||
                    (event.type === "thread.metadata-updated" &&
                      (event.payload.rollbackFailure?.requestId === commandId ||
                        event.payload.rollbackUnrestored?.requestId === commandId)),
                ),
                Stream.runHead,
                Effect.timeoutOption("15 seconds"),
                Effect.mapError(
                  (cause) => new CanvasError({ operation: "rollbackDiff", canvasId, cause }),
                ),
              );
            if (
              settled._tag === "None" ||
              settled.value._tag === "None" ||
              settled.value.value.event.type === "thread.metadata-updated"
            ) {
              return yield* new CanvasError({
                canvasId,
                operation: "rollbackDiff",
                cause: "The checkpoint restore did not complete.",
              });
            }
          }
          return yield* save({
            canvasId,
            deleteEdgeIds: diffSelectionEdges(snapshot, node.id),
            upsertNodes: [
              {
                ...node,
                activeDiffVersion: version,
                backingThreadId: threadId,
                latestRunId: entry.runId,
                updatedAt,
              },
            ],
          });
        }
      }
      return yield* new CanvasValidationError({ canvasId, reason: "invalid_version" });
    }, locked),
  });
});

export const layer = Layer.effect(CanvasOrchestrationService, make);
