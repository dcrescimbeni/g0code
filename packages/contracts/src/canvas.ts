import * as Schema from "effect/Schema";

import {
  CheckpointId,
  CheckpointScopeId,
  ProjectId,
  RunId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { AgentSessionSource } from "./agentSessions.ts";
import { ProviderInstanceId } from "./providerInstance.ts";
import { PreviewAnnotationContextRecord, ReviewCommentContextRecord } from "./composerContext.ts";
import { ChatAttachmentId, ChatImageAttachment } from "./chatAttachment.ts";
import { ModelSelection } from "./modelSelection.ts";
import { ProviderInteractionMode, RuntimeMode } from "./providerPolicy.ts";

export const CanvasId = TrimmedNonEmptyString.pipe(Schema.brand("CanvasId"));
export type CanvasId = typeof CanvasId.Type;
export const CanvasNodeId = TrimmedNonEmptyString.pipe(Schema.brand("CanvasNodeId"));
export type CanvasNodeId = typeof CanvasNodeId.Type;
export const CanvasEdgeId = TrimmedNonEmptyString.pipe(Schema.brand("CanvasEdgeId"));
export type CanvasEdgeId = typeof CanvasEdgeId.Type;

const CanvasPosition = Schema.Struct({
  x: Schema.Number,
  y: Schema.Number,
});

const CanvasPositionRecord = Schema.Record(Schema.String, CanvasPosition);
const CanvasChangedFiles = Schema.Array(
  Schema.Struct({ path: Schema.String, additions: Schema.Int, deletions: Schema.Int }),
);

export const CanvasNodeKind = Schema.Literals([
  "prompt",
  "note",
  "image",
  "file",
  "response",
  "diff",
  "zettel",
]);
export type CanvasNodeKind = typeof CanvasNodeKind.Type;

export const CanvasEdgeKind = Schema.Literals(["context", "spawn", "changes"]);
export type CanvasEdgeKind = typeof CanvasEdgeKind.Type;

export const CanvasCodeBlockVersion = Schema.Struct({
  version: Schema.Int,
  turnId: Schema.String,
  triggerPromptNodeId: CanvasNodeId,
  markdown: Schema.String,
  createdAt: Schema.String,
});
export type CanvasCodeBlockVersion = typeof CanvasCodeBlockVersion.Type;

export const CanvasAstBlockNode = Schema.Struct({
  blockId: Schema.String,
  type: Schema.Literals(["heading", "paragraph", "list", "code", "image", "blockquote"]),
  depth: Schema.optionalKey(Schema.Int),
  headingTrail: Schema.Array(Schema.String),
  markdown: Schema.String,
  referencedFiles: Schema.Array(Schema.String),
  startLine: Schema.Int,
  endLine: Schema.Int,
  language: Schema.optionalKey(Schema.String),
  imageUrl: Schema.optionalKey(Schema.String),
  imageAlt: Schema.optionalKey(Schema.String),
  codeVersions: Schema.optionalKey(Schema.Array(CanvasCodeBlockVersion)),
  activeCodeVersion: Schema.optionalKey(Schema.Int),
});
export type CanvasAstBlockNode = typeof CanvasAstBlockNode.Type;

export const CanvasSliceSelector = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("whole_card"),
  }),
  Schema.Struct({
    kind: Schema.Literal("markdown_blocks"),
    blockIds: Schema.Array(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal("diff_files"),
    filePaths: Schema.Array(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal("diff_lines"),
    filePath: Schema.String,
    startLine: Schema.Int,
    endLine: Schema.Int,
    patchExcerpt: Schema.String,
  }),
]);
export type CanvasSliceSelector = typeof CanvasSliceSelector.Type;

export const CanvasArrowToolSummary = Schema.Struct({
  totalCalls: Schema.Int,
  filesRead: Schema.Array(Schema.String),
  filesEdited: Schema.Array(Schema.String),
  commandsRun: Schema.Array(Schema.String),
  turnId: Schema.String,
  threadId: ThreadId,
  runId: Schema.optionalKey(RunId),
  status: Schema.Literals(["running", "completed", "failed", "interrupted"]),
});
export type CanvasArrowToolSummary = typeof CanvasArrowToolSummary.Type;

