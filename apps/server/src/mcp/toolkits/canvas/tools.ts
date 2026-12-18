import {
  CanvasAnnotation,
  CanvasAstBlockNode,
  CanvasDiffVersionCheckpoint,
  CanvasImageSketch,
  CanvasId,
  CanvasNodeId,
  CanvasNode,
  CanvasEdge,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { Tool, Toolkit } from "effect/ai";
import { CanvasOrchestrationService } from "../../../canvas/CanvasOrchestrationService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    CanvasOrchestrationService,
  ],
};
const canvasId = Schema.optionalKey(CanvasId);
const edgeKind = Schema.optionalKey(Schema.Literals(["context", "spawn"]));
const {
  id,
  kind,
  title,
  position,
  tuckedIntoNodeId,
  runStatus,
  createdAt,
  updatedAt,
  runError,
  promptText,
  markdown,
} = CanvasNode.fields;
const metadata = {
  id,
  kind,
  title,
  position,
  tuckedIntoNodeId,
  runStatus,
  pinned: Schema.Boolean,
  settled: Schema.Boolean,
};
const card = Schema.Struct({
  ...metadata,
  summary: Schema.optionalKey(Schema.String),
  annotationCount: Schema.optionalKey(Schema.Int),
});
const edge = Schema.Struct({
  id: CanvasEdge.fields.id,
  sourceNodeId: CanvasNodeId,
  targetNodeId: CanvasNodeId,
  edgeKind: CanvasEdge.fields.edgeKind,
  selectorKind: Schema.optionalKey(Schema.String),
});
const graph = {
  canvasId: CanvasId,
  revision: Schema.Int,
  nodes: Schema.Array(card),
  edges: Schema.Array(edge),
};

export const CanvasToolkit = Toolkit.make(
  Tool.make("canvas_inspect", {
    ...shared,
    description: "Inspect a canvas graph. Canvas tools default to this thread's canvas.",
    parameters: Schema.Struct({ canvasId, includeSettled: Schema.optionalKey(Schema.Boolean) }),
    success: Schema.Struct({
      ...graph,
      title: Schema.String,
      settledCount: Schema.Int,
      currentNodeId: Schema.optionalKey(CanvasNodeId),
      currentPromptNodeId: Schema.optionalKey(CanvasNodeId),
    }),
  })
    .annotate(Tool.Title, "Inspect canvas")
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.Destructive, false),
  Tool.make("canvas_read_node", {
    ...shared,
    description: "Read one canvas card, its blocks, annotations and connections.",
    parameters: Schema.Struct({ canvasId, nodeId: CanvasNodeId }),
    success: Schema.Struct({
      ...metadata,
      createdAt,
      updatedAt,
      runError,
      promptText,
      markdown,
      blocks: Schema.Array(
        Schema.Struct({
          blockId: Schema.String,
          type: CanvasAstBlockNode.fields.type,
          language: CanvasAstBlockNode.fields.language,
          headingTrail: Schema.Array(Schema.String),
          startLine: Schema.Int,
          endLine: Schema.Int,
        }),
      ),
      annotations: Schema.optionalKey(
        Schema.Array(
          Schema.Struct({
            comment: Schema.String,
            file: Schema.optionalKey(Schema.String),
            lines: Schema.optionalKey(Schema.String),
            selection: CanvasAnnotation.fields.selection,
            pageUrl: Schema.optionalKey(Schema.String),
            selector: Schema.optionalKey(Schema.String),
          }),
        ),
      ),
      diff: Schema.optionalKey(
        Schema.Struct({
          activeVersion: Schema.Int,
          versions: Schema.Array(
            Schema.Struct({
              version: Schema.Int,
              filesChanged: CanvasDiffVersionCheckpoint.fields.filesChanged,
            }),
          ),
        }),
      ),
      image: Schema.optionalKey(
        Schema.Struct({
          name: CanvasNode.fields.imageName,
          mimeType: CanvasNode.fields.imageMimeType,
          sketchComments: Schema.optionalKey(CanvasImageSketch.fields.comments),
        }),
      ),
      file: Schema.optionalKey(
        Schema.Struct({
          name: CanvasNode.fields.fileName,
          mimeType: CanvasNode.fields.fileMimeType,
          sizeBytes: CanvasNode.fields.fileSizeBytes,
        }),
      ),
      incomingEdges: Schema.Array(edge),
      outgoingEdges: Schema.Array(edge),
    }),
  })
    .annotate(Tool.Title, "Read a canvas card")
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.Destructive, false),
  Tool.make("canvas_create_cards", {
    ...shared,
    description:
      "Create canvas cards. Use fenced code blocks in markdown for code cards. Edges use existing node IDs or local card IDs. fromNodeId links to every card. Responses default to the current prompt.",
    parameters: Schema.Struct({
      canvasId,
      cards: Schema.Array(
        Schema.Struct({
          id: Schema.optionalKey(Schema.NonEmptyString),
          kind: Schema.Literals(["response", "note"]),
          title: Schema.optionalKey(Schema.String),
          markdown: Schema.String,
        }),
      ).check(Schema.isMinLength(1), Schema.isMaxLength(12)),
      fromNodeId: Schema.optionalKey(CanvasNodeId),
      edgeKind,
      edges: Schema.optionalKey(
        Schema.Array(Schema.Struct({ source: Schema.String, target: Schema.String, edgeKind })),
      ),
      autoLayout: Schema.optionalKey(Schema.Boolean),
    }),
    success: Schema.Struct(graph),
  })
    .annotate(Tool.Title, "Create canvas cards")
    .annotate(Tool.Destructive, false),
  Tool.make("canvas_connect", {
    ...shared,
    description: "Connect two canvas cards. Defaults to context.",
    parameters: Schema.Struct({
      canvasId,
      sourceNodeId: CanvasNodeId,
      targetNodeId: CanvasNodeId,
      edgeKind,
    }),
    success: Schema.Struct({
      canvasId: CanvasId,
      revision: Schema.Int,
      edge,
      created: Schema.Boolean,
    }),
  })
    .annotate(Tool.Title, "Connect canvas cards")
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true),
  Tool.make("canvas_focus", {
    ...shared,
    description: "Bring visible cards into view on open canvas clients.",
    parameters: Schema.Struct({
      canvasId,
      nodeIds: Schema.Array(CanvasNodeId).check(Schema.isMinLength(1), Schema.isMaxLength(20)),
    }),
    success: Schema.Struct({ canvasId: CanvasId, focusedNodeIds: Schema.Array(CanvasNodeId) }),
  })
    .annotate(Tool.Title, "Focus on canvas cards")
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true),
);
