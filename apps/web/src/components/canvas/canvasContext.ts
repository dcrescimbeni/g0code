import type { FilePathPosition } from "@t3tools/shared/fileLinks";
import type { ReviewCommentContext } from "~/reviewCommentContext";
import type {
  CanvasAstBlockNode,
  CanvasDiffVersionCheckpoint,
  CanvasEdge,
  CanvasNode,
  CanvasNodeId,
  CanvasRollbackDiffInput,
  CanvasSliceSelector,
  DiscoveredLocalServer,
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
import type { CanvasRunningServer } from "./canvasServers";

export type CanvasPromptMode = "image" | "continue";

export type FlowCanvasNode = Node<
  { card: CanvasNode; hasHeight: boolean; autoEdit?: boolean },
  CanvasNode["kind"]
>;
export type FlowCanvasServerNode = Node<{ server: CanvasRunningServer }, "server">;
export type FlowCanvasBoardNode = FlowCanvasNode | FlowCanvasServerNode;
export type FlowCanvasEdge = Edge<{ edge?: CanvasEdge; live?: boolean }, "canvasArrow">;

export type CanvasResizeDirection = "horizontal" | "vertical" | "both";

export type HighlightedBlocks = {
  readonly nodeId: CanvasNodeId;
  readonly blockIds: ReadonlySet<string>;
};

export const CanvasContext = createContext<{
  highlightedBlocks: HighlightedBlocks | null;
  setHighlightedBlocks: (target: HighlightedBlocks | null) => void;
  panelTargetId: CanvasNodeId | undefined;
  unreadNodeIds: ReadonlySet<CanvasNodeId>;
  markCardRead: (id: CanvasNodeId) => void;
  markCardUnread: (id: CanvasNodeId) => void;
  activateCard: (id: CanvasNodeId) => void;
  openWorkspaceFile: (target: FilePathPosition, options?: { readonly dock?: boolean }) => void;
  toggleFilesPanel: () => void;
  filesPanelOpen: boolean;
  showFiles: boolean;
  showDiff: boolean;
  openPanel: (
    kind: "browser" | "diff" | "file",
    card?: CanvasNode,
    version?: CanvasDiffVersionCheckpoint,
  ) => void;
  openServerPreview: (server: DiscoveredLocalServer) => Promise<void>;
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
  rollbackDiff: (input: Omit<CanvasRollbackDiffInput, "canvasId">) => Promise<boolean>;
  togglePin: (nodeId: CanvasNodeId, pinned: boolean) => Promise<boolean>;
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

export function resolveCanvasBlocks(
  selector: Extract<CanvasSliceSelector, { kind: "markdown_blocks" }>,
  source: CanvasNode | undefined,
) {
  const all = source?.parsedBlocks ?? parsePerforatedMarkdown(source?.markdown ?? "");
  const blockIds = new Set(selector.blockIds);
  let sectionSize = 0;
  for (const block of all) {
    if (block.type !== "heading" || !selector.blockIds.includes(block.blockId)) continue;
    const ids = expandSectionBlockIds(all, block.blockId);
    if (!sectionSize) sectionSize = ids.length;
    for (const id of ids) blockIds.add(id);
  }
  const blocks = all.filter((block) => blockIds.has(block.blockId));
  return {
    blocks,
    blockIds,
    index: all.findIndex((block) => block === blocks[0]),
    section: sectionSize > 0 && sectionSize === blockIds.size,
    markdown: blocks.map((block) => block.markdown).join("\n\n"),
  };
}

export function canvasBlockSnippet(block: CanvasAstBlockNode, count: number, imageLabel: string) {
  let text = block.markdown;
  if (block.type === "image") {
    text = block.imageAlt?.trim() || imageLabel;
  } else if (block.type === "code") {
    const line = text
      .split(/\r?\n/)
      .find((value) => value.trim() && !/^\s*(?:`{3,}|~{3,})/.test(value));
    text = line && block.language ? `${block.language}: ${line.trim()}` : (line ?? "");
  } else {
    text = text.replaceAll(/^\s*(?:>\s*|#{1,6}\s+|[-*+]\s+|\d+[.)]\s+)+/gm, "");
  }
  text = text.replaceAll(/\s+/g, " ").trim();
  if (!text) return "";
  const snippet = text.length > 44 ? text.slice(0, 43).trimEnd() + "…" : text;
  return count > 1 ? `${snippet} (+${count - 1})` : snippet;
}

export function blockHighlightHandlers(
  setHighlightedBlocks: (target: HighlightedBlocks | null) => void,
  target: HighlightedBlocks | null,
) {
  if (!target) return {};
  const highlight = () => setHighlightedBlocks(target);
  const clear = () => setHighlightedBlocks(null);
  return { onMouseEnter: highlight, onFocus: highlight, onMouseLeave: clear, onBlur: clear };
}

export function useCanvasSelectorLabel() {
  const gt = useGT();
  return (
    selector: CanvasSliceSelector | undefined,
    source: CanvasNode | undefined,
    resolved?: ReturnType<typeof resolveCanvasBlocks>,
  ) => {
    switch (selector?.kind) {
      case "markdown_blocks": {
        const { blocks, blockIds, section, index } =
          resolved ?? resolveCanvasBlocks(selector, source);
        const first = blocks[0];
        const count = blockIds.size;
        if (first && section) {
          const heading = first.markdown.replace(/^#+\s+/, "").trim();
          return count === 1 ? `§ ${heading}` : gt`§ ${{ heading }} (${{ count }} blocks)`;
        }
        if (first) {
          const snippet = canvasBlockSnippet(first, count, gt`Image`);
          if (snippet) return snippet;
          if (count === 1) return gt`Block ${{ number: index + 1 }}`;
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