export const CanvasDiffVersionCheckpoint = Schema.Struct({
  parentVersion: Schema.optionalKey(Schema.Int),
  threadId: Schema.optionalKey(ThreadId),
  version: Schema.Int,
  turnId: Schema.String,
  runId: RunId,
  triggerPromptNodeId: CanvasNodeId,
  checkpointId: CheckpointId,
  scopeId: CheckpointScopeId,
  appRunOrdinal: Schema.Int,
  fromTurnCount: Schema.optionalKey(Schema.Int),
  gitCheckpointRef: Schema.String,
  filesChanged: CanvasChangedFiles,
  summaryMarkdown: Schema.optionalKey(Schema.String),
  createdAt: Schema.String,
});
export type CanvasDiffVersionCheckpoint = typeof CanvasDiffVersionCheckpoint.Type;

export const CANVAS_IMAGE_ASPECT_RATIOS = ["auto", "1:1", "3:2", "2:3", "16:9", "9:16"] as const;

const CanvasCodeTarget = Schema.Struct({
  responseNodeId: CanvasNodeId,
  blockId: Schema.String,
});

export const CanvasAnnotation = Schema.Struct({
  record: Schema.Union([ReviewCommentContextRecord, PreviewAnnotationContextRecord]),
  screenshot: Schema.optionalKey(ChatImageAttachment),
  selection: Schema.optionalKey(
    Schema.Struct({
      start: Schema.Int,
      side: Schema.Literals(["additions", "deletions"]),
      end: Schema.Int,
      endSide: Schema.Literals(["additions", "deletions"]),
    }),
  ),
});
export type CanvasAnnotation = typeof CanvasAnnotation.Type;

const sketchStroke = { id: Schema.String, color: Schema.String, strokeWidth: Schema.Number };
const sketchBox = {
  ...sketchStroke,
  ...CanvasPosition.fields,
  width: Schema.Number,
  height: Schema.Number,
};
const sketchLabel = { id: Schema.String, ...CanvasPosition.fields, text: Schema.String };

export const CanvasImageSketch = Schema.Struct({
  elements: Schema.Array(
    Schema.Union([
      Schema.Struct({ kind: Schema.Literal("rect"), ...sketchBox }),
      Schema.Struct({ kind: Schema.Literal("ellipse"), ...sketchBox }),
      Schema.Struct({
        kind: Schema.Literal("arrow"),
        ...sketchStroke,
        x1: Schema.Number,
        y1: Schema.Number,
        x2: Schema.Number,
        y2: Schema.Number,
      }),
      Schema.Struct({
        kind: Schema.Literal("text"),
        ...sketchLabel,
        color: Schema.String,
        fontSize: Schema.Number,
      }),
    ]),
  ),
  comments: Schema.Array(Schema.Struct(sketchLabel)),
  blankCanvas: Schema.optionalKey(
    Schema.Struct({
      width: Schema.Number,
      height: Schema.Number,
    }),
  ),
});
export type CanvasImageSketch = typeof CanvasImageSketch.Type;

