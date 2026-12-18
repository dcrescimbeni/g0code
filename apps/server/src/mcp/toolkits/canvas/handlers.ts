import {
  OrchestratorMcpFailure,
  type CanvasId,
  type CanvasNode,
  type CanvasEdge,
} from "@t3tools/contracts";
import { parsePerforatedMarkdown } from "@t3tools/shared/canvasMarkdown";
import * as Effect from "effect/Effect";
import { CanvasOrchestrationService } from "../../../canvas/CanvasOrchestrationService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { CanvasToolkit } from "./tools.ts";

const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });
const toFailure = (error: { message: string }) => invalid(error.message);
const linkedCallers = { refused: "change this environment's canvas" } as const;
const resolve = Effect.fn("CanvasToolkit.resolve")(function* (requested?: CanvasId) {
  const service = yield* CanvasOrchestrationService;
  const { thread } = yield* McpInvocationContext.McpInvocationContext;
  const current =
    thread &&
    (yield* service.resolveCanvasForThread(thread.threadId).pipe(Effect.mapError(toFailure)));
  const canvasId = requested ?? current?.canvasId;
  if (!canvasId) return yield* invalid("Pass canvasId when calling outside a canvas thread.");
  return { service, canvasId, ...(current?.canvasId === canvasId && current) };
});
function metadata({
  id,
  kind,
  title,
  pinnedAt,
  settledAt,
  tuckedIntoNodeId,
  runStatus,
  position,
}: CanvasNode) {
  return {
    id,
    kind,
    ...(title !== undefined && { title }),
    pinned: !!pinnedAt,
    settled: !!settledAt,
    ...(tuckedIntoNodeId && { tuckedIntoNodeId }),
    ...(runStatus && { runStatus }),
    position,
  };
}
function compact(node: CanvasNode) {
  const diffFiles =
    node.kind === "diff"
      ? (
          node.diffVersions?.find((v) => v.version === node.activeDiffVersion) ??
          node.diffVersions?.at(-1)
        )?.filesChanged.map((file) => file.path)
      : undefined;
  const raw =
    node.promptText ??
    node.markdown ??
    node.imageName ??
    node.fileName ??
    (diffFiles?.length ? `${diffFiles.length} files: ${diffFiles.join(", ")}` : undefined);
  const summary = raw?.replace(/\s+/g, " ").trim().slice(0, 180);
  return {
    ...metadata(node),
    ...(summary && { summary }),
    ...(node.annotations?.length && { annotationCount: node.annotations.length }),
  };
}
function edgeInfo({ id, sourceNodeId, targetNodeId, edgeKind, selector }: CanvasEdge) {
  return {
    id,
    sourceNodeId,
    targetNodeId,
    edgeKind,
    ...(selector && { selectorKind: selector.kind }),
  };
}
export const layer = McpToolAccess.toLayer(CanvasToolkit, {
  canvas_inspect: McpToolAccess.reads(({ canvasId, includeSettled }) =>
    Effect.gen(function* () {
      const { service, ...context } = yield* resolve(canvasId);
      const { board, nodes, edges, revision } = yield* service
        .get(context)
        .pipe(Effect.mapError(toFailure));
      const visible = nodes.filter((n) => includeSettled || !n.settledAt);
      const ids = new Set(visible.map((n) => n.id));
      return {
        ...context,
        title: board.title,
        revision,
        settledCount: nodes.filter((n) => n.settledAt).length,
        nodes: visible.map(compact),
        edges: edges
          .filter((e) => ids.has(e.sourceNodeId) && ids.has(e.targetNodeId))
          .map(edgeInfo),
      };
    }),
  ),
  canvas_read_node: McpToolAccess.reads(({ canvasId, nodeId }) =>
    Effect.gen(function* () {
      const { service, ...context } = yield* resolve(canvasId);
      const { nodes, edges } = yield* service.get(context).pipe(Effect.mapError(toFailure));
      const node = nodes.find((n) => n.id === nodeId);
      if (!node) return yield* invalid("Card not found on this canvas.");
      const { createdAt, updatedAt, runError, promptText, markdown, annotations, diffVersions } =
        node;
      return {
        ...metadata(node),
        createdAt,
        updatedAt,
        ...(runError !== undefined && { runError }),
        ...(promptText !== undefined && { promptText }),
        ...(markdown !== undefined && { markdown }),
        blocks: (node.parsedBlocks ?? parsePerforatedMarkdown(markdown ?? "")).map(
          ({ blockId, type, language, headingTrail, startLine, endLine }) => ({
            blockId,
            type,
            ...(language && { language }),
            headingTrail,
            startLine,
            endLine,
          }),
        ),
        ...(annotations?.length && {
          annotations: annotations.map(({ record, selection }) =>
            record.kind === "review-comment"
              ? {
                  comment: record.text,
                  file: record.filePath,
                  lines: record.rangeLabel,
                  ...(selection && { selection }),
                }
              : {
                  comment: record.comment,
                  pageUrl: record.pageUrl,
                  selector: record.targetSummary,
                },
          ),
        }),
        ...(diffVersions?.length && {
          diff: {
            activeVersion: node.activeDiffVersion ?? diffVersions.at(-1)?.version ?? 0,
            versions: diffVersions.map(({ version, filesChanged }) => ({ version, filesChanged })),
          },
        }),
        ...(node.kind === "image" && {
          image: {
            ...(node.imageName !== undefined && { name: node.imageName }),
            ...(node.imageMimeType !== undefined && { mimeType: node.imageMimeType }),
            ...(node.imageSketch && { sketchComments: node.imageSketch.comments }),
          },
        }),
        ...(node.kind === "file" && {
          file: {
            ...(node.fileName !== undefined && { name: node.fileName }),
            ...(node.fileMimeType !== undefined && { mimeType: node.fileMimeType }),
            ...(node.fileSizeBytes !== undefined && { sizeBytes: node.fileSizeBytes }),
          },
        }),
        incomingEdges: edges.filter((e) => e.targetNodeId === nodeId).map(edgeInfo),
        outgoingEdges: edges.filter((e) => e.sourceNodeId === nodeId).map(edgeInfo),
      };
    }),
  ),
  canvas_create_cards: McpToolAccess.writes(
    (input) =>
      Effect.gen(function* () {
        const { service, canvasId, currentPromptNodeId, currentNodeId } = yield* resolve(
          input.canvasId,
        );
        const attach =
          !input.fromNodeId &&
          !input.edges?.length &&
          currentPromptNodeId &&
          input.cards.every((c) => c.kind === "response");
        const delta = yield* service
          .createCards({
            ...input,
            canvasId,
            ...(attach && {
              fromNodeId: currentPromptNodeId,
              edgeKind: "spawn",
              ...(currentNodeId && input.cards.length > 1 && { runningResponseId: currentNodeId }),
            }),
          })
          .pipe(Effect.mapError(toFailure));
        return {
          canvasId,
          revision: delta.revision,
          nodes: delta.upsertNodes.map(compact),
          edges: delta.upsertEdges.map(edgeInfo),
        };
      }),
    { linkedCallers },
  ),
  canvas_connect: McpToolAccess.writes(
    (input) =>
      Effect.gen(function* () {
        const { service, canvasId } = yield* resolve(input.canvasId);
        const result = yield* service
          .connectNodes({ ...input, canvasId })
          .pipe(Effect.mapError(toFailure));
        return {
          canvasId,
          revision: result.created ? result.delta.revision : result.revision,
          edge: edgeInfo(result.edge),
          created: result.created,
        };
      }),
    { linkedCallers },
  ),
  canvas_focus: McpToolAccess.writes(
    (input) =>
      Effect.gen(function* () {
        const { service, canvasId } = yield* resolve(input.canvasId);
        yield* service
          .focusNodes({ canvasId, nodeIds: input.nodeIds })
          .pipe(Effect.mapError(toFailure));
        return { canvasId, focusedNodeIds: input.nodeIds };
      }),
    { linkedCallers },
  ),
});
