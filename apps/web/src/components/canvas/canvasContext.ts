import type { FilePathPosition } from "@t3tools/shared/fileLinks";
import type { ReviewCommentContext } from "~/reviewCommentContext";
import type {
  CanvasDiffVersionCheckpoint,
  CanvasEdge,
  CanvasNode,
  CanvasNodeId,
  CanvasRollbackDiffInput,
  CanvasSliceSelector,
  EnvironmentId,
  ModelSelection,
  ProjectId,
  ProviderInstanceId,
  ProviderOptionSelections,
} from "@t3tools/contracts";
import type { EffortDisplay, UnifiedSettings } from "@t3tools/contracts/settings";
import { expandSectionBlockIds, parsePerforatedMarkdown } from "@t3tools/shared/canvasMarkdown";
import type { Edge, Node, ResizeParams } from "@xyflow/react";
import { useGT } from "gt-react";
import { createContext, use } from "react";

import type { getAppModelOptionsForInstance } from "~/modelSelection";
import type { providerInstanceEntriesFor } from "~/providerInstances";

import type { CanvasSlice } from "./canvasGraph";

export type CanvasPromptMode = "image" | "continue";

export type FlowCanvasNode = Node<
  { card: CanvasNode; hasHeight: boolean; autoEdit?: boolean },
  CanvasNode["kind"]
>;
export type FlowCanvasEdge = Edge<{ edge: CanvasEdge }, "canvasArrow">;

export type CanvasResizeDirection = "horizontal" | "vertical" | "both";

export const CanvasContext = createContext<{
  briefCount: number;
  panelTargetId: CanvasNodeId | undefined;
  unreadNodeIds: ReadonlySet<CanvasNodeId>;
  markCardRead: (id: CanvasNodeId) => void;
  markCardUnread: (id: CanvasNodeId) => void;
  activateCard: (id: CanvasNodeId) => void;
  openWorkspaceFile: (target: FilePathPosition, options?: { readonly dock?: boolean }) => void;
  toggleFilesPanel: () => void;
  filesPanelOpen: boolean;
  openPanel: (
    kind: "browser" | "diff" | "file",
    card?: CanvasNode,
    version?: CanvasDiffVersionCheckpoint,
  ) => void;
  commentsFor: (source: CanvasNode) => readonly ReviewCommentContext[];
  comment: (source: CanvasNode, comment: ReviewCommentContext) => Promise<boolean>;
  removeComment: (source: CanvasNode, id: string) => void;
  environmentId: EnvironmentId;
  projectId: ProjectId;
  cwd: string | undefined;
  defaultModelSelection: ModelSelection | null;
  effortDisplay: EffortDisplay;
  sendShortcut: UnifiedSettings["sendShortcut"];
  richTextEnabled: boolean;
  showSkillsInSlashMenu: boolean;
  getRememberedModelOptions: (
    instanceId: ProviderInstanceId,
    model: string,
  ) => ProviderOptionSelections | undefined;
  instanceEntries: ReturnType<typeof providerInstanceEntriesFor>;
  modelOptionsByInstance: ReadonlyMap<
    ModelSelection["instanceId"],
    ReturnType<typeof getAppModelOptionsForInstance>
  >;
  canEdit: boolean;
  canRun: boolean;
  canCancelRun: boolean;
  canSteerRun: boolean;
  canUpload: boolean;
  canUploadFiles: boolean;
  annotateImage: (card: CanvasNode, pinId?: string) => void;
  capturePhoto: (target?: CanvasNode) => void;
  uploadImages: (
    files: readonly File[],
    position: CanvasNode["position"],
    target?: CanvasNode,
  ) => Promise<void>;
  uploadFiles: (
    files: readonly File[],
    position: CanvasNode["position"],
    target?: CanvasNode,
  ) => Promise<void>;
  generateImage: (card: CanvasNode) => Promise<boolean>;
  lastImageModel: ModelSelection | undefined;
  runningNodes: ReadonlySet<CanvasNodeId>;
  cancellingNodes: ReadonlySet<CanvasNodeId>;
  nodesById: ReadonlyMap<CanvasNodeId, CanvasNode>;
  incomingById: ReadonlyMap<CanvasNodeId, readonly CanvasEdge[]>;
  outgoingContextById: ReadonlyMap<CanvasNodeId, readonly CanvasEdge[]>;
  artifactEdgesById: ReadonlyMap<CanvasNodeId, readonly CanvasEdge[]>;
  outputsBySource: ReadonlyMap<CanvasNodeId, readonly CanvasEdge[]>;
  changesBySource: ReadonlyMap<CanvasNodeId, readonly CanvasEdge[]>;
  tuckedPromptsById: ReadonlyMap<CanvasNodeId, readonly CanvasNode[]>;
  canRollback: boolean;
  canExpandZettel: boolean;
  rollbackDiff: (input: Omit<CanvasRollbackDiffInput, "canvasId">) => Promise<boolean>;
  expandZettel: (id: CanvasNodeId) => Promise<boolean>;
  togglePin: (nodeId: CanvasNodeId, pinned: boolean) => Promise<boolean>;
  renameZettel: (id: CanvasNodeId, title: string) => Promise<boolean>;
  tuckPrompt: (edge: CanvasEdge) => Promise<boolean>;
  untuckPrompt: (id: CanvasNodeId) => Promise<boolean>;
  selectedSlices: readonly CanvasSlice[];
  selectSlice: (slice: CanvasSlice, toggle: boolean) => void;
  pullSlices: (slices: readonly CanvasSlice[], mode?: CanvasPromptMode) => Promise<boolean>;
  deleteNode: (nodeId: CanvasNodeId) => void;
  deleteEdge: (edge: CanvasEdge) => void;
  saveNote: (
    nodeId: CanvasNodeId,
    changes: Pick<CanvasNode, "title" | "markdown">,
  ) => Promise<boolean>;
  savePrompt: (
    nodeId: CanvasNodeId,
    changes: Pick<CanvasNode, "annotations" | "promptText" | "modelSelection" | "imageAspectRatio">,
  ) => Promise<boolean>;
  runPrompt: (
    nodeId: CanvasNodeId,
    promptText: string,
    selection: ModelSelection,
  ) => Promise<string | null>;
  cancelRun: (nodeId: CanvasNodeId) => Promise<boolean>;
  steerRun: (nodeId: CanvasNodeId, promptText: string) => Promise<boolean>;
  onNodeResizeStart: (nodeId: CanvasNodeId) => void;
  onNodeResize: (nodeId: CanvasNodeId) => void;
  onNodeResizeEnd: (
    nodeId: CanvasNodeId,
    direction: CanvasResizeDirection,
    params: ResizeParams,
    movesOrigin: boolean,
  ) => void;
  resetNodeHeight: (nodeId: CanvasNodeId) => Promise<boolean>;
} | null>(null);