export const CanvasNode = Schema.Struct({
  id: CanvasNodeId,
  canvasId: CanvasId,
  kind: CanvasNodeKind,
  position: CanvasPosition,
  width: Schema.optionalKey(Schema.Number),
  height: Schema.optionalKey(Schema.Number),
  settledAt: Schema.optionalKey(Schema.String),
  collapsed: Schema.optionalKey(Schema.Boolean),
  tuckedIntoNodeId: Schema.optionalKey(CanvasNodeId),
  title: Schema.optionalKey(Schema.String),
  backingThreadId: Schema.optionalKey(ThreadId),
  latestRunId: Schema.optionalKey(RunId),
  latestNativeThreadRef: Schema.optionalKey(Schema.String),
  nativeRefConsumed: Schema.optionalKey(Schema.Boolean),
  runCompletedAt: Schema.optionalKey(Schema.String),
  runStatus: Schema.optionalKey(
    Schema.Literals(["idle", "running", "completed", "failed", "interrupted"]),
  ),
  runError: Schema.optionalKey(Schema.String),
  pendingTarget: Schema.optionalKey(
    Schema.Struct({
      diffNodeId: Schema.optionalKey(CanvasNodeId),
      codeTarget: Schema.optionalKey(CanvasCodeTarget),
    }),
  ),
  annotations: Schema.optionalKey(Schema.Array(CanvasAnnotation)),
  promptText: Schema.optionalKey(Schema.String),
  modelSelection: Schema.optionalKey(ModelSelection),
  imageAspectRatio: Schema.optionalKey(Schema.Literals(CANVAS_IMAGE_ASPECT_RATIOS)),
  imageAttachmentId: Schema.optionalKey(ChatAttachmentId),
  sourceImageAttachmentId: Schema.optionalKey(ChatAttachmentId),
  imageSketch: Schema.optionalKey(CanvasImageSketch),
  imageName: Schema.optionalKey(Schema.String),
  imageMimeType: Schema.optionalKey(Schema.String),
  fileAttachmentId: Schema.optionalKey(ChatAttachmentId),
  fileName: Schema.optionalKey(Schema.String),
  fileMimeType: Schema.optionalKey(Schema.String),
  fileSizeBytes: Schema.optionalKey(Schema.Int),
  markdown: Schema.optionalKey(Schema.String),
  parsedBlocks: Schema.optionalKey(Schema.Array(CanvasAstBlockNode)),
  diffVersions: Schema.optionalKey(Schema.Array(CanvasDiffVersionCheckpoint)),
  activeDiffVersion: Schema.optionalKey(Schema.Int),
  zettelChildNodeIds: Schema.optionalKey(Schema.Array(CanvasNodeId)),
  zettelSummary: Schema.optionalKey(Schema.String),
  zettelReferencedFiles: Schema.optionalKey(Schema.Array(Schema.String)),
  zettelOriginalPositions: Schema.optionalKey(CanvasPositionRecord),
  createdAt: Schema.String,
  pinnedAt: Schema.optionalKey(Schema.String),
  updatedAt: Schema.String,
});
export type CanvasNode = typeof CanvasNode.Type;

export const CanvasEdge = Schema.Struct({
  id: CanvasEdgeId,
  canvasId: CanvasId,
  sourceNodeId: CanvasNodeId,
  targetNodeId: CanvasNodeId,
  sourceHandle: Schema.optionalKey(Schema.String),
  targetHandle: Schema.optionalKey(Schema.String),
  edgeKind: CanvasEdgeKind,
  selector: Schema.optionalKey(CanvasSliceSelector),
  toolSummary: Schema.optionalKey(CanvasArrowToolSummary),
  producedDiffVersion: Schema.optionalKey(Schema.Int),
  producedCodeBlockId: Schema.optionalKey(Schema.String),
  producedCodeVersion: Schema.optionalKey(Schema.Int),
});
export type CanvasEdge = typeof CanvasEdge.Type;

export const CanvasViewport = Schema.Struct({
  x: Schema.Number,
  y: Schema.Number,
  zoom: Schema.Number,
});
export type CanvasViewport = typeof CanvasViewport.Type;

export const CanvasBoard = Schema.Struct({
  id: CanvasId,
  projectId: ProjectId,
  title: Schema.String,
  viewport: Schema.optionalKey(CanvasViewport),
  defaultModelSelection: Schema.optionalKey(ModelSelection),
  nodeCount: Schema.Int,
  runningCount: Schema.Int,
  pendingAttentionCount: Schema.Int,
  lastRunCompletedAt: Schema.optionalKey(Schema.String),
  lastRunFailedAt: Schema.optionalKey(Schema.String),
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type CanvasBoard = typeof CanvasBoard.Type;

export const CanvasBriefSection = Schema.Literals(["conflicts", "decisions", "open"]);
export const CanvasBriefEntry = Schema.Struct({
  id: TrimmedNonEmptyString,
  section: CanvasBriefSection,
  text: TrimmedNonEmptyString,
  sources: Schema.Array(Schema.Struct({ nodeId: CanvasNodeId, quote: Schema.String })),
});
export type CanvasBriefEntry = typeof CanvasBriefEntry.Type;
export const CanvasBrief = Schema.Struct({
  entries: Schema.Array(CanvasBriefEntry),
  updatedAt: Schema.String,
});
export type CanvasBrief = typeof CanvasBrief.Type;
export const CanvasBriefOutput = Schema.Struct({
  entries: Schema.Array(
    Schema.Struct({
      section: CanvasBriefSection,
      text: Schema.String,
      sources: Schema.Array(Schema.Struct({ source: Schema.Int, quote: Schema.String })),
    }),
  ),
});
export type CanvasBriefOutput = typeof CanvasBriefOutput.Type;
export const CanvasUpdateBriefInput = Schema.Struct({
  canvasId: CanvasId,
  modelSelection: ModelSelection,
});
export type CanvasUpdateBriefInput = typeof CanvasUpdateBriefInput.Type;

export const CanvasSnapshot = Schema.Struct({
  brief: Schema.optionalKey(CanvasBrief),
  board: CanvasBoard,
  nodes: Schema.Array(CanvasNode),
  edges: Schema.Array(CanvasEdge),
  revision: Schema.Int,
});
export type CanvasSnapshot = typeof CanvasSnapshot.Type;

export const CanvasDelta = Schema.Struct({
  brief: Schema.optionalKey(CanvasBrief),
  board: CanvasBoard,
  revision: Schema.Int,
  upsertNodes: Schema.Array(CanvasNode),
  layout: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        id: CanvasNodeId,
        position: CanvasPosition,
        width: CanvasNode.fields.width,
        height: CanvasNode.fields.height,
        updatedAt: Schema.String,
      }),
    ),
  ),
  deleteNodeIds: Schema.Array(CanvasNodeId),
  upsertEdges: Schema.Array(CanvasEdge),
  deleteEdgeIds: Schema.Array(CanvasEdgeId),
});
export type CanvasDelta = typeof CanvasDelta.Type;

export const CanvasBoardListEvent = Schema.Union([
  Schema.Struct({ type: Schema.Literal("snapshot"), boards: Schema.Array(CanvasBoard) }),
  Schema.Struct({ type: Schema.Literal("upsert"), board: CanvasBoard }),
  Schema.Struct({ type: Schema.Literal("deleted"), canvasId: CanvasId }),
]);
export type CanvasBoardListEvent = typeof CanvasBoardListEvent.Type;

export const CanvasStreamEvent = Schema.Union([
  Schema.Struct({ type: Schema.Literal("delta"), delta: CanvasDelta }),
  Schema.Struct({
    type: Schema.Literal("snapshot"),
    snapshot: CanvasSnapshot,
  }),
  Schema.Struct({
    type: Schema.Literal("deleted"),
    canvasId: CanvasId,
  }),
]);
export type CanvasStreamEvent = typeof CanvasStreamEvent.Type;

export class CanvasError extends Schema.TaggedError<
  CanvasError,
  { readonly brand: unique symbol }
>()("CanvasError", {
  operation: Schema.String,
  canvasId: Schema.optionalKey(CanvasId),
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return `Canvas operation failed (${this.operation}).`;
  }
}

export class CanvasNotFoundError extends Schema.TaggedError<
  CanvasNotFoundError,
  { readonly brand: unique symbol }
>()("CanvasNotFoundError", {
  canvasId: CanvasId,
}) {
  override get message(): string {
    return "Canvas board was not found.";
  }
}