export function useCanvas() {
  const context = use(CanvasContext);
  if (!context) throw new Error("Missing CanvasContext");
  return context;
}

export function useCanvasSelectorLabel() {
  const gt = useGT();
  return (selector: CanvasSliceSelector | undefined, source: CanvasNode | undefined) => {
    switch (selector?.kind) {
      case "markdown_blocks": {
        const blocks = source?.parsedBlocks ?? parsePerforatedMarkdown(source?.markdown ?? "");
        const expanded = new Set(
          selector.blockIds.flatMap((id) => {
            const ids = expandSectionBlockIds(blocks, id);
            return ids.length ? ids : [id];
          }),
        );
        const index = blocks.findIndex((block) => block.blockId === selector.blockIds[0]);
        const first = blocks[index];
        const sectionIds =
          first?.type === "heading" ? expandSectionBlockIds(blocks, first.blockId) : [];
        if (
          first &&
          sectionIds.length > 0 &&
          sectionIds.length === expanded.size &&
          sectionIds.every((id) => expanded.has(id))
        ) {
          const heading = first.markdown.replace(/^#+\s+/, "").trim();
          const count = sectionIds.length;
          return count === 1 ? `§ ${heading}` : gt`§ ${{ heading }} (${{ count }} blocks)`;
        }
        const count = expanded.size || selector.blockIds.length;
        if (source?.kind === "note" && count === 1 && first) {
          return gt`Block ${{ number: index + 1 }}`;
        }
        return count === 1 ? gt`1 block` : gt`${{ count }} blocks`;
      }
      case "diff_files": {
        const file = selector.filePaths.length === 1 ? selector.filePaths[0] : undefined;
        return file ? gt`Diff: ${{ file }}` : gt`${{ count: selector.filePaths.length }} files`;
      }
      case "diff_lines":
        return `${selector.filePath}:${selector.startLine}-${selector.endLine}`;
      default:
        if (source?.kind === "note") {
          const title = source.title || gt`Untitled note`;
          return gt`Note: ${{ title }}`;
        }
        if (source?.kind === "image" && source.imageName) {
          return gt`Image: ${{ name: source.imageName }}`;
        }
        return source?.kind === "file" && source.fileName
          ? gt`File: ${{ name: source.fileName }}`
          : gt`Whole card`;
    }
  };
}

export function canvasSliceKey(slice: CanvasSlice) {
  return JSON.stringify([slice.nodeId, slice.selector]);
}