export class CanvasValidationError extends Schema.TaggedError<
  CanvasValidationError,
  { readonly brand: unique symbol }
>()("CanvasValidationError", {
  canvasId: CanvasId,
  reason: Schema.Literals([
    "invalid_session",
    "blank_title",
    "invalid_graph",
    "invalid_prompt",
    "invalid_selector",
    "run_in_progress",
    "invalid_version",
    "invalid_zettel",
  ]),
}) {
  override get message(): string {
    switch (this.reason) {
      case "invalid_session":
        return "This session is unavailable or has no messages to import.";
      case "blank_title":
        return "Enter a canvas title.";
      case "invalid_graph":
        return "The graph contains an invalid node or edge.";
      case "invalid_prompt":
        return "Select a prompt card and enter a message.";
      case "invalid_selector":
        return "The selected context is no longer available.";
      case "run_in_progress":
        return "This canvas prompt or artifact already has a turn in progress.";
      case "invalid_version":
        return "The selected artifact version is unavailable.";
      case "invalid_zettel":
        return "Select completed cards on this canvas to group or expand.";
    }
  }
}

export const CanvasRpcError = Schema.Union([
  CanvasError,
  CanvasNotFoundError,
  CanvasValidationError,
]);
export type CanvasRpcError = typeof CanvasRpcError.Type;

export const CanvasSessionSource = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("thread"), threadId: ThreadId }),
  Schema.Struct({ kind: Schema.Literal("localT3Thread"), threadId: ThreadId }),
  Schema.Struct({
    kind: Schema.Literal("agentSession"),
    provider: AgentSessionSource,
    providerInstanceId: ProviderInstanceId,
    providerSessionId: TrimmedNonEmptyString,
  }),
]);
export type CanvasSessionSource = typeof CanvasSessionSource.Type;

export const CanvasListSessionsInput = Schema.Struct({ projectId: ProjectId });
export type CanvasListSessionsInput = typeof CanvasListSessionsInput.Type;
export const CanvasListSessionsResult = Schema.Struct({
  sessions: Schema.Array(
    Schema.Struct({
      source: CanvasSessionSource,
      title: Schema.String,
      providerLabel: Schema.String,
      model: Schema.NullOr(Schema.String),
      updatedAt: Schema.String,
      messageCount: Schema.Int,
    }),
  ),
});
export type CanvasListSessionsResult = typeof CanvasListSessionsResult.Type;

export const CanvasImportSessionInput = Schema.Struct({
  canvasId: CanvasId,
  source: CanvasSessionSource,
});
export type CanvasImportSessionInput = typeof CanvasImportSessionInput.Type;
export const CanvasImportSessionResult = Schema.Struct({
  delta: CanvasDelta,
  focusNodeId: CanvasNodeId,
  importedNodeCount: Schema.Int,
});
export type CanvasImportSessionResult = typeof CanvasImportSessionResult.Type;

export const CanvasListResult = Schema.Struct({
  boards: Schema.Array(CanvasBoard),
});

export const CanvasListInput = Schema.Struct({
  projectId: Schema.optionalKey(ProjectId),
});
export type CanvasListInput = typeof CanvasListInput.Type;

export const CanvasGetInput = Schema.Struct({
  canvasId: CanvasId,
});
export type CanvasGetInput = typeof CanvasGetInput.Type;

export const CanvasSubscribeInput = Schema.Struct({
  canvasId: CanvasId,
});
export type CanvasSubscribeInput = typeof CanvasSubscribeInput.Type;

export const CanvasCreateInput = Schema.Struct({
  projectId: ProjectId,
  title: Schema.optionalKey(Schema.String),
});
export type CanvasCreateInput = typeof CanvasCreateInput.Type;

export const CanvasRenameInput = Schema.Struct({
  canvasId: CanvasId,
  title: Schema.String,
});
export type CanvasRenameInput = typeof CanvasRenameInput.Type;

export const CanvasDeleteResult = Schema.Struct({
  deleted: Schema.Boolean,
});

export const CanvasDeleteInput = Schema.Struct({
  canvasId: CanvasId,
});
export type CanvasDeleteInput = typeof CanvasDeleteInput.Type;

const CanvasLayoutPatch = Schema.Struct({
  id: CanvasNodeId,
  position: Schema.optionalKey(CanvasPosition),
  width: Schema.optionalKey(Schema.Number),
  height: Schema.optionalKey(Schema.NullOr(Schema.Number)),
});
export type CanvasLayoutPatch = typeof CanvasLayoutPatch.Type;

const CanvasNodeEdit = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("note"),
    id: CanvasNodeId,
    title: CanvasNode.fields.title,
    markdown: CanvasNode.fields.markdown,
  }),
  Schema.Struct({
    type: Schema.Literal("prompt"),
    id: CanvasNodeId,
    annotations: CanvasNode.fields.annotations,
    promptText: CanvasNode.fields.promptText,
    modelSelection: CanvasNode.fields.modelSelection,
    imageAspectRatio: CanvasNode.fields.imageAspectRatio,
  }),
  Schema.Struct({
    type: Schema.Literal("setPinned"),
    id: CanvasNodeId,
    pinned: Schema.Boolean,
  }),
  Schema.Struct({
    type: Schema.Literal("renameThread"),
    id: CanvasNodeId,
    title: TrimmedNonEmptyString,
  }),
  Schema.Struct({
    type: Schema.Literal("renameZettel"),
    id: CanvasNodeId,
    title: TrimmedNonEmptyString,
  }),
  Schema.Struct({
    type: Schema.Literal("tuckPrompt"),
    id: CanvasNodeId,
    target: Schema.NullOr(CanvasNodeId),
  }),
  Schema.Struct({ type: Schema.Literal("generateImage"), id: CanvasNodeId }),
  Schema.Struct({
    type: Schema.Literal("saveSketch"),
    id: CanvasNodeId,
    imageAttachmentId: ChatAttachmentId,
    imageName: Schema.String,
    imageMimeType: Schema.String,
    imageSketch: CanvasImageSketch,
  }),
  Schema.Struct({ type: Schema.Literal("restoreImage"), id: CanvasNodeId }),
  Schema.Struct({
    type: Schema.Literal("attachImage"),
    id: CanvasNodeId,
    imageAttachmentId: ChatAttachmentId,
    imageName: Schema.String,
    imageMimeType: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literal("attachFile"),
    id: CanvasNodeId,
    fileAttachmentId: ChatAttachmentId,
    fileName: Schema.String,
    fileMimeType: Schema.String,
    fileSizeBytes: Schema.Int,
  }),
]);
export type CanvasNodeEdit = typeof CanvasNodeEdit.Type;

const CanvasNewNode = Schema.Struct({
  id: CanvasNodeId,
  canvasId: CanvasId,
  kind: CanvasNodeKind,
  position: CanvasPosition,
  width: CanvasNode.fields.width,
  height: CanvasNode.fields.height,
  title: CanvasNode.fields.title,
  annotations: CanvasNode.fields.annotations,
  promptText: CanvasNode.fields.promptText,
  modelSelection: CanvasNode.fields.modelSelection,
  imageAspectRatio: CanvasNode.fields.imageAspectRatio,
  imageAttachmentId: CanvasNode.fields.imageAttachmentId,
  imageSketch: CanvasNode.fields.imageSketch,
  imageName: CanvasNode.fields.imageName,
  imageMimeType: CanvasNode.fields.imageMimeType,
  fileAttachmentId: CanvasNode.fields.fileAttachmentId,
  fileName: CanvasNode.fields.fileName,
  fileMimeType: CanvasNode.fields.fileMimeType,
  fileSizeBytes: CanvasNode.fields.fileSizeBytes,
  markdown: CanvasNode.fields.markdown,
  createdAt: Schema.String,
  updatedAt: Schema.String,
});

export const CanvasSaveGraphInput = Schema.Struct({
  settle: Schema.optionalKey(
    Schema.Struct({ nodeIds: Schema.Array(CanvasNodeId), settled: Schema.Boolean }),
  ),
  removeBriefEntryId: Schema.optionalKey(TrimmedNonEmptyString),
  canvasId: CanvasId,
  viewport: Schema.optionalKey(CanvasViewport),
  defaultModelSelection: Schema.optionalKey(ModelSelection),
  createNodes: Schema.optionalKey(Schema.Array(CanvasNewNode)),
  layout: Schema.optionalKey(Schema.Array(CanvasLayoutPatch)),
  edit: Schema.optionalKey(CanvasNodeEdit),
  deleteNodeIds: Schema.optionalKey(Schema.Array(CanvasNodeId)),
  upsertEdges: Schema.optionalKey(Schema.Array(CanvasEdge)),
  deleteEdgeIds: Schema.optionalKey(Schema.Array(CanvasEdgeId)),
});
export type CanvasSaveGraphInput = typeof CanvasSaveGraphInput.Type;

export const CanvasRunPromptResult = Schema.Struct({
  delta: CanvasDelta,
  dispatchMode: Schema.Literals(["FRESH_SCOPED_SESSION", "RESUME_HOT_SESSION"]),
  threadId: ThreadId,
  runId: RunId,
  targetNodeId: CanvasNodeId,
  edgeId: CanvasEdgeId,
});
export type CanvasRunPromptResult = typeof CanvasRunPromptResult.Type;

export const CanvasRunPromptInput = Schema.Struct({
  responsePosition: Schema.optionalKey(CanvasPosition),
  canvasId: CanvasId,
  promptNodeId: CanvasNodeId,
  promptText: Schema.optionalKey(Schema.String),
  modelSelection: ModelSelection,
  runtimeMode: Schema.optionalKey(RuntimeMode),
  interactionMode: Schema.optionalKey(ProviderInteractionMode),
  targetCodeBlock: Schema.optionalKey(CanvasCodeTarget),
});
export type CanvasRunPromptInput = typeof CanvasRunPromptInput.Type;

export const CanvasCancelRunInput = Schema.Struct({
  canvasId: CanvasId,
  nodeId: CanvasNodeId,
});
export type CanvasCancelRunInput = typeof CanvasCancelRunInput.Type;

export const CanvasCancelRunResult = Schema.Struct({
  stopped: Schema.Boolean,
});
export type CanvasCancelRunResult = typeof CanvasCancelRunResult.Type;

export const CanvasSteerRunInput = Schema.Struct({
  canvasId: CanvasId,
  nodeId: CanvasNodeId,
  promptText: TrimmedNonEmptyString,
});
export type CanvasSteerRunInput = typeof CanvasSteerRunInput.Type;

export const CanvasSteerRunResult = Schema.Struct({
  steered: Schema.Boolean,
  delivery: Schema.optionalKey(Schema.Literals(["steered", "restarted"])),
});
export type CanvasSteerRunResult = typeof CanvasSteerRunResult.Type;

export const CanvasRollbackDiffInput = Schema.Struct({
  canvasId: CanvasId,
  nodeId: CanvasNodeId,
  version: Schema.Int,
  codeBlockId: Schema.optionalKey(Schema.String),
});
export type CanvasRollbackDiffInput = typeof CanvasRollbackDiffInput.Type;

export const CanvasCollapseToZettelInput = Schema.Struct({
  canvasId: CanvasId,
  nodeIds: Schema.Array(CanvasNodeId),
  title: Schema.optionalKey(Schema.String),
});
export type CanvasCollapseToZettelInput = typeof CanvasCollapseToZettelInput.Type;

export const CanvasExpandZettelInput = Schema.Struct({
  canvasId: CanvasId,
  zettelNodeId: CanvasNodeId,
});
export type CanvasExpandZettelInput = typeof CanvasExpandZettelInput.Type;
