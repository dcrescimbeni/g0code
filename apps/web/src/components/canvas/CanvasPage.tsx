import { MarkdownFileRequestContext } from "../ChatMarkdown";
import {
  fileBasename,
  resolveWorkspaceFilePath,
  workspaceRelativeFilePath,
} from "@t3tools/shared/path";
import { extractInlineCodeSpans, inlineCodeFilePathCandidate } from "@t3tools/shared/markdownLinks";
import {
  clearActiveProjectTargetOverride,
  setActiveProjectTargetOverride,
  type ActiveProjectTarget,
} from "~/hooks/useActiveProjectTarget";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { type FilePathPosition, splitFilePathPosition } from "@t3tools/shared/fileLinks";
import { useDiffPanelStore } from "~/diffPanelStore";
import type { ReviewCommentContext } from "~/reviewCommentContext";
import type { ReviewCommentTarget } from "../diffs/AnnotatableCodeView";
import {
  previewAnnotationContextRecord,
  reviewCommentContextId,
} from "~/lib/composerContextRecords";
import { PreviewPanelShell } from "../preview/PreviewPanelShell";
import { openPreviewSession } from "../preview/openPreviewSession";
import type { PreviewMiniPlayerObstacles } from "../preview/previewMiniPlayerLayout";
import { ThreadPreviewMiniPlayerHost } from "../preview/ThreadPreviewMiniPlayerHost";
import { usePreviewSession } from "../preview/usePreviewSession";
import { CanvasPanelButtons } from "./CanvasPanelButtons";
import {
  CanvasSelectionToolbar,
  type CanvasPassageSelection,
  type CanvasSelectionToolbarHandle,
} from "./CanvasSelectionToolbar";
import { canvasReviewAnnotation, canvasReviewComments } from "./canvasAnnotations";
import { ImportSessionDialog } from "./ImportSessionDialog";
import { CanvasImageAnnotatorDialog } from "./CanvasImageAnnotatorDialog";
import { CameraCaptureDialog } from "./CameraCaptureDialog";
import { tidyCanvas } from "./canvasTidy";
import { useUiStateStore } from "~/uiStateStore";
import {
  canTrackCanvasNodeUnread,
  canvasBoardKey,
  canvasNodeKey,
  isCanvasNodeUnread,
  isCanvasNodeUnreadFailure,
  rewindSeenTimestamp,
} from "./canvasUnread";
import { CanvasSidebar } from "./CanvasSidebar";
import { CanvasThreadFocusOverlay } from "./CanvasThreadFocusOverlay";
import { deriveCanvasThreads, type CanvasAttention, type CanvasThread } from "./canvasThreads";
import { applyCanvasDelta } from "@t3tools/client-runtime/state/canvas";
import {
  bestCanvasHandles,
  diffThreadId,
  CARD_WIDTH,
  isCanvasHandleSide,
  isCanvasNodeVisible,
  placeCanvasCard,
  placeCanvasChild,
} from "@t3tools/shared/canvasGraph";
import { useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import {
  AuthPreviewOperateScope,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
  ThreadId,
  type CanvasAnnotation,
  type CanvasDiffVersionCheckpoint,
  type PreviewAnnotationPayload,
  type ScopedThreadRef,
  type CanvasEdge,
  type CanvasId,
  type CanvasNode,
  type CanvasNodeId,
  type CanvasRollbackDiffInput,
  type CanvasSaveGraphInput,
  type CanvasNodeEdit,
  type CanvasLayoutPatch,
  type CanvasSnapshot,
  type CanvasDelta,
  type CanvasViewport,
  type DiscoveredLocalServer,
  type EnvironmentId,
  type ModelSelection,
  type ProviderInstanceId,
  type ProviderOptionSelections,
  type RunId,
  type UploadChatAttachment,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { Link } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import {
  Background,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  ViewportPortal,
  SelectionMode,
  useReactFlow,
  useReactFlowStoreApi,
  type EdgeTypes,
  type NodeTypes,
  type OnNodesChange,
  type ReactFlowProps,
  type ResizeParams,
} from "@xyflow/react";
import { Atom, AsyncResult } from "effect/reactivity";
import * as Option from "effect/Option";
import { T, part, plural, useGT, useMessages } from "gt-react";
import {
  ImportIcon,
  ArrowRightToLineIcon,
  CameraIcon,
  HandIcon,
  LayoutGridIcon,
  ImagePlusIcon,
  Maximize2Icon,
  MaximizeIcon,
  MousePointer2Icon,
  PanelRightIcon,
  PaperclipIcon,
  PlusIcon,
  StickyNoteIcon,
  XIcon,
} from "lucide-react";
import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent,
} from "react";

import {
  classifyComposerAttachmentFile,
  environmentFileAttachmentBytes,
  normalizeComposerImageFileMimeType,
} from "~/components/chat/composerAttachmentFiles";
import { AttachmentFilePreview } from "~/components/files/AttachmentFilePreview";
import { Button } from "~/components/ui/button";
import { SidebarInset, useSidebar } from "~/components/ui/sidebar";
import { toastManager } from "~/components/ui/toast";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { type ComposerImageAttachment, useComposerDraftStore } from "~/composerDraftStore";
import { isElectron } from "~/env";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import { observeResize } from "~/lib/observeResize";
import { useStableCallback } from "~/hooks/useStableCallback";
import { isRichTextBoldShortcut, isSidebarToggleShortcut } from "~/keybindings";
import { prepareImageForAttachment, readFileAsDataUrl } from "~/lib/imageCompression";
import { cn, newMessageId } from "~/lib/utils";
import { getAppModelOptionsForInstance } from "~/modelSelection";
import {
  previewMiniPlayerSourceKey,
  selectThreadPreviewMiniPlayer,
  usePreviewMiniPlayerStore,
  type PreviewMiniPlayerSize,
  type PreviewMiniPlayerSource,
  type PreviewMiniPlayerState,
} from "~/previewMiniPlayerStore";
import { previewRuntimeFor } from "~/browser/previewRuntime";
import { resolveDiscoveredServerUrl } from "~/browser/browserTargetResolver";
import { recordVisitForThread } from "~/browserHistoryStore";
import { useDiscoveredPortsState } from "~/portDiscoveryState";
import { previewEnvironment } from "~/state/preview";
import { setActivePreviewTab } from "~/previewStateStore";
import { providerInstanceEntriesFor } from "~/providerInstances";
import { attachmentEnvironment } from "~/state/attachments";
import { canvasEnvironment, persistCanvasAttachments } from "~/state/canvas";
import { environmentProjects } from "~/state/projects";
import {
  EMPTY_SERVER_PROVIDERS,
  primaryServerKeybindingsAtom,
  serverEnvironment,
} from "~/state/server";
import { environmentThreadShells } from "~/state/threads";
import { useEnvironmentScope, usePreparedConnection } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";

import {
  CanvasContext,
  canvasSliceKey,
  type HighlightedBlocks,
  type CanvasPromptMode,
  type CanvasResizeDirection,
  type FlowCanvasBoardNode,
  type FlowCanvasEdge,
  type FlowCanvasNode,
  type FlowCanvasServerNode,
} from "./canvasContext";
import {
  annotationDraft,
  bundleCanvasSlices,
  canSupplyCanvasContext,
  canvasEdgeHandles,
  CANVAS_SLICE_DRAG_TYPE,
  centeredCardPosition,
  DEFAULT_PROMPT_HEIGHT,
  makeCanvasNode,
  makeContextEdge,
  placeCanvasGroupPrompt,
  promptPositionAtDrop,
  wholeCard,
  type CanvasSlice,
} from "./canvasGraph";
import { snapCard, type SnapGuide } from "./canvasSnap";
import { deletePendingCanvasFileUpload, uploadCanvasFile } from "./canvasFileUpload";
import { attachCanvasWheelRouting } from "./canvasWheel";
import { CanvasArrowEdge } from "./edges/CanvasArrowEdge";
import { DiffNode } from "./nodes/DiffNode";
import { FileNode } from "./nodes/FileNode";
import { ImageNode } from "./nodes/ImageNode";
import {
  deriveCanvasRunningServers,
  placeCanvasRunningServers,
  SERVER_CARD_HEIGHT,
  SERVER_CARD_WIDTH,
} from "./canvasServers";
import { NoteNode } from "./nodes/NoteNode";
import { PromptNode } from "./nodes/PromptNode";
import { ResponseNode } from "./nodes/ResponseNode";
import { ServerNode } from "./nodes/ServerNode";
import { useCanvasBoardActions } from "./useCanvasBoardActions";
import "./canvas.css";

type WorkspaceFile = Omit<FilePathPosition, "path"> & {
  kind: "workspaceFile";
  path: string | null;
  explorerOpen?: boolean;
  revealRequestId: number;
  folderTrail?: string;
};

function collectCanvasReferencedPaths(
  snapshot: CanvasSnapshot,
  workspaceRoot: string,
): ReadonlySet<string> {
  const paths = new Set<string>();
  const add = (raw: string, requireSlash = false) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    const { path } = splitFilePathPosition(trimmed);
    const relative = workspaceRelativeFilePath(
      resolveWorkspaceFilePath(path, workspaceRoot),
      workspaceRoot,
    );
    if (!relative || relative === "." || relative.startsWith("../")) return;
    if (requireSlash && !relative.includes("/")) return;
    paths.add(relative);
  };
  for (const node of snapshot.nodes) {
    if (!isCanvasNodeVisible(node)) continue;
    for (const version of node.diffVersions ?? []) {
      for (const file of version.filesChanged) add(file.path);
    }
    for (const block of node.parsedBlocks ?? []) {
      for (const file of block.referencedFiles ?? []) add(file);
      for (const span of extractInlineCodeSpans(block.markdown)) {
        const candidate = inlineCodeFilePathCandidate(span);
        if (candidate) add(candidate, true);
      }
    }
    if (!node.parsedBlocks && node.markdown) {
      for (const span of extractInlineCodeSpans(node.markdown)) {
        const candidate = inlineCodeFilePathCandidate(span);
        if (candidate) add(candidate, true);
      }
    }
  }
  for (const edge of snapshot.edges) {
    for (const file of edge.toolSummary?.filesRead ?? []) add(file);
    for (const file of edge.toolSummary?.filesEdited ?? []) add(file);
  }
  return paths;
}
const FilePreviewPanel = lazy(() => import("../files/FilePreviewPanel"));
const DiffPanel = lazy(() => import("../DiffPanel"));
const PreviewPanel = lazy(async () => ({
  default: (await import("../preview/PreviewPanel")).PreviewPanel,
}));

function CanvasPreviewMiniPlayer({
  threadRef,
  miniPlayer,
  surfaceElement,
  toolbarElement,
  onOpenInPanel,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly miniPlayer: PreviewMiniPlayerState;
  readonly surfaceElement: HTMLDivElement | null;
  readonly toolbarElement: HTMLDivElement | null;
  readonly onOpenInPanel: (source: PreviewMiniPlayerSource) => void;
}) {
  usePreviewSession(threadRef);
  const [layout, setLayout] = useState<{
    readonly container: PreviewMiniPlayerSize;
    readonly obstacles: PreviewMiniPlayerObstacles;
  } | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the canvas surface and top toolbar to position the floating preview
  useLayoutEffect(() => {
    if (!surfaceElement) return;
    const measure = () => {
      const surfaceRect = surfaceElement.getBoundingClientRect();
      const container = {
        width: Math.round(surfaceRect.width),
        height: Math.round(surfaceRect.height),
      };
      let detailsCard: PreviewMiniPlayerObstacles["detailsCard"] = null;
      if (toolbarElement) {
        const toolbarRect = toolbarElement.getBoundingClientRect();
        if (toolbarRect.width > 0 && toolbarRect.height > 0) {
          detailsCard = {
            left: Math.round(toolbarRect.left - surfaceRect.left),
            right: Math.round(toolbarRect.right - surfaceRect.left),
            bottom: Math.round(toolbarRect.bottom - surfaceRect.top),
          };
        }
      }
      setLayout((previous) => {
        if (
          previous &&
          previous.container.width === container.width &&
          previous.container.height === container.height &&
          previous.obstacles.detailsCard?.left === detailsCard?.left &&
          previous.obstacles.detailsCard?.right === detailsCard?.right &&
          previous.obstacles.detailsCard?.bottom === detailsCard?.bottom
        ) {
          return previous;
        }
        return { container, obstacles: { composer: null, detailsCard } };
      });
    };
    measure();
    const observed: Element[] = [surfaceElement];
    if (toolbarElement) observed.push(toolbarElement);
    return observeResize(observed, measure);
  }, [surfaceElement, toolbarElement]);

  if (!layout || layout.container.width <= 0 || layout.container.height <= 0) return null;
  return (
    <ThreadPreviewMiniPlayerHost
      threadRef={threadRef}
      miniPlayer={miniPlayer}
      container={layout.container}
      obstacles={layout.obstacles}
      onOpenInPanel={onOpenInPanel}
    />
  );
}

const NODE_TYPES = {
  prompt: PromptNode,
  note: NoteNode,
  image: ImageNode,
  file: FileNode,
  response: ResponseNode,
  diff: DiffNode,
  server: ServerNode,
} satisfies NodeTypes;
const EDGE_TYPES = { canvasArrow: CanvasArrowEdge } satisfies EdgeTypes;
const DELETE_KEYS = ["Backspace", "Delete"];
const CONTEXT_MARKER = { type: MarkerType.Arrow, width: 28, height: 28, color: "context-stroke" };
const OUTPUT_MARKER = {
  type: MarkerType.ArrowClosed,
  width: 18,
  height: 18,
  color: "context-stroke",
};
const HIDDEN_ATTRIBUTION = { hideAttribution: true };
const LAYOUT_SAVE_DELAY = 160;
const VIEWPORT_SAVE_DELAY = 500;
const STOP_PENDING_MAX_MS = 10_000;

type Position = CanvasNode["position"];
type LayoutPatch = Omit<CanvasLayoutPatch, "id">;
type NodeView = Pick<FlowCanvasBoardNode, "selected" | "measured" | "dragging" | "resizing"> & {
  position?: Position;
  width?: number;
  height?: number;
};
type CanvasFlowProps = ReactFlowProps<FlowCanvasBoardNode, FlowCanvasEdge>;

function modelOptionMemoryKey(instanceId: ProviderInstanceId, model: string) {
  return `${instanceId}\0${model}`;
}

function isImage(file: File) {
  return classifyComposerAttachmentFile(file) === "image";
}

async function prepareImage(file: File): Promise<UploadChatAttachment | null> {
  const prepared = await prepareImageForAttachment(
    normalizeComposerImageFileMimeType(file),
    PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
  );
  return prepared.ok ? imageUpload(prepared.file) : null;
}

async function imageUpload(image: File): Promise<UploadChatAttachment | null> {
  if (image.size > PROVIDER_SEND_TURN_MAX_IMAGE_BYTES) return null;
  const dataUrl = await readFileAsDataUrl(image).catch(() => null);
  return dataUrl
    ? {
        type: "image",
        name: image.name,
        mimeType: image.type,
        sizeBytes: image.size,
        dataUrl,
      }
    : null;
}

const canvasAttentionAtom = Atom.family((key: string) => {
  const [environmentId, running] = JSON.parse(key) as [EnvironmentId, [CanvasNodeId, ThreadId][]];
  return Atom.make((get) => {
    const attention = new Map<CanvasNodeId, CanvasAttention>();
    for (const [nodeId, threadId] of running) {
      const shell = get(
        environmentThreadShells.quietThreadShellAtom(scopeThreadRef(environmentId, threadId)),
      );
      if (shell?.hasPendingApprovals || shell?.pendingSubagentRequest === "approval") {
        attention.set(nodeId, "approval");
      } else if (shell?.hasPendingUserInput || shell?.pendingSubagentRequest === "user_input") {
        attention.set(nodeId, "user_input");
      }
    }
    return attention;
  });
});

export function CanvasPage({
  environmentId,
  canvasId,
}: {
  environmentId: EnvironmentId;
  canvasId: CanvasId;
}) {
  const fileRequestIdRef = useRef(0);
  const board = useAtomValue(canvasEnvironment.board({ environmentId, input: { canvasId } }));
  const event = AsyncResult.getOrElse(board, () => null);
  return (
    <SidebarInset className="h-dvh min-w-0 overflow-hidden">
      {event?.type === "snapshot" ? (
        <ReactFlowProvider key={JSON.stringify([environmentId, canvasId])}>
          <MarkdownFileRequestContext value={fileRequestIdRef}>
            <CanvasSurface
              environmentId={environmentId}
              streamed={event.snapshot}
              focus={event.focus}
              fileRequestIdRef={fileRequestIdRef}
            />
          </MarkdownFileRequestContext>
        </ReactFlowProvider>
      ) : (
        <>
          <WorkspacePageHeader electron={isElectron}>
            <Button size="sm" variant="ghost-muted" render={<Link to="/canvases" />}>
              <LayoutGridIcon />
              <T>All canvases</T>
            </Button>
          </WorkspacePageHeader>
          <div className="m-auto px-4 text-sm text-muted-foreground" role="status">
            {event?.type === "deleted" ? (
              <T>This canvas was deleted</T>
            ) : AsyncResult.isFailure(board) ? (
              <T>Could not open canvas</T>
            ) : (
              <T>Loading canvas…</T>
            )}
          </div>
        </>
      )}
    </SidebarInset>
  );
}

function CanvasSurface({
  environmentId,
  streamed,
  focus,
  fileRequestIdRef,
}: {
  fileRequestIdRef: React.RefObject<number>;
  environmentId: EnvironmentId;
  streamed: CanvasSnapshot;
  focus: { readonly nodeIds: readonly CanvasNodeId[]; readonly focusId: string } | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const flow = useReactFlow<FlowCanvasBoardNode, FlowCanvasEdge>();
  const { optionsStore } = useReactFlowStoreApi<FlowCanvasBoardNode, FlowCanvasEdge>();
  const lastFocus = useRef<string | undefined>(undefined);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Reposition the React Flow viewport once per server focus request.
  useEffect(() => {
    if (!focus || lastFocus.current === focus.focusId) return;
    lastFocus.current = focus.focusId;
    const duration = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ? 0 : 320;
    const nodes = focus.nodeIds.map((id) => ({ id }));
    const frame = requestAnimationFrame(() => {
      void flow.fitView({ nodes, padding: 0.2, maxZoom: 1, duration }).then((fitted) => {
        if (fitted || lastFocus.current !== focus.focusId) return;
        const target = streamed.nodes.find((node) => node.id === focus.nodeIds[0]);
        if (target)
          void flow.setCenter(
            target.position.x + (target.width ?? CARD_WIDTH) / 2,
            target.position.y + (target.height ?? 250) / 2,
            { zoom: 0.85, duration },
          );
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [flow, focus, streamed]);
  const [narrowSurface, setNarrowSurface] = useState(false);
  const compactSidebar = useSidebar().isMobile || narrowSurface;
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const [desktopSidebarOpen, setDesktopSidebarOpen] = useLocalStorage(
    "t3code:canvas-sidebar-open",
    true,
    Schema.Boolean,
  );
  const [compactSidebarOpen, setCompactSidebarOpen] = useState(false);
  const sidebarOpen = compactSidebar ? compactSidebarOpen : desktopSidebarOpen;
  const overlaySidebar = sidebarOpen && compactSidebar;
  const outlineRight = 292;
  const outlineInset = sidebarOpen && !compactSidebar ? outlineRight : 0;
  const setSidebarOpen = useStableCallback((next: boolean) => {
    if (compactSidebar) setCompactSidebarOpen(next);
    else setDesktopSidebarOpen(next);
  });
  const [highlightedBlocks, setHighlightedBlocks] = useState<HighlightedBlocks | null>(null);
  const [hoveredThreadId, setHoveredThreadId] = useState<CanvasNodeId>();
  const [selectedThreadId, setSelectedThreadId] = useState<CanvasNodeId>();
  const [mode, setMode] = useState<"select" | "pan">(() =>
    window.matchMedia?.("(pointer: coarse)")?.matches ? "pan" : "select",
  );
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [shiftHeld, setShiftHeld] = useState(false);
  const effectiveMode = spaceHeld ? "pan" : mode;
  const selectLabel = gt({ context: "Canvas selection tool" })`Select (V)`;
  const panLabel = gt({ context: "Canvas hand tool" })`Pan (H)`;
  const surface = useRef<HTMLDivElement>(null);
  const [surfaceElement, setSurfaceElement] = useState<HTMLDivElement | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Docked panels resize the board independently of the window.
  useEffect(() => {
    if (!surfaceElement) return;
    return observeResize(surfaceElement, ([entry]) => {
      if (entry) setNarrowSurface(entry.contentRect.width < 768);
    });
  }, [surfaceElement]);
  const selectionToolbarRef = useRef<CanvasSelectionToolbarHandle | null>(null);
  const queuedLayout = useRef(new Map<CanvasNodeId, LayoutPatch>());
  const layoutTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pendingViewport = useRef<CanvasViewport | undefined>(undefined);
  const viewportTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const resizingNodes = useRef(new Map<CanvasNodeId, boolean>());
  const rememberedModelOptions = useRef(new Map<string, ProviderOptionSelections>());
  const promptSaves = useRef(new Map<CanvasNodeId, Promise<boolean>>());
  const cancelTimers = useRef(new Map<RunId, ReturnType<typeof setTimeout>>());
  const pendingAnnotations = useRef(new Map<CanvasNodeId, readonly CanvasAnnotation[]>());
  const reconnectingEdgeRef = useRef<CanvasEdge | null>(null);
  const [reconnectingKind, setReconnectingKind] = useState<CanvasEdge["edgeKind"] | null>(null);
  const stickyActiveProvider = useComposerDraftStore((store) => store.stickyActiveProvider);
  const stickyModelSelectionByProvider = useComposerDraftStore(
    (store) => store.stickyModelSelectionByProvider,
  );
  const [targetId, setTargetId] = useState<CanvasNodeId>();
  const [committed, setCommitted] = useState<CanvasSnapshot>();
  const [nodeViews, setNodeViews] = useState<ReadonlyMap<string, NodeView>>(() => new Map());
  const [selectedEdges, setSelectedEdges] = useState<ReadonlySet<string>>(() => new Set());
  const [slices, setSlices] = useState<
    readonly (CanvasSlice & { noteBody?: string; diffVersion?: number })[]
  >([]);
  const [newEditorId, setNewEditorId] = useState<CanvasNodeId>();
  const [annotating, setAnnotating] = useState<{ card: CanvasNode; pinId?: string | undefined }>();
  const [camera, setCamera] = useState<{ target?: CanvasNode } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [cancellingRunIds, setCancellingRunIds] = useState<ReadonlySet<RunId>>(() => new Set());
  const snapshot = committed && committed.revision > streamed.revision ? committed : streamed;
  const { board } = snapshot;
  const boardKey = canvasBoardKey(environmentId, board.id);
  const completedAt = board.lastRunCompletedAt;
  const observed = useRef<{ key: string; at: string } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Only acknowledge board completions while the document is visible.
  useEffect(() => {
    if (!completedAt) return;
    const visit = () => {
      if (document.visibilityState !== "visible") return;
      if (
        observed.current?.key === boardKey &&
        Date.parse(observed.current.at) >= Date.parse(completedAt)
      )
        return;
      observed.current = { key: boardKey, at: completedAt };
      useUiStateStore.getState().markCanvasBoardSeen(boardKey, completedAt);
    };
    visit();
    document.addEventListener("visibilitychange", visit);
    return () => document.removeEventListener("visibilitychange", visit);
  }, [boardKey, completedAt]);
  const seenNodes = useUiStateStore((state) => state.canvasNodeSeenAtByKey);
  const nodeKey = (id: CanvasNodeId) => canvasNodeKey(environmentId, board.id, id);
  const unreadNodeIds = new Set<CanvasNodeId>();
  const unreadFailedNodeIds = new Set<CanvasNodeId>();
  for (const node of snapshot.nodes) {
    if (!canTrackCanvasNodeUnread(node)) continue;
    const seenAt = seenNodes[nodeKey(node.id)];
    if (isCanvasNodeUnread(node, seenAt)) unreadNodeIds.add(node.id);
    if (isCanvasNodeUnreadFailure(node, seenAt)) unreadFailedNodeIds.add(node.id);
  }
  const project = useAtomValue(
    environmentProjects.projectAtom(scopeProjectRef(environmentId, board.projectId)),
  );
  const settings = useEnvironmentSettings(environmentId);
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const projectSettings = resolveProjectSettings(settings, board.projectId, project).settings;
  const instanceEntries = providerInstanceEntriesFor(providers, settings, board.projectId);
  const modelOptionsByInstance = new Map(
    instanceEntries.map((entry) => [
      entry.instanceId,
      getAppModelOptionsForInstance(settings, entry, null),
    ]),
  );
  const configured = projectSettings.defaultModelSelection;
  const stickySelection = stickyActiveProvider
    ? stickyModelSelectionByProvider[stickyActiveProvider]
    : undefined;
  const isAvailableSelection = (
    candidate: ModelSelection | null | undefined,
  ): candidate is ModelSelection =>
    Boolean(
      candidate &&
      instanceEntries.some(
        (entry) => entry.instanceId === candidate.instanceId && entry.enabled && entry.isAvailable,
      ),
    );
  const fallbackEntry =
    instanceEntries.find(
      (entry) =>
        (entry.driverKind === "replay" || entry.instanceId === "devReplay") &&
        entry.enabled &&
        entry.isAvailable &&
        modelOptionsByInstance.get(entry.instanceId)?.length,
    ) ??
    instanceEntries.find(
      (entry) =>
        entry.enabled && entry.isAvailable && modelOptionsByInstance.get(entry.instanceId)?.length,
    );
  const fallbackModel = fallbackEntry
    ? modelOptionsByInstance.get(fallbackEntry.instanceId)?.[0]
    : undefined;
  const defaultModelSelection = isAvailableSelection(board.defaultModelSelection)
    ? board.defaultModelSelection
    : isAvailableSelection(configured)
      ? configured
      : isAvailableSelection(stickySelection)
        ? stickySelection
        : fallbackEntry && fallbackModel
          ? { instanceId: fallbackEntry.instanceId, model: fallbackModel.slug }
          : null;
  const lastImageModel = snapshot.nodes
    .filter((node) => node.kind === "prompt" && node.imageAspectRatio && node.modelSelection)
    .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]?.modelSelection;
  const [importOpen, setImportOpen] = useState(false);
  const canImport = useAtomValue(canvasEnvironment.importSession.permissionAtom(environmentId));
  const canEdit = useAtomValue(canvasEnvironment.saveGraph.permissionAtom(environmentId));
  const canRun = useAtomValue(canvasEnvironment.runPrompt.permissionAtom(environmentId));
  const canCancelRun = useAtomValue(canvasEnvironment.cancelRun.permissionAtom(environmentId));
  const canSteerRun = useAtomValue(canvasEnvironment.steerRun.permissionAtom(environmentId));
  const canUpload = useAtomValue(persistCanvasAttachments.permissionAtom(environmentId));
  const canMintFileUpload = useAtomValue(
    attachmentEnvironment.createUploadUrl.permissionAtom(environmentId),
  );
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const isScratchCanvas =
    project !== null && isScratchProject(project, serverConfig?.scratchWorkspaceRoot);
  const showProjectTools = project !== null && serverConfig !== null && !isScratchCanvas;
  const projectWorkspaceRoot = showProjectTools ? project.workspaceRoot : undefined;
  const preparedConnection = usePreparedConnection(environmentId);
  const maxFileAttachmentBytes = environmentFileAttachmentBytes(
    serverConfig,
    Option.getOrNull(preparedConnection),
  );
  const canUploadFiles = canMintFileUpload && maxFileAttachmentBytes !== null;
  const canRollback = useAtomValue(canvasEnvironment.rollbackDiff.permissionAtom(environmentId));
  const rollbackDiffCommand = useAtomCommand(canvasEnvironment.rollbackDiff);
  const saveGraph = useAtomCommand(canvasEnvironment.saveGraph);
  const dispatch = useAtomCommand(canvasEnvironment.runPrompt);
  const cancelRunCommand = useAtomCommand(canvasEnvironment.cancelRun);
  const steerRunCommand = useAtomCommand(canvasEnvironment.steerRun);
  const persistAttachments = useAtomCommand(persistCanvasAttachments);
  const openPreview = useAtomCommand(previewEnvironment.open, { reportFailure: false });
  const discoveredServers = useDiscoveredPortsState(environmentId).servers;
  const actions = useCanvasBoardActions(environmentId, board);

  const nodesById = new Map(snapshot.nodes.map((node) => [node.id, node]));
  const visibleCards = snapshot.nodes.filter(isCanvasNodeVisible);
  const [initialViewport] = useState(() => {
    if (board.viewport) return board.viewport;
    const first = visibleCards[0];
    if (visibleCards.length !== 1 || first?.kind !== "prompt" || compactSidebar) {
      return { x: 0, y: 0, zoom: 1 };
    }
    const width = first.width ?? CARD_WIDTH;
    const zoom = Math.min(1, (window.innerWidth - outlineRight - 48) / width);
    const left = Math.max(outlineRight + 24, (window.innerWidth + outlineInset - width * zoom) / 2);
    return {
      x: left - first.position.x * zoom,
      y: (window.innerHeight - 80) / 2 - (first.position.y + DEFAULT_PROMPT_HEIGHT / 2) * zoom,
      zoom,
    };
  });
  const visibleIds = new Set(visibleCards.map(({ id }) => id));
  const runningServers = deriveCanvasRunningServers(snapshot, discoveredServers);
  const liveServerIds = new Set(runningServers.map(({ id }) => id));
  // A save can acknowledge a revision before the stream delivers the preceding progress delta.
  const [layoutResults, setLayoutResults] = useState<
    { revision: number; layout: CanvasLayoutPatch[] }[]
  >([]);
  const applied = layoutResults.filter(({ revision }) => revision <= snapshot.revision);
  const hidden = [...nodeViews.keys()].filter(
    (id) => !visibleIds.has(id as CanvasNodeId) && !liveServerIds.has(id),
  );
  if (applied.length || hidden.length) {
    const next = new Map(nodeViews);
    for (const id of hidden) next.delete(id);
    for (const { layout } of applied) {
      for (const patch of layout) {
        const view = next.get(patch.id);
        if (!view) continue;
        const updated = { ...view };
        if (patch.position === view.position) delete updated.position;
        if (patch.width === view.width) delete updated.width;
        if (patch.height === view.height) delete updated.height;
        next.set(patch.id, updated);
      }
    }
    setNodeViews(next);
    if (applied.length)
      setLayoutResults(layoutResults.filter(({ revision }) => revision > snapshot.revision));
  }
  const incomingById = new Map<CanvasNodeId, CanvasEdge[]>();
  const outgoingContextById = new Map<CanvasNodeId, CanvasEdge[]>();
  const artifactEdgesById = new Map<CanvasNodeId, CanvasEdge[]>();
  const outputsBySource = new Map<CanvasNodeId, CanvasEdge[]>();
  const changesBySource = new Map<CanvasNodeId, CanvasEdge[]>();
  const tuckedPromptsById = new Map<CanvasNodeId, CanvasNode[]>();
  for (const node of snapshot.nodes) {
    if (node.kind !== "prompt" || !node.tuckedIntoNodeId) continue;
    const prompts = tuckedPromptsById.get(node.tuckedIntoNodeId) ?? [];
    prompts.push(node);
    tuckedPromptsById.set(node.tuckedIntoNodeId, prompts);
  }
  const addEdge = (index: Map<CanvasNodeId, CanvasEdge[]>, id: CanvasNodeId, edge: CanvasEdge) => {
    const entries = index.get(id);
    if (entries) entries.push(edge);
    else index.set(id, [edge]);
  };
  const runningNodes = new Set<CanvasNodeId>();
  const cancellingNodes = new Set<CanvasNodeId>();
  for (const edge of snapshot.edges) {
    if (edge.toolSummary?.status === "running") {
      runningNodes.add(edge.sourceNodeId);
      runningNodes.add(edge.targetNodeId);
      if (edge.toolSummary.runId && cancellingRunIds.has(edge.toolSummary.runId)) {
        cancellingNodes.add(edge.sourceNodeId);
        cancellingNodes.add(edge.targetNodeId);
      }
    }
    if (edge.edgeKind === "context") {
      if (visibleIds.has(edge.sourceNodeId)) addEdge(incomingById, edge.targetNodeId, edge);
      addEdge(outgoingContextById, edge.sourceNodeId, edge);
    } else {
      addEdge(artifactEdgesById, edge.targetNodeId, edge);
      addEdge(outputsBySource, edge.sourceNodeId, edge);
      if (edge.edgeKind === "changes") addEdge(changesBySource, edge.sourceNodeId, edge);
    }
  }
  const selectedSlices = slices.filter(
    ({ nodeId, noteBody, diffVersion }) =>
      visibleIds.has(nodeId) &&
      (noteBody === undefined || noteBody === nodesById.get(nodeId)?.markdown) &&
      (diffVersion === undefined || diffVersion === nodesById.get(nodeId)?.activeDiffVersion),
  );
  const selectedCards = visibleCards.filter(({ id }) => nodeViews.get(id)?.selected);
  const selectedCanvasNodeIds = new Set(selectedCards.map(({ id }) => id));
  const tidyLabel = selectedCards.length >= 2 ? gt`Tidy selection` : gt`Tidy`;
  const contextCards = selectedCards.filter(canSupplyCanvasContext);
  const prompts = selectedCards.filter((card) => card.kind === "prompt").length;
  const placeholders = selectedCards.length - contextCards.length - prompts;

  const cardNodes: FlowCanvasNode[] = visibleCards.map((card) => ({
    id: card.id,
    type: card.kind,
    // React Flow hides unmeasured cards, so their editors cannot take focus yet.
    data: {
      card,
      // React Flow also passes measured heights to node components, even on auto-sized cards.
      hasHeight: (nodeViews.get(card.id)?.height ?? card.height) !== undefined,
      autoEdit: card.id === newEditorId && !!nodeViews.get(card.id)?.measured,
    },
    position: card.position,
    width: card.width ?? CARD_WIDTH,
    ...(card.height !== undefined ? { height: card.height } : {}),
    dragHandle: "[data-canvas-card-header]",
    draggable: canEdit,
    ...nodeViews.get(card.id),
  }));
  const cardBoxes = new Map(
    cardNodes.map((node) => [
      node.data.card.id,
      {
        x: node.position.x,
        y: node.position.y,
        width: node.measured?.width ?? node.width ?? CARD_WIDTH,
        height: node.measured?.height ?? node.height ?? DEFAULT_PROMPT_HEIGHT,
      },
    ]),
  );
  const serverDefaultPositions = placeCanvasRunningServers(runningServers, cardBoxes);
  const serverNodes: FlowCanvasServerNode[] = runningServers.map((entry) => ({
    id: entry.id,
    type: "server",
    data: { server: entry },
    position: serverDefaultPositions.get(entry.id) ?? { x: 120, y: 120 },
    width: SERVER_CARD_WIDTH,
    dragHandle: "[data-canvas-card-header]",
    draggable: true,
    ...nodeViews.get(entry.id),
  }));
  const nodes: FlowCanvasBoardNode[] = [...cardNodes, ...serverNodes];
  const cardEdges: FlowCanvasEdge[] = snapshot.edges
    .filter(
      ({ sourceNodeId, targetNodeId }) =>
        visibleIds.has(sourceNodeId) && visibleIds.has(targetNodeId),
    )
    .map((edge) => {
      const isChanges = edge.edgeKind === "changes";
      const isRunning = edge.toolSummary?.status === "running";
      return {
        id: edge.id,
        type: "canvasArrow",
        source: edge.sourceNodeId,
        target: edge.targetNodeId,
        ...(isChanges
          ? { sourceHandle: "changes-out", targetHandle: "changes-in" }
          : canvasEdgeHandles(edge, nodesById.get(edge.targetNodeId)?.kind)),
        reconnectable: canEdit && !isChanges && !isRunning,
        markerEnd: edge.edgeKind === "context" ? CONTEXT_MARKER : OUTPUT_MARKER,
        data: { edge },
        selected: selectedEdges.has(edge.id),
      };
    });
  const serverEdges: FlowCanvasEdge[] = serverNodes.flatMap((serverNode) => {
    const sourceNodeId = serverNode.data.server.sourceNodeId;
    if (!sourceNodeId) return [];
    const sourceBox = cardBoxes.get(sourceNodeId);
    if (!sourceBox) return [];
    const handles = bestCanvasHandles(sourceBox, {
      x: serverNode.position.x,
      y: serverNode.position.y,
      width: serverNode.measured?.width ?? serverNode.width ?? SERVER_CARD_WIDTH,
      height: serverNode.measured?.height ?? serverNode.height ?? SERVER_CARD_HEIGHT,
    });
    return [
      {
        id: `edge:${sourceNodeId}:${serverNode.id}`,
        type: "canvasArrow",
        source: sourceNodeId,
        target: serverNode.id,
        sourceHandle: handles.sourceHandle,
        targetHandle: handles.targetHandle,
        selectable: false,
        deletable: false,
        reconnectable: false,
        markerEnd: OUTPUT_MARKER,
        data: { live: true },
      },
    ];
  });
  const edges: FlowCanvasEdge[] = [...cardEdges, ...serverEdges];

  const acceptDelta = useStableCallback((delta: CanvasDelta) =>
    setCommitted((current) => {
      const base = current && current.revision > streamed.revision ? current : streamed;
      return applyCanvasDelta(base, delta) ?? current;
    }),
  );
  const cancelViewportSave = () => {
    clearTimeout(viewportTimer.current);
    viewportTimer.current = undefined;
    pendingViewport.current = undefined;
  };
  const settleToast = useRef<string | undefined>(undefined);
  const clearSettleToast = useStableCallback(() => {
    if (settleToast.current) toastManager.close(settleToast.current);
    settleToast.current = undefined;
  });
  const tidyUndo = useRef<{ input: CanvasSaveGraphInput; toastId?: string } | undefined>(undefined);
  const [tidying, setTidying] = useState(false);
  const clearTidyUndo = useStableCallback(() => {
    if (tidyUndo.current?.toastId) toastManager.close(tidyUndo.current.toastId);
    tidyUndo.current = undefined;
  });
  const saveChanges = async (input: Omit<CanvasSaveGraphInput, "canvasId">) => {
    if (!canEdit) return;
    if (input.viewport) cancelViewportSave();
    if (
      input.settle ||
      input.layout?.length ||
      input.upsertEdges ||
      input.deleteEdgeIds ||
      input.deleteNodeIds ||
      input.createNodes ||
      input.edit?.type === "tuckPrompt"
    )
      clearTidyUndo();
    const result = await saveGraph({ environmentId, input: { canvasId: board.id, ...input } });
    if (result._tag === "Success") {
      acceptDelta(result.value);
      return result.value;
    }
    toastManager.add({ type: "error", title: gt`Could not save canvas changes` });
  };
  const save = async (input: Omit<CanvasSaveGraphInput, "canvasId">) =>
    Boolean(await saveChanges(input));

  const acceptCanvasUpdate = (result: AtomCommandResult<CanvasDelta, unknown>) => {
    if (result._tag === "Success") {
      clearTidyUndo();
      acceptDelta(result.value);
      return true;
    }
    const error = squashAtomCommandFailure(result);
    toastManager.add({
      type: "error",
      title: gt`Could not update canvas`,
      ...(error instanceof Error && error.message ? { description: error.message } : {}),
    });
    return false;
  };

  const flushLayout = useStableCallback(async (edit?: CanvasNodeEdit) => {
    clearTimeout(layoutTimer.current);
    const pending = [...queuedLayout.current].filter(([id]) => visibleIds.has(id));
    queuedLayout.current.clear();
    const layout = pending.map(([id, patch]) => ({ id, ...patch }));
    if (!layout.length && !edit) return true;
    const saved = await saveChanges({ layout, ...(edit && { edit }) });
    if (layout.length) {
      setLayoutResults((current) => [...current, { revision: saved?.revision ?? 0, layout }]);
    }
    return Boolean(saved);
  });

  const scheduleLayoutSave = () => {
    clearTimeout(layoutTimer.current);
    layoutTimer.current = setTimeout(() => {
      void flushLayout();
    }, LAYOUT_SAVE_DELAY);
  };

  const flushViewport = useStableCallback((silent = false) => {
    const viewport = pendingViewport.current;
    cancelViewportSave();
    if (!viewport || !canEdit) return;
    if (silent) {
      void saveGraph({ environmentId, input: { canvasId: board.id, viewport } });
    } else {
      void save({ viewport });
    }
  });

  const scheduleViewportSave = (viewport: CanvasViewport) => {
    clearTimeout(viewportTimer.current);
    pendingViewport.current = viewport;
    viewportTimer.current = setTimeout(() => {
      flushViewport();
    }, VIEWPORT_SAVE_DELAY);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- flushes pending geometry and clears stop timers on unmount
  useEffect(
    () => () => {
      clearTidyUndo();
      clearSettleToast();
      for (const timer of cancelTimers.current.values()) clearTimeout(timer);
      cancelTimers.current.clear();
      void flushLayout();
      flushViewport(true);
    },
    [flushLayout, flushViewport, clearTidyUndo, clearSettleToast],
  );

  const rollbackDiff = useStableCallback(
    async (input: Omit<CanvasRollbackDiffInput, "canvasId">) => {
      if (!canRollback || runningNodes.has(input.nodeId)) return false;
      await flushLayout();
      const result = await rollbackDiffCommand({
        environmentId,
        input: { canvasId: board.id, ...input },
      });
      if (!acceptCanvasUpdate(result)) return false;
      setSlices((current) => current.filter(({ nodeId }) => nodeId !== input.nodeId));
      return true;
    },
  );

  const togglePin = useStableCallback((nodeId: CanvasNodeId, pinned: boolean) =>
    canEdit ? save({ edit: { type: "setPinned", id: nodeId, pinned } }) : Promise.resolve(false),
  );

  const tuckPrompt = useStableCallback(async (edge: CanvasEdge) => {
    const prompt = nodesById.get(edge.sourceNodeId);
    const target = nodesById.get(edge.targetNodeId);
    if (
      !canEdit ||
      prompt?.kind !== "prompt" ||
      prompt.tuckedIntoNodeId ||
      runningNodes.has(prompt.id) ||
      edge.edgeKind !== "changes" ||
      edge.toolSummary?.status !== "completed" ||
      (target?.kind !== "diff" && target?.kind !== "response") ||
      !visibleIds.has(target.id)
    )
      return false;
    await promptSaves.current.get(prompt.id);
    await flushLayout();
    return save({ edit: { type: "tuckPrompt", id: prompt.id, target: target.id } });
  });

  const occupied = () =>
    flow.getNodes().map(({ id, position, measured, width, height }) => ({
      ...position,
      id,
      width: measured?.width ?? width ?? CARD_WIDTH,
      height: measured?.height ?? height ?? flow.getInternalNode(id)?.measured.height ?? 360,
    }));

  const undoTidy = useStableCallback(() => {
    const entry = tidyUndo.current;
    if (!canEdit || !entry?.toastId || entry.input.canvasId !== board.id) return false;
    clearTidyUndo();
    void save(entry.input);
    return true;
  });

  const tidy = useStableCallback(async () => {
    if (!canEdit || tidying) return;
    const plan = tidyCanvas(snapshot.nodes, occupied(), snapshot.edges, selectedCanvasNodeIds);
    if (!plan) return;
    setTidying(true);
    if (queuedLayout.current.size && !(await flushLayout())) {
      setTidying(false);
      return;
    }
    const saved = save(plan.changes);
    const entry = { input: { canvasId: board.id, ...plan.undo } };
    tidyUndo.current = entry;
    const success = await saved;
    setTidying(false);
    if (tidyUndo.current !== entry) return;
    if (!success) return clearTidyUndo();
    const toastId = toastManager.add({
      type: "success",
      title: gt`Tidied ${{ count: plan.count }} cards`,
      timeout: 8_000,
      actionProps: {
        children: gt`Undo`,
        onClick: () => {
          if (tidyUndo.current?.toastId === toastId) undoTidy();
        },
      },
    });
    tidyUndo.current = { ...entry, toastId };
  });

  const saveVisibleCard = async (
    card: CanvasNode,
    changes: Omit<CanvasSaveGraphInput, "canvasId"> = { createNodes: [card] },
    fitPrompt = false,
  ) => {
    const view = flow.getViewport();
    const bounds = surface.current;
    const zoom =
      fitPrompt && bounds
        ? Math.max(
            0.2,
            Math.min(
              view.zoom,
              (bounds.clientWidth - outlineInset - 48) / CARD_WIDTH,
              (bounds.clientHeight - 104) / DEFAULT_PROMPT_HEIGHT,
            ),
          )
        : view.zoom;
    const cx = bounds ? outlineInset + (bounds.clientWidth - outlineInset) / 2 : 0;
    const cy = bounds ? bounds.clientHeight / 2 : 0;
    const baseX = zoom === view.zoom ? view.x : cx - ((cx - view.x) / view.zoom) * zoom;
    const baseY = zoom === view.zoom ? view.y : cy - ((cy - view.y) / view.zoom) * zoom;
    const shift = (start: number, size: number, available: number, endMargin = 24) =>
      Math.max(24 - start, Math.min(0, available - start - size * zoom - endMargin));
    const dx = bounds
      ? shift(
          baseX + card.position.x * zoom - outlineInset,
          card.width ?? CARD_WIDTH,
          bounds.clientWidth - outlineInset,
        )
      : 0;
    const dy = bounds
      ? shift(
          baseY + card.position.y * zoom,
          card.height ?? DEFAULT_PROMPT_HEIGHT,
          bounds.clientHeight,
          80,
        )
      : 0;
    const moved = dx || dy || zoom !== view.zoom;
    const viewport = { zoom, x: baseX + dx, y: baseY + dy };
    const saved = await save({
      ...changes,
      ...((moved || !board.viewport) && { viewport }),
    });
    if (saved && moved) void flow.setViewport(viewport);
    return saved;
  };

  const untuckPrompt = useStableCallback((id: CanvasNodeId) => {
    const node = nodesById.get(id);
    if (node?.kind !== "prompt" || !node.tuckedIntoNodeId) return Promise.resolve(false);
    const { tuckedIntoNodeId: _tuckedIntoNodeId, ...prompt } = node;
    const image = nodesById.get(node.tuckedIntoNodeId);
    const position =
      image?.kind === "image"
        ? placeCanvasCard(
            { x: image.position.x - (prompt.width ?? CARD_WIDTH) - 176, y: image.position.y },
            occupied(),
          )
        : prompt.position;
    const edit = { type: "tuckPrompt", id, target: null } as const;
    return saveVisibleCard(
      { ...prompt, position },
      image?.kind === "image" ? { edit, layout: [{ id, position }] } : { edit },
    );
  });

  const onNodeResizeStart = useStableCallback((nodeId: CanvasNodeId) => {
    resizingNodes.current.set(nodeId, false);
  });

  const onNodeResize = useStableCallback((nodeId: CanvasNodeId) => {
    clearTidyUndo();
    resizingNodes.current.set(nodeId, true);
  });

  const onNodeResizeEnd = useStableCallback(
    (
      nodeId: CanvasNodeId,
      direction: CanvasResizeDirection,
      params: ResizeParams,
      movesOrigin: boolean,
    ) => {
      const didResize = resizingNodes.current.get(nodeId) === true;
      resizingNodes.current.delete(nodeId);
      if (!didResize || !canEdit || !visibleIds.has(nodeId)) return;
      if (params.width <= 0 || params.height <= 0) return;
      const position: Position = { x: params.x, y: params.y };
      const width = direction !== "vertical" ? Math.round(params.width) : undefined;
      const height = direction !== "horizontal" ? Math.round(params.height) : undefined;
      setNodeViews((current) => {
        const next = new Map(current);
        const view = next.get(nodeId) ?? {};
        next.set(nodeId, {
          ...view,
          ...(movesOrigin && { position }),
          ...(width !== undefined ? { width } : {}),
          ...(height !== undefined ? { height } : {}),
          resizing: false,
        });
        return next;
      });
      const existing = queuedLayout.current.get(nodeId);
      queuedLayout.current.set(nodeId, {
        ...existing,
        ...(movesOrigin && { position }),
        ...(width !== undefined ? { width } : {}),
        ...(height !== undefined ? { height } : {}),
      });
      scheduleLayoutSave();
    },
  );

  const resetNodeHeight = useStableCallback(async (nodeId: CanvasNodeId) => {
    if (!canEdit || !visibleIds.has(nodeId)) return false;
    setNodeViews((current) => {
      const view = current.get(nodeId);
      if (view?.height === undefined) return current;
      const { height: _height, ...rest } = view;
      return new Map(current).set(nodeId, rest);
    });
    clearTidyUndo();
    queuedLayout.current.set(nodeId, { ...queuedLayout.current.get(nodeId), height: null });
    return flushLayout();
  });

  const [panel, setPanel] = useState<
    | WorkspaceFile
    | {
        kind: "browser" | "diff" | "file";
        version?: CanvasDiffVersionCheckpoint;
        sourceNodeId?: CanvasNodeId;
        fileNodeId?: CanvasNodeId;
      }
  >();
  const filePanelRef = useRef<HTMLDivElement>(null);
  const [pendingPath, setPendingPath] = useState<string | null>(null);
  const [popup, setPopup] = useState<WorkspaceFile>();
  const lastWorkspaceFilePathRef = useRef<string | null>(null);
  const popupOpen = popup !== undefined;
  const filesPanelOpen = panel?.kind === "workspaceFile";
  const openWorkspaceFile = useStableCallback(
    (
      target: FilePathPosition,
      options?: { readonly dock?: boolean; readonly folderTrail?: string },
    ) => {
      if (!projectWorkspaceRoot) return;
      const normalizedPath =
        target.path === ""
          ? ""
          : (workspaceRelativeFilePath(target.path, projectWorkspaceRoot) ?? target.path);
      if (normalizedPath && normalizedPath !== ".") {
        lastWorkspaceFilePathRef.current = normalizedPath;
      }
      const dock = options?.dock ?? panel?.kind === "workspaceFile";
      const file: WorkspaceFile = {
        ...target,
        kind: "workspaceFile",
        path: normalizedPath === "" ? null : normalizedPath,
        revealRequestId: ++fileRequestIdRef.current,
        ...(dock && panel?.kind === "workspaceFile" && panel.explorerOpen !== undefined
          ? { explorerOpen: panel.explorerOpen }
          : {}),
        ...(options?.folderTrail !== undefined && { folderTrail: options.folderTrail }),
      };
      if (dock) {
        if (compactSidebar) setCompactSidebarOpen(false);
        setPopup(undefined);
        setPanel(file);
      } else {
        setSpaceHeld(false);
        setPopup(file);
      }
    },
  );
  const toggleFilesPanel = useStableCallback(() => {
    if (!projectWorkspaceRoot) return;
    if (panel?.kind === "workspaceFile") {
      ++fileRequestIdRef.current;
      setPanel(undefined);
      return;
    }
    if (compactSidebar) setCompactSidebarOpen(false);
    setPopup(undefined);
    setPanel({
      kind: "workspaceFile",
      path: lastWorkspaceFilePathRef.current,
      explorerOpen: true,
      revealRequestId: ++fileRequestIdRef.current,
    });
  });
  const panelRef = scopeThreadRef(environmentId, ThreadId.make(board.id));
  const [toolbarElement, setToolbarElement] = useState<HTMLDivElement | null>(null);
  const canOperatePreview = useEnvironmentScope(environmentId, AuthPreviewOperateScope);
  const activePreviewMiniPlayer = usePreviewMiniPlayerStore((state) =>
    selectThreadPreviewMiniPlayer(state.byThreadKey, panelRef),
  );
  const shownPreviewMiniPlayer =
    activePreviewMiniPlayer &&
    panel?.kind !== "browser" &&
    !overlaySidebar &&
    (activePreviewMiniPlayer.source.kind === "device" || canOperatePreview)
      ? activePreviewMiniPlayer
      : null;
  const referencedPaths = projectWorkspaceRoot
    ? collectCanvasReferencedPaths(snapshot, projectWorkspaceRoot)
    : undefined;
  const referencedPathsKey = referencedPaths ? [...referencedPaths].toSorted().join("\0") : "";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers this mounted canvas board as the active project target for global Cmd+P and Cmd+Shift+F overlays
  useEffect(() => {
    if (!projectWorkspaceRoot || !project) return;
    const paths = referencedPathsKey ? new Set(referencedPathsKey.split("\0")) : undefined;
    const target: ActiveProjectTarget = {
      environmentId,
      cwd: projectWorkspaceRoot,
      projectName: project.title,
      threadRef: scopeThreadRef(environmentId, ThreadId.make(board.id)),
      openFile: (fileTarget, options) => openWorkspaceFile(fileTarget, options),
      ...(paths ? { referencedPaths: paths } : {}),
    };
    setActiveProjectTargetOverride(target);
    return () => clearActiveProjectTargetOverride(target);
  }, [
    board.id,
    environmentId,
    openWorkspaceFile,
    project,
    projectWorkspaceRoot,
    referencedPathsKey,
  ]);
  const active = targetId && visibleIds.has(targetId) ? nodesById.get(targetId) : undefined;
  const pinned = active?.kind === "prompt" && !outputsBySource.has(active.id) ? active : undefined;
  if (targetId && !active) setTargetId(undefined);
  const panelFileCard =
    panel?.kind === "file" && panel.fileNodeId && visibleIds.has(panel.fileNodeId)
      ? nodesById.get(panel.fileNodeId)
      : undefined;
  if (
    panel?.kind === "file" &&
    (!panelFileCard || panelFileCard.kind !== "file" || !panelFileCard.fileAttachmentId)
  ) {
    setPanel(undefined);
  }

  const markCardRead = useStableCallback((id: CanvasNodeId) => {
    const at = nodesById.get(id)?.runCompletedAt;
    if (at && unreadNodeIds.has(id)) useUiStateStore.getState().markCanvasNodeSeen(nodeKey(id), at);
  });
  const markCardUnread = useStableCallback((id: CanvasNodeId) => {
    const node = nodesById.get(id);
    if (!node || !canTrackCanvasNodeUnread(node)) return;
    const at = node.runCompletedAt!;
    const store = useUiStateStore.getState();
    const boardAt = completedAt ?? at;
    observed.current = { key: boardKey, at: boardAt };
    store.setCanvasNodeSeenAt(nodeKey(id), rewindSeenTimestamp(at));
    store.setCanvasBoardSeenAt(boardKey, rewindSeenTimestamp(boardAt));
  });
  const activateCard = useStableCallback((id: CanvasNodeId) => {
    markCardRead(id);
    const card = nodesById.get(id);
    if (card?.kind === "prompt" && id === newEditorId) setNewEditorId(undefined);
    if (card?.kind === "prompt" && !outputsBySource.has(id)) setTargetId(id);
    else if (!pinned && card && card.kind !== "image" && card.kind !== "file") setTargetId(id);
  });

  const [guides, setGuides] = useState<SnapGuide[] | null>(null);
  const altHeld = useRef(false);
  const drag = useRef<ReturnType<typeof occupied> | null>(null);
  const endDrag = useStableCallback(() => {
    drag.current = null;
    setGuides(null);
  });
  const startDrag = useStableCallback<
    Parameters<NonNullable<CanvasFlowProps["onNodeDragStart"]>>,
    void
  >((event, _, moving) => {
    altHeld.current = event.altKey;
    drag.current = moving.length === 1 ? occupied() : null;
  });

  const onNodesChange = useStableCallback<Parameters<OnNodesChange<FlowCanvasBoardNode>>, void>(
    (changes) => {
      const batch = [...changes].filter(
        (change) =>
          change.type === "select" || change.type === "dimensions" || change.type === "position",
      );
      if (batch.length === 0) return;
      const positionIndexes: number[] = [];
      for (const [index, change] of batch.entries()) {
        if (change.type === "position") positionIndexes.push(index);
      }
      const moveIndex = positionIndexes.length === 1 ? positionIndexes[0] : undefined;
      const move = moveIndex !== undefined ? batch[moveIndex] : undefined;
      if (drag.current && move?.type === "position" && move.position && moveIndex !== undefined) {
        const card = drag.current.find(({ id }) => id === move.id);
        if (card && !altHeld.current) {
          const snap = snapCard(card, move.position, drag.current);
          batch[moveIndex] = { ...move, position: snap.position };
          setGuides(move.dragging && snap.guides.length ? snap.guides : null);
        } else {
          setGuides(null);
        }
      }
      const selected = batch.filter((change) => change.type === "select" && change.selected);
      if (selected.length === 1 && selected[0]) activateCard(selected[0].id as CanvasNodeId);
      setNodeViews((current) => {
        const next = new Map(current);
        for (const change of batch) {
          const view = next.get(change.id) ?? {};
          switch (change.type) {
            case "select":
              next.set(change.id, { ...view, selected: change.selected });
              break;
            case "dimensions":
              if (change.resizing === true && change.dimensions) {
                next.set(change.id, {
                  ...view,
                  resizing: true,
                  ...(change.setAttributes === true || change.setAttributes === "width"
                    ? { width: Math.round(change.dimensions.width) }
                    : {}),
                  ...(change.setAttributes === true || change.setAttributes === "height"
                    ? { height: Math.round(change.dimensions.height) }
                    : {}),
                });
              } else if (change.resizing === false) {
                next.set(change.id, { ...view, resizing: false });
              } else if (change.dimensions) {
                next.set(change.id, { ...view, measured: change.dimensions });
              }
              break;
            case "position":
              if (change.position) {
                next.set(change.id, {
                  ...view,
                  position: change.position,
                  dragging: change.dragging === true,
                });
              }
              break;
          }
        }
        return next;
      });
      for (const change of batch) {
        if (change.type !== "position" || !change.position || !canEdit) continue;
        const card = nodesById.get(change.id as CanvasNodeId);
        if (!card) continue;
        clearTidyUndo();
        const isResizePosition =
          resizingNodes.current.has(card.id) ||
          batch.some(
            (other) =>
              other.id === change.id && other.type === "dimensions" && other.resizing !== undefined,
          );
        if (isResizePosition) continue;
        if (change.dragging) {
          const existing = queuedLayout.current.get(card.id);
          if (existing) {
            const { position: _position, ...rest } = existing;
            if (rest.width === undefined && rest.height === undefined) {
              queuedLayout.current.delete(card.id);
            } else {
              queuedLayout.current.set(card.id, rest);
            }
          }
        } else {
          const existing = queuedLayout.current.get(card.id);
          queuedLayout.current.set(card.id, { ...existing, position: change.position });
          scheduleLayoutSave();
        }
      }
    },
  );

  const setCardSelection = useStableCallback((id?: CanvasNodeId) => {
    optionsStore.setState({ nodesSelectionActive: false });
    setNodeViews((current) => {
      const next = new Map(current);
      for (const [nodeId, view] of current) {
        if (view.selected) next.set(nodeId, { ...view, selected: false });
      }
      if (id) next.set(id, { ...next.get(id), selected: true });
      return next;
    });
    setSelectedEdges((current) => (current.size ? new Set() : current));
  });

  const viewportCenter = useStableCallback(() => {
    const bounds = surface.current?.getBoundingClientRect();
    return bounds
      ? flow.screenToFlowPosition({
          x: bounds.left + (bounds.width + outlineInset) / 2,
          // Bias slightly upward to sit centered above the floating bottom toolbar.
          y: bounds.top + Math.max(0, bounds.height - 80) / 2,
        })
      : { x: 120, y: 180 };
  });

  const addCard = useStableCallback(
    async (kind: "note" | "image" | "file", markdown: string = "") => {
      if (!canEdit) return;
      const position = centeredCardPosition(viewportCenter(), occupied(), 220);
      const card = makeCanvasNode(board.id, kind, position);
      if (!markdown) setNewEditorId(card.id);
      const saved = await saveVisibleCard(kind === "note" ? { ...card, markdown } : card);
      if (saved) setCardSelection(card.id);
    },
  );

  const saveNote = useStableCallback(
    async (id: CanvasNodeId, { title, markdown }: Pick<CanvasNode, "title" | "markdown">) => {
      const node = nodesById.get(id);
      if (!canEdit || node?.kind !== "note") return false;
      const saved = await flushLayout({
        type: "note",
        id,
        ...(title !== undefined && { title: title.trim() }),
        ...(markdown !== undefined && { markdown }),
      });
      if (saved && markdown !== undefined && node.markdown !== markdown) {
        setSlices((current) => current.filter(({ nodeId }) => nodeId !== id));
      }
      return saved;
    },
  );

  const addPrompt = useStableCallback(
    async (position: Position, context: readonly CanvasSlice[] = [], mode?: CanvasPromptMode) => {
      const base = makeCanvasNode(board.id, "prompt", position);
      const prompt =
        mode === "image"
          ? { ...base, imageAspectRatio: "auto" as const }
          : defaultModelSelection
            ? { ...base, modelSelection: defaultModelSelection }
            : base;
      const boxes = new Map(occupied().map((box) => [box.id, box]));
      const promptBox = { ...position, width: CARD_WIDTH, height: DEFAULT_PROMPT_HEIGHT };
      const edges = bundleCanvasSlices(prompt, context, (sourceNodeId) => {
        const sourceBox = boxes.get(sourceNodeId);
        return sourceBox ? bestCanvasHandles(sourceBox, promptBox) : undefined;
      });
      if (mode) setNewEditorId(prompt.id);
      const changes = { createNodes: [prompt], upsertEdges: edges };
      const saved = await (mode || !context.length
        ? saveVisibleCard(prompt, changes, mode === "continue" && context.length > 1)
        : save(changes));
      if (!saved && mode) setNewEditorId(undefined);
      if (saved && (!context.length || mode === "continue")) {
        setTargetId(prompt.id);
        setCardSelection(prompt.id);
        if (!context.length) setSelectedThreadId(prompt.id);
      }
      return saved;
    },
  );

  const promptFromSelection = () => {
    if (!canEdit || contextCards.length < 2) return;
    const boxes = occupied();
    const contextIds = new Set(contextCards.map(({ id }) => id));
    const sources = boxes.filter(({ id }) => contextIds.has(id as CanvasNodeId));
    if (!sources.length) return;
    void addPrompt(
      placeCanvasGroupPrompt(sources, boxes),
      contextCards.map(({ id, title }) => ({
        nodeId: id,
        selector: wholeCard,
        label: title ?? gt`Whole card`,
      })),
      "continue",
    );
  };

  const pullSlices = useStableCallback(
    async (context: readonly CanvasSlice[], mode?: CanvasPromptMode) => {
      const boxes = occupied();
      const ids = new Set<string>(context.map((slice) => slice.nodeId));
      const sources = boxes.filter((box) => ids.has(box.id));
      if (!sources.length) return false;
      const position = placeCanvasChild(sources, boxes);
      const saved = await addPrompt(position, context, mode);
      if (saved)
        setSlices((current) =>
          current.filter(
            (entry) => !context.some((pulled) => canvasSliceKey(entry) === canvasSliceKey(pulled)),
          ),
        );
      return saved;
    },
  );

  const selectSlice = useStableCallback((slice: CanvasSlice, toggle: boolean) => {
    const node = nodesById.get(slice.nodeId);
    const entry =
      node?.kind === "note" && slice.selector.kind !== "whole_card"
        ? { ...slice, noteBody: node.markdown ?? "" }
        : node?.kind === "diff" &&
            node.activeDiffVersion !== undefined &&
            slice.selector.kind !== "whole_card"
          ? { ...slice, diffVersion: node.activeDiffVersion }
          : slice;
    const key = canvasSliceKey(slice);
    setSlices(
      !toggle
        ? [entry]
        : selectedSlices.some((current) => canvasSliceKey(current) === key)
          ? selectedSlices.filter((current) => canvasSliceKey(current) !== key)
          : [...selectedSlices, entry],
    );
  });

  const canDeleteNode = (id: CanvasNodeId) => {
    const node = nodesById.get(id);
    return node && !runningNodes.has(id) && !tuckedPromptsById.has(id);
  };

  const deleteNode = useStableCallback((id: CanvasNodeId) => {
    if (canDeleteNode(id)) void save({ deleteNodeIds: [id] });
  });

  const deleteEdge = useStableCallback((edge: CanvasEdge) => {
    void save({ deleteEdgeIds: [edge.id] });
  });

  const getRememberedModelOptions = useStableCallback(
    (instanceId: ProviderInstanceId, model: string): ProviderOptionSelections | undefined => {
      const local = rememberedModelOptions.current.get(modelOptionMemoryKey(instanceId, model));
      if (local !== undefined) return local;
      if (
        board.defaultModelSelection?.instanceId === instanceId &&
        board.defaultModelSelection.model === model &&
        board.defaultModelSelection.options?.length
      ) {
        return board.defaultModelSelection.options;
      }
      const latestPromptOptions = snapshot.nodes
        .filter(
          (node) =>
            node.kind === "prompt" &&
            !node.imageAspectRatio &&
            node.modelSelection?.instanceId === instanceId &&
            node.modelSelection.model === model &&
            (node.modelSelection.options?.length ?? 0) > 0,
        )
        .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]?.modelSelection?.options;
      if (latestPromptOptions?.length) return latestPromptOptions;
      return useComposerDraftStore.getState().stickyOptionsByModelByProvider[instanceId]?.[model];
    },
  );

  const generateImage = useStableCallback((card: CanvasNode) => {
    setNewEditorId(card.id);
    return flushLayout({ type: "generateImage", id: card.id });
  });

  const getLatestNode = useStableCallback((id: CanvasNodeId) => nodesById.get(id));

  const savePrompt = useStableCallback(
    (
      id: CanvasNodeId,
      changes: Pick<
        CanvasNode,
        "annotations" | "promptText" | "modelSelection" | "imageAspectRatio"
      >,
      upsertEdges?: readonly CanvasEdge[],
      updateAnnotations?: (current: readonly CanvasAnnotation[]) => readonly CanvasAnnotation[],
    ) => {
      const node = nodesById.get(id);
      if (!node || runningNodes.has(id) || !canEdit) return Promise.resolve(false);
      if (changes.modelSelection && !node.imageAspectRatio) {
        const key = modelOptionMemoryKey(
          changes.modelSelection.instanceId,
          changes.modelSelection.model,
        );
        if (changes.modelSelection.options?.length) {
          rememberedModelOptions.current.set(key, changes.modelSelection.options);
        } else {
          rememberedModelOptions.current.delete(key);
        }
      }
      const write = async () => {
        const nextAnnotations = updateAnnotations
          ? updateAnnotations(
              pendingAnnotations.current.get(id) ?? getLatestNode(id)?.annotations ?? [],
            )
          : changes.annotations;
        if (nextAnnotations !== undefined) pendingAnnotations.current.set(id, nextAnnotations);
        return save({
          ...(changes.modelSelection && !node.imageAspectRatio
            ? { defaultModelSelection: changes.modelSelection }
            : {}),
          ...(upsertEdges?.length && { upsertEdges }),
          edit: {
            type: "prompt",
            id,
            ...changes,
            ...(nextAnnotations !== undefined && { annotations: nextAnnotations }),
          },
        });
      };
      const pending = promptSaves.current.get(id);
      const next = pending ? pending.then(write) : write();
      promptSaves.current.set(id, next);
      void next.then(() => {
        if (promptSaves.current.get(id) === next) {
          promptSaves.current.delete(id);
          pendingAnnotations.current.delete(id);
        }
      });
      return next;
    },
  );

  const openPanel = useStableCallback(
    (
      kind: "diff" | "browser" | "file",
      card?: CanvasNode,
      inspected?: CanvasDiffVersionCheckpoint,
    ) => {
      if (kind === "diff" && !showProjectTools) return;
      if (kind === "file") {
        if (!card || card.kind !== "file" || !card.fileAttachmentId) return;
        if (panel?.kind === "file" && panel.fileNodeId === card.id) {
          setPanel(undefined);
          return;
        }
        if (compactSidebar) setCompactSidebarOpen(false);
        setPanel({ kind: "file", fileNodeId: card.id });
        return;
      }
      if (!card && panel?.kind === kind) {
        setPanel(undefined);
        return;
      }
      const source = card ?? (selectedCards.length === 1 ? selectedCards[0] : undefined);
      if (card?.kind === "prompt" && !outputsBySource.has(card.id)) setTargetId(card.id);
      else if (source && !pinned) activateCard(source.id);
      else if (!pinned) setTargetId(undefined);
      const diff =
        source?.kind === "response"
          ? source.latestRunId
            ? snapshot.nodes.find(
                (node) =>
                  node.kind === "diff" &&
                  node.diffVersions?.some((v) => v.runId === source.latestRunId),
              )
            : undefined
          : source;
      const checkpoint =
        inspected ??
        (source?.kind === "response"
          ? diff?.diffVersions?.find((v) => v.runId === source.latestRunId)
          : undefined) ??
        diff?.diffVersions?.find((v) => v.version === diff.activeDiffVersion) ??
        diff?.diffVersions?.at(-1);
      const owner =
        diff && checkpoint && diffThreadId(artifactEdgesById.get(diff.id) ?? [], diff, checkpoint);
      const version = checkpoint && owner ? { ...checkpoint, threadId: owner } : undefined;
      if (kind === "diff") {
        if (version) useDiffPanelStore.getState().selectTurn(panelRef, version.runId);
        else useDiffPanelStore.getState().selectGitScope(panelRef, "unstaged");
      }
      if (kind === "browser") {
        usePreviewMiniPlayerStore.getState().close(panelRef);
      }
      if (compactSidebar) setCompactSidebarOpen(false);
      setPanel({
        kind,
        ...(version && { version }),
        ...(diff?.kind === "diff" && version && { sourceNodeId: diff.id }),
      });
    },
  );
  const openServerPreview = useStableCallback(async (server: DiscoveredLocalServer) => {
    const resolvedUrl =
      previewRuntimeFor(environmentId) === "server"
        ? server.url
        : resolveDiscoveredServerUrl(environmentId, server.url);
    const result = await openPreviewSession({
      openPreview,
      threadRef: panelRef,
      url: resolvedUrl,
    });
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        toastManager.add({
          type: "error",
          title: gt`Unable to open preview`,
          description: thrownErrorMessage(error, m) ?? String(error),
        });
      }
      return;
    }
    recordVisitForThread(panelRef, server.url);
    setActivePreviewTab(panelRef, result.value.tabId);
    usePreviewMiniPlayerStore.getState().close(panelRef);
    if (compactSidebar) setCompactSidebarOpen(false);
    setPanel({ kind: "browser" });
  });
  const draftFor = (source?: CanvasNode) =>
    pinned ?? annotationDraft(source, nodesById, outgoingContextById, outputsBySource);
  const panelDraft = draftFor(active);
  const commentsFor = (source: CanvasNode) => canvasReviewComments(draftFor(source));

  const attachById = useStableCallback(
    async (sourceId: CanvasNodeId | undefined, entry: CanvasAnnotation) => {
      const source = sourceId ? nodesById.get(sourceId) : undefined;
      const existing = draftFor(source);
      const boxes = occupied();
      const parent = source && boxes.find((box) => box.id === source.id);
      const prompt =
        existing ??
        makeCanvasNode(
          board.id,
          "prompt",
          parent
            ? placeCanvasChild([parent], boxes)
            : centeredCardPosition(viewportCenter(), boxes),
        );
      const wire =
        source &&
        source.id !== prompt.id &&
        source.kind !== "prompt" &&
        (!existing ||
          (entry.record.kind === "review-comment" &&
            (entry.record.sectionId.startsWith("passage:") || source.kind === "diff"))) &&
        !incomingById.get(prompt.id)?.some((edge) => edge.sourceNodeId === source.id);
      const targetBox = boxes.find((box) => box.id === prompt.id) ?? {
        ...prompt.position,
        width: prompt.width ?? CARD_WIDTH,
        height: prompt.height ?? DEFAULT_PROMPT_HEIGHT,
      };
      const edges = wire
        ? [
            makeContextEdge(
              prompt,
              source.id,
              wholeCard,
              parent ? bestCanvasHandles(parent, targetBox) : undefined,
            ),
          ]
        : [];
      const saved = existing
        ? await savePrompt(prompt.id, {}, edges, (current) => [
            ...current.filter((a) => a.record.contextId !== entry.record.contextId),
            entry,
          ])
        : await saveVisibleCard(prompt, {
            createNodes: [
              {
                ...prompt,
                annotations: [entry],
                ...(defaultModelSelection && { modelSelection: defaultModelSelection }),
              },
            ],
            upsertEdges: edges,
          });
      if (saved) setTargetId(prompt.id);
      return saved;
    },
  );
  const comment = useStableCallback((source: CanvasNode, value: ReviewCommentContext) =>
    attachById(source.id, canvasReviewAnnotation(value)),
  );
  const submitPassageComment = useStableCallback(
    async (selection: CanvasPassageSelection, id: string, text: string) => {
      const card = nodesById.get(selection.cardId);
      if (!canEdit || !card) return false;
      activateCard(card.id);
      return comment(card, {
        id,
        sectionId: `passage:${card.id}:${selection.endBlockId}`,
        // oxlint-disable-next-line t3code/no-untranslated-copy -- Source identification in the provider context.
        sectionTitle: `Canvas ${card.kind} ${card.id}`,
        filePath: card.title?.trim() || (card.kind === "note" ? "Note" : "Response"),
        rangeLabel:
          selection.startIndex === selection.endIndex
            ? `§ ${selection.startIndex + 1}`
            : `§ ${selection.startIndex + 1}–${selection.endIndex + 1}`,
        startIndex: selection.startIndex,
        endIndex: selection.endIndex,
        text,
        diff: selection.selectedText,
        fenceLanguage: "markdown",
      });
    },
  );
  const removeComment = useStableCallback((source: CanvasNode | undefined, id: string) => {
    const prompt = draftFor(source);
    if (prompt)
      void savePrompt(prompt.id, {}, undefined, (current) =>
        current.filter((a) => a.record.contextId !== reviewCommentContextId(id)),
      );
  });
  const panelReviewSourceId =
    panel?.kind === "diff" && panel.sourceNodeId ? panel.sourceNodeId : active?.id;
  const reviewTarget: ReviewCommentTarget = {
    canEdit,
    comments: canvasReviewComments(panelDraft),
    add: (value) => attachById(panelReviewSourceId, canvasReviewAnnotation(value)),
    remove: (id) => removeComment(active, id),
    replace: (comments) => {
      if (!panelDraft) return;
      void savePrompt(panelDraft.id, {}, undefined, (current) => [
        ...current.filter((a) => a.record.kind !== "review-comment"),
        ...comments.map(canvasReviewAnnotation),
      ]);
    },
  };
  const attachPreview = useStableCallback(
    async (annotation: PreviewAnnotationPayload, image: ComposerImageAttachment | null) => {
      const sourceId = active?.id;
      const record = previewAnnotationContextRecord(annotation);
      if (!image) return attachById(sourceId, { record });
      setUploading(true);
      const prepared = await prepareImage(image.file).catch(() => null);
      const result =
        prepared && canUpload
          ? await persistAttachments({
              environmentId,
              input: {
                threadId: panelRef.threadId,
                messageId: newMessageId(),
                attachments: [prepared],
              },
            })
          : null;
      setUploading(false);
      const screenshot = result?._tag === "Success" ? result.value.attachments[0] : null;
      if (screenshot?.type !== "image") {
        toastManager.add({ type: "error", title: gt`Could not upload images` });
        return false;
      }
      return attachById(sourceId, { record, screenshot: { ...screenshot, type: "image" } });
    },
  );

  const runPrompt = useStableCallback(
    async (promptNodeId: CanvasNodeId, promptText: string, modelSelection: ModelSelection) => {
      await promptSaves.current.get(promptNodeId);
      await flushLayout();
      const boxes = occupied();
      const prompt = boxes.find((box) => box.id === promptNodeId);
      const result = await dispatch({
        environmentId,
        input: {
          canvasId: board.id,
          promptNodeId,
          ...(prompt && { responsePosition: placeCanvasChild([prompt], boxes) }),
          promptText,
          modelSelection,
          ...(projectSettings.defaultRuntimeMode
            ? { runtimeMode: projectSettings.defaultRuntimeMode }
            : {}),
        },
      });
      if (result._tag === "Failure") {
        const error = squashAtomCommandFailure(result);
        return error instanceof Error && error.message ? error.message : gt`Could not run prompt`;
      }
      acceptDelta(result.value.delta);
      setTargetId((current) => (current === promptNodeId ? undefined : current));
      return null;
    },
  );

  const clearCancellingRun = (runId: RunId) => {
    const timer = cancelTimers.current.get(runId);
    if (timer !== undefined) {
      clearTimeout(timer);
      cancelTimers.current.delete(runId);
    }
    setCancellingRunIds((current) => {
      if (!current.has(runId)) return current;
      const next = new Set(current);
      next.delete(runId);
      return next;
    });
  };

  const cancelRun = useStableCallback(async (nodeId: CanvasNodeId) => {
    if (!canCancelRun) return false;
    const edge = snapshot.edges.find(
      (candidate) =>
        candidate.toolSummary?.status === "running" &&
        (candidate.sourceNodeId === nodeId || candidate.targetNodeId === nodeId),
    );
    const runId = edge?.toolSummary?.runId ?? nodesById.get(nodeId)?.latestRunId;
    if (runId && cancellingRunIds.has(runId)) return false;
    if (runId) {
      setCancellingRunIds((current) => new Set([...current, runId]));
      const existingTimer = cancelTimers.current.get(runId);
      if (existingTimer !== undefined) clearTimeout(existingTimer);
      cancelTimers.current.set(
        runId,
        setTimeout(() => clearCancellingRun(runId), STOP_PENDING_MAX_MS),
      );
    }
    const result = await cancelRunCommand({
      environmentId,
      input: { canvasId: board.id, nodeId },
    });
    if (result._tag === "Failure") {
      if (runId) clearCancellingRun(runId);
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: gt`Could not stop generation`,
        ...(error instanceof Error && error.message ? { description: error.message } : {}),
      });
      return false;
    }
    if (!result.value.stopped && runId) clearCancellingRun(runId);
    return result.value.stopped;
  });

  const steerRun = useStableCallback(async (nodeId: CanvasNodeId, promptText: string) => {
    if (!canSteerRun) return false;
    const result = await steerRunCommand({
      environmentId,
      input: { canvasId: board.id, nodeId, promptText },
    });
    if (result._tag === "Success" && result.value.steered) return true;
    const error = result._tag === "Failure" ? squashAtomCommandFailure(result) : undefined;
    toastManager.add({
      type: "error",
      title: gt`Could not steer this run`,
      ...(error instanceof Error && error.message ? { description: error.message } : {}),
    });
    return false;
  });

  function capturePhoto(target?: CanvasNode) {
    setCamera(target ? { target } : {});
  }

  const uploadImages = useStableCallback(
    async (files: readonly File[], position: Position, target?: CanvasNode) => {
      if (!canEdit || !canUpload || uploading) return;
      const images = files.filter(isImage);
      if (files.length > 0 && images.length === 0) {
        toastManager.add({ type: "error", title: gt`Choose a supported image file` });
        return;
      }
      if (images.length === 0) return;
      setUploading(true);
      const attachments = (
        await Promise.all(images.map((image) => prepareImage(image).catch(() => null)))
      ).filter((image) => image !== null);
      if (attachments.length !== files.length) {
        toastManager.add({ type: "error", title: gt`Some images could not be prepared` });
      }
      if (attachments.length > 0) {
        const result = await persistAttachments({
          environmentId,
          input: { threadId: ThreadId.make(board.id), messageId: newMessageId(), attachments },
        });
        if (result._tag === "Failure") {
          toastManager.add({ type: "error", title: gt`Could not upload images` });
        } else {
          const boxes = [...occupied()];
          const imageNodes: CanvasNode[] = [];
          for (const attachment of result.value.attachments) {
            if (attachment.type !== "image") continue;
            const base =
              target && imageNodes.length === 0
                ? target
                : makeCanvasNode(board.id, "image", placeCanvasCard(position, boxes));
            boxes.push({ id: base.id, ...base.position, width: CARD_WIDTH, height: 408 });
            imageNodes.push({
              ...base,
              updatedAt: new Date().toISOString(),
              imageAttachmentId: attachment.id,
              imageName: attachment.name,
              imageMimeType: attachment.mimeType,
            });
          }
          const first = imageNodes[0];
          if (target && first?.imageAttachmentId && first.imageMimeType && first.imageName) {
            await save({
              edit: {
                type: "attachImage",
                id: target.id,
                imageAttachmentId: first.imageAttachmentId,
                imageName: first.imageName,
                imageMimeType: first.imageMimeType,
              },
              createNodes: imageNodes.slice(1),
            });
          } else {
            await save({ createNodes: imageNodes });
          }
        }
      }
      setUploading(false);
    },
  );

  const uploadFiles = useStableCallback(
    async (files: readonly File[], position: Position, target?: CanvasNode) => {
      if (!canEdit || uploading || files.length === 0) return;
      if (!canUploadFiles) {
        toastManager.add({
          type: "error",
          title: gt`This server does not accept file attachments right now.`,
        });
        return;
      }
      setUploading(true);
      const results = await Promise.all(
        files.map((file) =>
          uploadCanvasFile({ environmentId, file, maxBytes: maxFileAttachmentBytes, m }),
        ),
      );
      const uploaded = results.flatMap((result) => (result.ok ? [result.file] : []));
      const firstError = results.find((result) => !result.ok);
      if (firstError && !firstError.ok) {
        toastManager.add({ type: "error", title: firstError.reason });
      }
      if (uploaded.length > 0) {
        const boxes = [...occupied()];
        const fileNodes: CanvasNode[] = [];
        for (const file of uploaded) {
          const base =
            target && fileNodes.length === 0
              ? target
              : makeCanvasNode(board.id, "file", placeCanvasCard(position, boxes));
          boxes.push({ id: base.id, ...base.position, width: CARD_WIDTH, height: 408 });
          fileNodes.push({
            ...base,
            updatedAt: new Date().toISOString(),
            fileAttachmentId: file.attachmentId,
            fileName: file.name,
            fileMimeType: file.mimeType,
            fileSizeBytes: file.sizeBytes,
          });
        }
        const first = fileNodes[0];
        const saved =
          target &&
          first?.fileAttachmentId &&
          first.fileMimeType &&
          first.fileName &&
          first.fileSizeBytes !== undefined
            ? await save({
                edit: {
                  type: "attachFile",
                  id: target.id,
                  fileAttachmentId: first.fileAttachmentId,
                  fileName: first.fileName,
                  fileMimeType: first.fileMimeType,
                  fileSizeBytes: first.fileSizeBytes,
                },
                createNodes: fileNodes.slice(1),
              })
            : await save({ createNodes: fileNodes });
        if (!saved) {
          for (const file of uploaded) {
            deletePendingCanvasFileUpload(environmentId, file.attachmentId);
          }
        }
      }
      setUploading(false);
    },
  );

  const uploadDroppedFiles = useStableCallback(
    async (files: readonly File[], position: Position) => {
      if (!canEdit || uploading || files.length === 0) return;
      const images = files.filter(isImage);
      const otherFiles = files.filter((file) => !isImage(file));
      if (images.length === 0) {
        await uploadFiles(otherFiles, position);
        return;
      }
      if (otherFiles.length === 0) {
        await uploadImages(images, position);
        return;
      }
      setUploading(true);
      const boxes = [...occupied()];
      const createNodes: CanvasNode[] = [];
      const pendingFileIds: string[] = [];

      if (canUpload) {
        const prepared = (
          await Promise.all(images.map((image) => prepareImage(image).catch(() => null)))
        ).filter((image) => image !== null);
        if (prepared.length !== images.length) {
          toastManager.add({ type: "error", title: gt`Some images could not be prepared` });
        }
        if (prepared.length > 0) {
          const result = await persistAttachments({
            environmentId,
            input: {
              threadId: ThreadId.make(board.id),
              messageId: newMessageId(),
              attachments: prepared,
            },
          });
          if (result._tag === "Failure") {
            toastManager.add({ type: "error", title: gt`Could not upload images` });
          } else {
            for (const attachment of result.value.attachments) {
              if (attachment.type !== "image") continue;
              const base = makeCanvasNode(board.id, "image", placeCanvasCard(position, boxes));
              boxes.push({ id: base.id, ...base.position, width: CARD_WIDTH, height: 408 });
              createNodes.push({
                ...base,
                updatedAt: new Date().toISOString(),
                imageAttachmentId: attachment.id,
                imageName: attachment.name,
                imageMimeType: attachment.mimeType,
              });
            }
          }
        }
      }

      if (canUploadFiles) {
        const results = await Promise.all(
          otherFiles.map((file) =>
            uploadCanvasFile({ environmentId, file, maxBytes: maxFileAttachmentBytes, m }),
          ),
        );
        const firstError = results.find((result) => !result.ok);
        if (firstError && !firstError.ok) {
          toastManager.add({ type: "error", title: firstError.reason });
        }
        for (const result of results) {
          if (!result.ok) continue;
          const base = makeCanvasNode(board.id, "file", placeCanvasCard(position, boxes));
          boxes.push({ id: base.id, ...base.position, width: CARD_WIDTH, height: 408 });
          pendingFileIds.push(result.file.attachmentId);
          createNodes.push({
            ...base,
            updatedAt: new Date().toISOString(),
            fileAttachmentId: result.file.attachmentId,
            fileName: result.file.name,
            fileMimeType: result.file.mimeType,
            fileSizeBytes: result.file.sizeBytes,
          });
        }
      } else {
        toastManager.add({
          type: "error",
          title: gt`This server does not accept file attachments right now.`,
        });
      }

      if (createNodes.length > 0) {
        const saved = await save({ createNodes });
        if (!saved) {
          for (const attachmentId of pendingFileIds) {
            deletePendingCanvasFileUpload(environmentId, attachmentId);
          }
        }
      }
      setUploading(false);
    },
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- track canvas shortcuts and release temporary pan when focus or visibility leaves
  useEffect(() => {
    const owner = surface.current?.ownerDocument;
    const view = owner?.defaultView;
    if (!owner || !view) return;
    if (popupOpen) return;
    const keyDown = (event: KeyboardEvent) => {
      if (filePanelRef.current && event.composedPath().includes(filePanelRef.current)) return;
      altHeld.current = event.altKey;
      if (event.shiftKey || event.key === "Shift") setShiftHeld(true);
      if (event.altKey) setGuides(null);
      if (event.key === "Escape") endDrag();
      const target = event.target;
      const space = event.code === "Space";
      if (
        event.defaultPrevented ||
        event.altKey ||
        (target instanceof view.HTMLElement && target.isContentEditable) ||
        (target instanceof view.Element &&
          (target.closest("input, textarea, select, dialog, [role=dialog], [role=alertdialog]") ||
            (space &&
              target.closest(
                "button, a, [role=button], [role=link], [role=checkbox], [role=radio], [role=combobox]",
              ))))
      ) {
        return;
      }

      if (event.metaKey || event.ctrlKey) {
        if (!event.shiftKey && event.key.toLowerCase() === "z" && undoTidy())
          event.preventDefault();
        return;
      }
      if (!event.shiftKey) {
        const key = event.key.toLowerCase();
        if (key === "v") setMode("select");
        if (key === "h") setMode("pan");
        if (event.key === "Escape") {
          setSelectedThreadId(undefined);
          setCardSelection();
        }
      }
      if (!space) return;
      event.preventDefault();
      if (mode === "select") setSpaceHeld(true);
    };
    const release = () => {
      endDrag();
      setSpaceHeld(false);
      setShiftHeld(false);
    };
    const keyUp = (event: KeyboardEvent) => {
      altHeld.current = event.altKey;
      if (!event.shiftKey || event.key === "Shift") setShiftHeld(false);
      if (event.code === "Space") setSpaceHeld(false);
    };
    const visibilityChange = () => {
      if (owner.hidden) release();
    };
    owner.addEventListener("keydown", keyDown);
    owner.addEventListener("keyup", keyUp);
    owner.addEventListener("visibilitychange", visibilityChange);
    view.addEventListener("pointercancel", endDrag);
    view.addEventListener("blur", release);
    return () => {
      owner.removeEventListener("keydown", keyDown);
      owner.removeEventListener("keyup", keyUp);
      owner.removeEventListener("visibilitychange", visibilityChange);
      view.removeEventListener("pointercancel", endDrag);
      view.removeEventListener("blur", release);
    };
  }, [endDrag, mode, undoTidy, popupOpen, setCardSelection]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- receive board paste events unless an editor or dialog owns the paste
  useEffect(() => {
    const owner = surface.current?.ownerDocument;
    if (!owner) return;
    const paste = (event: ClipboardEvent) => {
      if (filePanelRef.current && event.composedPath().includes(filePanelRef.current)) return;
      if (!canEdit || event.defaultPrevented || !event.clipboardData) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          target.closest("textarea, input, dialog, [role=dialog], [role=alertdialog]"))
      )
        return;
      const files = [...event.clipboardData.files];
      if (files.length > 0) {
        const hasImages = files.some(isImage);
        const hasOtherFiles = files.some((file) => !isImage(file));
        if ((hasImages && !canUpload && !hasOtherFiles) || (!hasImages && !canUploadFiles)) return;
        event.preventDefault();
        const center = viewportCenter();
        void uploadDroppedFiles(files, { x: center.x - CARD_WIDTH / 2, y: center.y - 204 });
        return;
      }
      const markdown =
        event.clipboardData.getData("text/markdown") || event.clipboardData.getData("text/plain");
      if (!markdown.trim()) return;
      event.preventDefault();
      void addCard("note", markdown);
    };
    owner.addEventListener("paste", paste);
    return () => owner.removeEventListener("paste", paste);
  }, [canEdit, canUpload, canUploadFiles, uploadDroppedFiles, viewportCenter, addCard]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- route wheel events so cards only intercept panning when they can scroll
  useEffect(() => {
    const pane = surface.current?.querySelector<HTMLElement>(".react-flow__pane");
    if (!pane) return;
    return attachCanvasWheelRouting(pane);
  }, []);

  const onDrop = useStableCallback((event: DragEvent) => {
    if (!canEdit) return;
    const position = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY });
    if (event.dataTransfer.types.includes(CANVAS_SLICE_DRAG_TYPE)) {
      event.preventDefault();
      if (
        !selectedSlices.some(
          (slice) => canvasSliceKey(slice) === event.dataTransfer.getData(CANVAS_SLICE_DRAG_TYPE),
        )
      )
        return;
      void addPrompt({ x: position.x - CARD_WIDTH / 2, y: position.y }, selectedSlices).then(
        (saved) => {
          if (saved) setSlices([]);
        },
      );
      return;
    }
    const files = [...event.dataTransfer.files];
    if (files.length === 0) return;
    event.preventDefault();
    void uploadDroppedFiles(files, position);
  });

  const isValidConnection: NonNullable<CanvasFlowProps["isValidConnection"]> = (connection) => {
    if (!canEdit) return false;
    const source = nodesById.get(connection.source as CanvasNodeId);
    const target = nodesById.get(connection.target as CanvasNodeId);
    if (!source || !target || source.id === target.id) return false;
    const reconnecting = reconnectingEdgeRef.current;
    if (reconnecting) {
      const sameEndpoints =
        source.id === reconnecting.sourceNodeId && target.id === reconnecting.targetNodeId;
      if (reconnecting.edgeKind === "spawn") {
        return sameEndpoints && reconnecting.toolSummary?.status !== "running";
      }
      if (reconnecting.edgeKind !== "context") return false;
      const selectorKind = reconnecting.selector?.kind ?? "whole_card";
      if (selectorKind !== "whole_card" && source.id !== reconnecting.sourceNodeId) return false;
      if (
        !sameEndpoints &&
        (runningNodes.has(reconnecting.targetNodeId) || runningNodes.has(target.id))
      )
        return false;
      if (!canSupplyCanvasContext(source) || target.kind !== "prompt") return false;
      if (selectorKind === "whole_card") {
        return !incomingById
          .get(target.id)
          ?.some(
            (edge) =>
              edge.id !== reconnecting.id &&
              edge.sourceNodeId === source.id &&
              (edge.selector?.kind ?? "whole_card") === "whole_card",
          );
      }
      return true;
    }
    return (
      canSupplyCanvasContext(source) &&
      target.kind === "prompt" &&
      !incomingById
        .get(target.id)
        ?.some(
          (edge) =>
            edge.sourceNodeId === source.id &&
            (edge.selector?.kind ?? "whole_card") === "whole_card",
        )
    );
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window keydown and Electron menu listener for canvas sidebar toggle shortcut
  useEffect(() => {
    if (popupOpen) return;
    const toggle = () => setSidebarOpen(!sidebarOpen);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (
        event.target instanceof HTMLElement &&
        event.target.closest("[data-keybinding-capture]")
      ) {
        return;
      }
      if (
        isRichTextBoldShortcut(event, window.getSelection()) &&
        event.target instanceof HTMLElement &&
        event.target.closest('[data-composer-rich-text="true"]')
      ) {
        return;
      }
      if (!isSidebarToggleShortcut(event, keybindings)) return;
      event.preventDefault();
      event.stopPropagation();
      toggle();
    };
    window.addEventListener("keydown", onKeyDown, true);
    const unsubscribe = window.desktopBridge?.onMenuAction((action) => {
      if (action === "sidebar.toggle") toggle();
    });
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      unsubscribe?.();
    };
  }, [keybindings, setSidebarOpen, sidebarOpen, popupOpen]);

  const runningThreads = snapshot.nodes.flatMap((node) =>
    node.runStatus === "running" && node.backingThreadId ? [[node.id, node.backingThreadId]] : [],
  );
  const attentionByNodeId = useAtomValue(
    canvasAttentionAtom(JSON.stringify([environmentId, runningThreads])),
  );
  const { threads, settledThreads, looseCards, threadIdByNodeId } = deriveCanvasThreads(
    snapshot.nodes,
    snapshot.edges,
    runningNodes,
    unreadNodeIds,
    attentionByNodeId,
  );
  const activeFocusThreadId = hoveredThreadId ?? selectedThreadId;
  const focusedThread = activeFocusThreadId
    ? threads.find((thread) => thread.id === activeFocusThreadId)
    : undefined;

  const fitNodesInVisibleCanvas = useStableCallback(
    async (nodeIds: readonly string[], duration: number) => {
      const container = surface.current;
      if (!container || nodeIds.length === 0) return false;
      const targetIds = new Set<string>(nodeIds);
      let minX = Number.POSITIVE_INFINITY;
      let minY = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY;
      let maxY = Number.NEGATIVE_INFINITY;
      for (const node of nodes) {
        if (!targetIds.has(node.id)) continue;
        const width =
          node.measured?.width ??
          node.width ??
          (node.type === "server" ? SERVER_CARD_WIDTH : CARD_WIDTH);
        const height =
          node.measured?.height ??
          node.height ??
          (node.type === "server" ? SERVER_CARD_HEIGHT : DEFAULT_PROMPT_HEIGHT);
        minX = Math.min(minX, node.position.x);
        minY = Math.min(minY, node.position.y);
        maxX = Math.max(maxX, node.position.x + width);
        maxY = Math.max(maxY, node.position.y + height);
      }
      if (!Number.isFinite(minX) || !Number.isFinite(minY)) return false;
      const pad = 48;
      const boxW = Math.max(1, maxX - minX + pad * 2);
      const boxH = Math.max(1, maxY - minY + pad * 2);
      const leftInset = sidebarOpen && !compactSidebar ? 336 : 24;
      const rightInset = 24;
      const topInset = isElectron ? 104 : 68;
      const bottomInset = 92;
      const availW = Math.max(160, container.clientWidth - leftInset - rightInset);
      const availH = Math.max(160, container.clientHeight - topInset - bottomInset);
      const zoom = Math.min(1, Math.max(0.2, Math.min(availW / boxW, availH / boxH)));
      const centerX = (minX + maxX) / 2;
      const centerY = (minY + maxY) / 2;
      const x = leftInset + availW / 2 - centerX * zoom;
      const y = topInset + availH / 2 - centerY * zoom;
      const moved = await flow.setViewport({ x, y, zoom }, { duration });
      if (moved) void save({ viewport: { x, y, zoom } });
      return moved;
    },
  );

  const focusThread = useStableCallback((thread: CanvasThread) => {
    setSelectedThreadId(thread.id);
    if (compactSidebar) setCompactSidebarOpen(false);
    const duration = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 280;
    void fitNodesInVisibleCanvas(thread.nodeIds, duration);
  });

  const focusCard = useStableCallback((cardId: CanvasNodeId, hostCardId?: CanvasNodeId) => {
    markCardRead(cardId);
    const visibleTargetId = hostCardId ?? cardId;
    setSelectedThreadId(threadIdByNodeId.get(visibleTargetId));
    setCardSelection(visibleTargetId);
    if (compactSidebar) setCompactSidebarOpen(false);
    const duration = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 280;
    void fitNodesInVisibleCanvas([visibleTargetId], duration);
  });

  const [restoreFocus, setRestoreFocus] = useState<{
    id: CanvasNodeId;
    cardId?: CanvasNodeId;
    hostId?: CanvasNodeId;
  }>();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- React Flow must measure restored cards before fitting their new bounds.
  useEffect(() => {
    if (!restoreFocus) return;
    const thread = threads.find((entry) => entry.id === threadIdByNodeId.get(restoreFocus.id));
    if (
      !thread ||
      !thread.nodeIds.every((id) => nodeViews.get(id)?.measured || nodesById.get(id)?.height)
    )
      return;
    const frame = requestAnimationFrame(() => {
      setRestoreFocus(undefined);
      if (restoreFocus.cardId) focusCard(restoreFocus.cardId, restoreFocus.hostId);
      else focusThread(thread);
    });
    return () => cancelAnimationFrame(frame);
  }, [restoreFocus, threads, threadIdByNodeId, nodeViews, nodesById, focusCard, focusThread]);

  const unsettleThread = useStableCallback(
    async (thread: CanvasThread, cardId?: CanvasNodeId, hostId?: CanvasNodeId) => {
      clearSettleToast();
      if (queuedLayout.current.size && !(await flushLayout())) return;
      const delta = await saveChanges({ settle: { nodeIds: thread.nodeIds, settled: false } });
      if (!delta) return;
      setHoveredThreadId(undefined);
      setRestoreFocus({ id: thread.id, ...(cardId && { cardId }), ...(hostId && { hostId }) });
    },
  );
  const settleThread = useStableCallback(async (thread: CanvasThread) => {
    if (queuedLayout.current.size && !(await flushLayout())) return;
    const delta = await saveChanges({ settle: { nodeIds: thread.nodeIds, settled: true } });
    if (!delta) return;
    setSelectedThreadId((current) => (current === thread.id ? undefined : current));
    setHoveredThreadId((current) => (current === thread.id ? undefined : current));
    if (
      panel &&
      panel.kind !== "workspaceFile" &&
      delta.upsertNodes.some(
        (node) =>
          node.id === panel.sourceNodeId ||
          node.id === panel.fileNodeId ||
          node.id === panelDraft?.id,
      )
    )
      setPanel(undefined);
    clearSettleToast();
    const title = thread.title || gt`Untitled prompt`;
    settleToast.current = toastManager.add({
      type: "success",
      title: gt`Settled "${{ title }}"`,
      timeout: 8000,
      actionProps: { children: gt`Undo`, onClick: () => void unsettleThread(thread) },
    });
  });

  const file = popup ?? (panel?.kind === "workspaceFile" ? panel : undefined);
  const filePending = pendingPath !== null && pendingPath === file?.path;
  const pendingDot = filePending && (
    <span className="size-1.5 shrink-0 rounded-full bg-muted-foreground" aria-hidden="true" />
  );
  const viewerDefaultExplorerOpen =
    !popup && panel?.kind === "workspaceFile" ? (panel.explorerOpen ?? false) : false;
  const viewer = file && projectWorkspaceRoot && project && (
    <FilePreviewPanel
      key={popup ? "popup" : viewerDefaultExplorerOpen ? "dock-explorer" : "dock"}
      environmentId={environmentId}
      cwd={projectWorkspaceRoot}
      projectName={project.title}
      projectId={board.projectId}
      relativePath={file.path}
      threadRef={panelRef}
      keybindings={keybindings}
      availableEditors={serverConfig?.availableEditors ?? []}
      openInShortcutEnabled={false}
      revealLine={file.line ?? null}
      revealEndLine={file.endLine ?? null}
      revealRequestId={file.revealRequestId}
      defaultExplorerOpen={viewerDefaultExplorerOpen}
      onOpenFile={(path) => openWorkspaceFile({ path })}
      onNavigateFolder={(path, trail) => openWorkspaceFile({ path }, { folderTrail: trail })}
      folderTrail={file.folderTrail}
      onOpenMarkdownFile={(target) => openWorkspaceFile(target)}
      onPendingChange={(path, pending) => {
        setPendingPath((current) => (pending ? path : current === path ? null : current));
      }}
      selectedFilePending={filePending}
      workspaceMutationId={null}
    />
  );

  return (
    <CanvasContext
      value={{
        environmentId,
        activateCard,
        unreadNodeIds,
        markCardRead,
        markCardUnread,
        openPanel,
        openServerPreview,
        openWorkspaceFile,
        toggleFilesPanel,
        filesPanelOpen,
        showFiles: showProjectTools,
        showDiff: showProjectTools,
        comment,
        removeComment,
        commentsFor,
        projectId: board.projectId,
        cwd: projectWorkspaceRoot,
        defaultModelSelection,
        effortDisplay: settings.effortDisplay,
        sendShortcut: settings.sendShortcut,
        richTextEnabled: settings.composerRichTextEnabled,
        showSkillsInSlashMenu: settings.showSkillsInSlashMenu,
        getRememberedModelOptions,
        instanceEntries,
        modelOptionsByInstance,
        canEdit,
        canRun: canRun && !uploading,
        canCancelRun,
        canSteerRun,
        canUpload: canUpload && !uploading,
        canUploadFiles: canUploadFiles && !uploading,
        annotateImage: (card, pinId) => setAnnotating({ card, pinId }),
        capturePhoto,
        uploadImages,
        uploadFiles,
        generateImage,
        lastImageModel,
        nodesById,
        incomingById,
        outgoingContextById,
        artifactEdgesById,
        outputsBySource,
        changesBySource,
        tuckedPromptsById,
        canRollback,
        rollbackDiff,
        togglePin,
        tuckPrompt,
        untuckPrompt,
        runningNodes,
        cancellingNodes,
        highlightedBlocks,
        setHighlightedBlocks,
        selectedSlices,
        selectSlice,
        pullSlices,
        deleteNode,
        deleteEdge,
        saveNote,
        savePrompt,
        runPrompt,
        cancelRun,
        steerRun,
        panelTargetId:
          panel && panel.kind !== "file" && panel.kind !== "workspaceFile"
            ? panelDraft?.id
            : undefined,
        onNodeResizeStart,
        onNodeResize,
        onNodeResizeEnd,
        resetNodeHeight,
      }}
    >
      <div className="relative flex min-h-0 flex-1">
        <div
          ref={(element) => {
            surface.current = element;
            setSurfaceElement(element);
          }}
          data-canvas-surface
          data-canvas-mode={effectiveMode}
          data-canvas-shift-held={shiftHeld ? "" : undefined}
          data-canvas-reconnecting={reconnectingKind ?? undefined}
          className="@container relative min-h-0 min-w-0 flex-1"
          onPointerDownCapture={(event) => {
            // Clear selection before React Flow starts a marquee so re-selecting an already-selected card is not dropped.
            if (
              effectiveMode !== "select" ||
              event.button !== 0 ||
              event.shiftKey ||
              !(event.target instanceof Element) ||
              !event.target.classList.contains("react-flow__pane")
            )
              return;
            setCardSelection();
          }}
        >
          {isElectron && (
            <div aria-hidden className="drag-region absolute inset-x-0 top-0 z-10 h-9" />
          )}
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={NODE_TYPES}
            edgeTypes={EDGE_TYPES}
            onNodesChange={onNodesChange}
            onNodeDragStart={startDrag}
            onNodeDragStop={endDrag}
            onEdgesChange={useStableCallback(
              (changes: Parameters<NonNullable<CanvasFlowProps["onEdgesChange"]>>[0]) => {
                const selection = [...changes].filter((change) => change.type === "select");
                if (selection.length === 0) return;
                setSelectedEdges((current) => {
                  const next = new Set(current);
                  for (const { id, selected } of selection) {
                    if (selected) next.add(id);
                    else next.delete(id);
                  }
                  return next;
                });
              },
            )}
            onBeforeDelete={useStableCallback<
              Parameters<NonNullable<CanvasFlowProps["onBeforeDelete"]>>,
              Promise<boolean>
            >(async (selection) => {
              if (canEdit) {
                const selectedCardNodes = selection.nodes.filter(
                  (node): node is FlowCanvasNode => node.type !== "server",
                );
                const deleteNodeIds = selectedCardNodes
                  .filter(({ data }) => canDeleteNode(data.card.id))
                  .map(({ data }) => data.card.id);
                const protectedIds = new Set(
                  selectedCardNodes
                    .filter(({ data }) => !canDeleteNode(data.card.id))
                    .map(({ id }) => id),
                );
                const deleteEdgeIds = selection.edges.flatMap(({ data, source, target }) =>
                  data?.edge &&
                  !protectedIds.has(source) &&
                  !protectedIds.has(target) &&
                  data.edge.toolSummary?.status !== "running"
                    ? [data.edge.id]
                    : [],
                );
                if (deleteNodeIds.length || deleteEdgeIds.length)
                  await save({ deleteNodeIds, deleteEdgeIds });
              }
              return false;
            })}
            onPaneClick={useStableCallback(
              (event: Parameters<NonNullable<CanvasFlowProps["onPaneClick"]>>[0]) => {
                setSelectedThreadId(undefined);
                if (!pinned) setTargetId(undefined);
                if (effectiveMode === "select" && canEdit && event.detail === 2) {
                  const position = flow.screenToFlowPosition({
                    x: event.clientX,
                    y: event.clientY,
                  });
                  void addPrompt({ x: position.x - CARD_WIDTH / 2, y: position.y });
                }
              },
            )}
            onMoveStart={useStableCallback(() => {
              selectionToolbarRef.current?.onViewportStart();
              cancelViewportSave();
            })}
            onMove={useStableCallback(() => {
              selectionToolbarRef.current?.onViewportChange();
            })}
            onMoveEnd={useStableCallback<
              Parameters<NonNullable<CanvasFlowProps["onMoveEnd"]>>,
              void
            >((event, viewport) => {
              selectionToolbarRef.current?.onViewportEnd();
              if (!event) {
                cancelViewportSave();
                return;
              }
              if (canEdit) scheduleViewportSave(viewport);
            })}
            isValidConnection={useStableCallback(isValidConnection)}
            onConnect={useStableCallback<
              Parameters<NonNullable<CanvasFlowProps["onConnect"]>>,
              void
            >((connection) => {
              const target = nodesById.get(connection.target as CanvasNodeId);
              const source = nodesById.get(connection.source as CanvasNodeId);
              if (target && source && isValidConnection(connection)) {
                const sourceHandle = isCanvasHandleSide(connection.sourceHandle)
                  ? connection.sourceHandle
                  : undefined;
                const targetHandle = isCanvasHandleSide(connection.targetHandle)
                  ? connection.targetHandle
                  : undefined;
                void save({
                  upsertEdges: [
                    makeContextEdge(target, source.id, wholeCard, {
                      ...(sourceHandle && { sourceHandle }),
                      ...(targetHandle && { targetHandle }),
                    }),
                  ],
                });
              }
            })}
            onReconnectStart={useStableCallback<
              Parameters<NonNullable<CanvasFlowProps["onReconnectStart"]>>,
              void
            >((_event, edge) => {
              const existing = edge.data?.edge ?? null;
              reconnectingEdgeRef.current = existing;
              setReconnectingKind(existing?.edgeKind ?? null);
            })}
            onReconnect={useStableCallback<
              Parameters<NonNullable<CanvasFlowProps["onReconnect"]>>,
              void
            >((oldEdge, connection) => {
              const existing = oldEdge.data?.edge;
              if (!existing || !canEdit || !isValidConnection(connection)) return;
              if (
                !isCanvasHandleSide(connection.sourceHandle) ||
                !isCanvasHandleSide(connection.targetHandle)
              )
                return;
              const nextSource = connection.source as CanvasNodeId;
              const nextTarget = connection.target as CanvasNodeId;
              if (
                existing.sourceNodeId === nextSource &&
                existing.targetNodeId === nextTarget &&
                oldEdge.sourceHandle === connection.sourceHandle &&
                oldEdge.targetHandle === connection.targetHandle
              ) {
                return;
              }
              void save({
                upsertEdges: [
                  {
                    ...existing,
                    sourceNodeId: nextSource,
                    targetNodeId: nextTarget,
                    sourceHandle: connection.sourceHandle,
                    targetHandle: connection.targetHandle,
                  },
                ],
              });
            })}
            onReconnectEnd={useStableCallback<
              Parameters<NonNullable<CanvasFlowProps["onReconnectEnd"]>>,
              void
            >(() => {
              reconnectingEdgeRef.current = null;
              setReconnectingKind(null);
            })}
            onConnectEnd={useStableCallback<
              Parameters<NonNullable<CanvasFlowProps["onConnectEnd"]>>,
              void
            >((event, state) => {
              if (reconnectingEdgeRef.current) return;
              if (state.isValid || state.fromHandle?.type !== "source") return;
              const target = event.target;
              if (!(target instanceof Element) || !target.classList.contains("react-flow__pane"))
                return;
              const source = nodesById.get(state.fromNode?.id as CanvasNodeId);
              const point = "changedTouches" in event ? event.changedTouches[0] : event;
              if (!source || source.kind === "prompt" || !point) return;
              const drop = flow.screenToFlowPosition({ x: point.clientX, y: point.clientY });
              const sourceBox = occupied().find((box) => box.id === source.id);
              void addPrompt(promptPositionAtDrop(drop, sourceBox), [
                {
                  nodeId: source.id,
                  selector: wholeCard,
                  label: source.title ?? gt`Whole card`,
                },
              ]);
            })}
            onDragOver={(event) => {
              if (
                !canEdit ||
                !event.dataTransfer.types.some(
                  (type) =>
                    type === CANVAS_SLICE_DRAG_TYPE ||
                    ((canUpload || canUploadFiles) && type === "Files"),
                )
              )
                return;
              event.preventDefault();
              event.dataTransfer.dropEffect = "copy";
            }}
            onDrop={onDrop}
            defaultViewport={initialViewport}
            deleteKeyCode={canEdit && !popupOpen ? DELETE_KEYS : null}
            nodesConnectable={canEdit}
            edgesReconnectable={canEdit}
            reconnectRadius={12}
            selectionOnDrag={effectiveMode === "select"}
            selectionMode={SelectionMode.Partial}
            // React Flow v13 can leave autoPanOnSelection running after pointerup if panBy settles late.
            autoPanOnSelection={false}
            panOnDrag={effectiveMode === "pan" ? true : [1]}
            panActivationKeyCode={null}
            panOnScroll
            panOnScrollSpeed={1}
            selectionKeyCode={effectiveMode === "select" ? "Shift" : null}
            multiSelectionKeyCode="Shift"
            zoomOnDoubleClick={false}
            minZoom={0.2}
            maxZoom={2}
            proOptions={HIDDEN_ATTRIBUTION}
            ariaLabelConfig={{
              "node.a11yDescription.default": gt`Press Enter or Space to select a card. Press Delete to remove it or Escape to cancel.`,
              "node.a11yDescription.keyboardDisabled": gt`Select a card with Enter or Space, move it with the arrow keys, or remove it with Delete.`,
              "node.a11yDescription.ariaLiveMessage": ({ direction, x, y }) =>
                gt`Moved card ${{ direction }} to ${{ x }}, ${{ y }}.`,
              "edge.a11yDescription.default": gt`Press Enter or Space to select a wire. Press Delete to remove it or Escape to cancel.`,
              "controls.ariaLabel": gt`Canvas controls`,
              "controls.zoomIn.ariaLabel": gt`Zoom in`,
              "controls.zoomOut.ariaLabel": gt`Zoom out`,
              "minimap.ariaLabel": gt`Canvas minimap`,
              "handle.ariaLabel": gt`Wire handle`,
            }}
          >
            <Background />
            {guides && (
              <ViewportPortal>
                <svg
                  aria-hidden
                  className="pointer-events-none absolute top-0 left-0 z-10 size-px overflow-visible stroke-primary/70"
                  strokeDasharray="4 3"
                >
                  {guides.map((guide) => (
                    <line
                      key={guide.x1 === guide.x2 ? "x" : "y"}
                      {...guide}
                      vectorEffect="non-scaling-stroke"
                    />
                  ))}
                </svg>
              </ViewportPortal>
            )}
            <CanvasThreadFocusOverlay
              thread={focusedThread}
              nodes={cardNodes}
              {...(focusedThread &&
                focusedThread.id === selectedThreadId &&
                canEdit &&
                focusedThread.status !== "running" && { canSettle: true, onSettle: settleThread })}
            />
            <Controls
              position="bottom-right"
              orientation="horizontal"
              showInteractive={false}
              showFitView={false}
              className={cn("mb-[116px]! @max-[48rem]:mb-[260px]!", overlaySidebar && "invisible")}
            />
            <MiniMap
              position="bottom-right"
              className={cn("@max-[48rem]:mb-[160px]!", overlaySidebar && "invisible")}
              pannable
              zoomable
            />
          </ReactFlow>
          <CanvasSidebar
            key={board.id}
            environmentId={environmentId}
            board={board}
            projectTitle={isScratchCanvas ? gt`No project` : project?.title}
            snapshot={snapshot}
            threads={threads}
            settledThreads={settledThreads}
            onSettleThread={settleThread}
            onUnsettleThread={unsettleThread}
            unreadNodeIds={unreadNodeIds}
            unreadFailedNodeIds={unreadFailedNodeIds}
            attentionByNodeId={attentionByNodeId}
            runningNodes={runningNodes}
            onTogglePin={togglePin}
            looseCards={looseCards}
            open={sidebarOpen}
            selectedThreadId={selectedThreadId}
            selectedNodeIds={selectedCanvasNodeIds}
            canEdit={canEdit}
            canRename={actions.canRename}
            canRemove={actions.canRemove}
            electron={isElectron}
            onOpenChange={setSidebarOpen}
            onRename={actions.rename}
            onRenameThread={async (thread, title) => {
              const anchor = nodesById.get(thread.anchorNodeId);
              if (!anchor || !canEdit) return false;
              const trimmed = title.trim();
              if (!trimmed || trimmed === anchor.title) return true;
              return save({
                edit: { type: "renameThread", id: anchor.id, title: trimmed },
              });
            }}
            onRemove={actions.remove}
            onHoverThread={setHoveredThreadId}
            onSelectThread={focusThread}
            onFocusCard={focusCard}
          />
          <div
            ref={setToolbarElement}
            className={cn(
              "pointer-events-auto absolute right-3 z-20 flex @max-[32rem]:mt-13 items-center gap-1 rounded-xl border border-border bg-card/95 px-1.5 py-1 shadow-md backdrop-blur-md",
              sidebarOpen && "@max-[32rem]:invisible",
              isElectron ? "top-[var(--workspace-topbar-height)]" : "top-3",
            )}
          >
            <CanvasPanelButtons showFiles />
            <Button
              size="sm"
              variant="ghost-muted"
              aria-label={tidyLabel}
              disabled={!canEdit || visibleCards.length < 2 || tidying}
              onClick={tidy}
            >
              <LayoutGridIcon />
              <span className="hidden @min-[40rem]:inline">{tidyLabel}</span>
            </Button>
            <Button
              size="sm"
              variant="ghost-muted"
              aria-label={gt`Fit view`}
              onClick={() => {
                const duration = window.matchMedia("(prefers-reduced-motion: reduce)").matches
                  ? 0
                  : 240;
                void fitNodesInVisibleCanvas(
                  [...visibleCards.map((card) => card.id), ...serverNodes.map((node) => node.id)],
                  duration,
                );
              }}
            >
              <MaximizeIcon />
              <span className="hidden @min-[40rem]:inline">
                <T>Fit view</T>
              </span>
            </Button>
          </div>
          {canEdit && (
            <CanvasSelectionToolbar
              surface={surfaceElement}
              viewportRef={selectionToolbarRef}
              environmentId={environmentId}
              projectId={board.projectId}
              onSubmitComment={submitPassageComment}
            />
          )}
          <div
            className={cn(
              "pointer-events-none absolute inset-x-0 bottom-5 z-10 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] justify-items-center gap-y-2 px-2 [&>*]:col-start-2 [&>*]:min-w-0",
              overlaySidebar && "invisible",
              sidebarOpen && !compactSidebar
                ? "@min-[48rem]:grid-cols-[minmax(296px,1fr)_auto_minmax(164px,1fr)]"
                : "@min-[48rem]:grid-cols-[minmax(0,1fr)_auto_minmax(164px,1fr)]",
            )}
          >
            {contextCards.length >= 2 && (
              <div
                role="region"
                aria-label={gt`Canvas selection`}
                className="pointer-events-auto flex items-center gap-2 rounded-xl border border-border bg-card p-2 pl-3 text-sm shadow-lg"
              >
                <span>
                  {prompts || placeholders
                    ? gt`${{ count: contextCards.length }} cards`
                    : gt`${{ count: contextCards.length }} cards selected`}
                  {prompts > 0 && (
                    <>
                      {" "}
                      ·{" "}
                      {gt`${plural({ prompts }, { one: part`${{ prompts }} prompt skipped`, other: part`${{ prompts }} prompts skipped` })}`}
                    </>
                  )}
                  {placeholders > 0 && (
                    <>
                      {" "}
                      ·{" "}
                      {gt`${plural({ placeholders }, { one: part`${{ placeholders }} placeholder skipped`, other: part`${{ placeholders }} placeholders skipped` })}`}
                    </>
                  )}
                </span>
                <Button size="sm" disabled={!canEdit} onClick={promptFromSelection}>
                  <PlusIcon />
                  <T>New prompt</T>
                </Button>
                <Button
                  size="icon-sm"
                  variant="ghost-muted"
                  aria-label={gt`Clear card selection`}
                  onClick={() => setCardSelection()}
                >
                  <XIcon />
                </Button>
              </div>
            )}
            {selectedSlices.length > 0 && (
              <div
                role="region"
                aria-label={gt`Canvas selection`}
                className="pointer-events-auto flex max-w-3/4 flex-wrap items-center justify-center gap-2 rounded-xl border border-border bg-card p-2 shadow-lg"
              >
                <CanvasPanelButtons />
                <ul className="flex max-w-80 flex-wrap gap-1">
                  {selectedSlices.map((slice) => (
                    <li
                      key={canvasSliceKey(slice)}
                      className="max-w-48 truncate rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground"
                    >
                      {slice.label}
                    </li>
                  ))}
                </ul>
                <Button
                  size="sm"
                  disabled={!canEdit}
                  onClick={() => void pullSlices(selectedSlices)}
                >
                  <ArrowRightToLineIcon />
                  {selectedSlices.length === 1
                    ? gt`Pull 1 slice into Prompt`
                    : gt`Pull ${{ count: selectedSlices.length }} slices into Prompt`}
                  <span aria-hidden>]→</span>
                </Button>
                {canRun && canEdit && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void pullSlices(selectedSlices, "image")}
                  >
                    <ImagePlusIcon />
                    <T>Generate image</T>
                  </Button>
                )}
                <Button size="sm" variant="ghost-muted" onClick={() => setSlices([])}>
                  <T>Clear</T>
                </Button>
              </div>
            )}
            <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-2">
              <div className="flex items-center rounded-lg border border-border bg-card shadow-sm">
                <Button
                  size="icon"
                  variant={effectiveMode === "select" ? "secondary" : "ghost"}
                  aria-pressed={effectiveMode === "select"}
                  aria-label={selectLabel}
                  title={selectLabel}
                  onClick={() => setMode("select")}
                >
                  <MousePointer2Icon />
                </Button>
                <Button
                  size="icon"
                  variant={effectiveMode === "pan" ? "secondary" : "ghost"}
                  aria-pressed={effectiveMode === "pan"}
                  aria-label={panLabel}
                  title={panLabel}
                  onClick={() => setMode("pan")}
                >
                  <HandIcon />
                </Button>
              </div>
              <Button
                disabled={!canEdit}
                onClick={() => void addPrompt(centeredCardPosition(viewportCenter(), occupied()))}
              >
                <PlusIcon />
                <T>Prompt</T>
              </Button>
              <div className="flex flex-wrap items-center justify-center rounded-lg border border-border bg-card shadow-sm">
                <Button variant="ghost" disabled={!canEdit} onClick={() => void addCard("note")}>
                  <StickyNoteIcon />
                  <T>Note</T>
                </Button>
                <Button
                  variant="ghost"
                  disabled={!canEdit || (!canUpload && !canRun)}
                  onClick={() => void addCard("image")}
                >
                  <ImagePlusIcon />
                  <T>Image</T>
                </Button>
                <Button
                  variant="ghost"
                  disabled={!canEdit || !canUploadFiles}
                  onClick={() => void addCard("file")}
                >
                  <PaperclipIcon />
                  <T>File</T>
                </Button>
                <Button
                  variant="ghost"
                  disabled={!canEdit || !canUpload || uploading}
                  onClick={() => capturePhoto()}
                >
                  <CameraIcon />
                  <T>Camera</T>
                </Button>
                <Button
                  variant="ghost"
                  disabled={!canEdit || !canImport}
                  onClick={() => setImportOpen(true)}
                >
                  <ImportIcon />
                  {gt`Import session`}
                </Button>
              </div>
            </div>
          </div>
          {shownPreviewMiniPlayer ? (
            <CanvasPreviewMiniPlayer
              key={previewMiniPlayerSourceKey(shownPreviewMiniPlayer.source)}
              threadRef={panelRef}
              miniPlayer={shownPreviewMiniPlayer}
              surfaceElement={surfaceElement}
              toolbarElement={toolbarElement}
              onOpenInPanel={(source) => {
                if (source.kind !== "browser") return;
                setActivePreviewTab(panelRef, source.tabId);
                if (compactSidebar) setCompactSidebarOpen(false);
                setPanel({ kind: "browser" });
              }}
            />
          ) : null}
        </div>
        {popup && (
          <Dialog
            open
            onOpenChange={(open) => {
              if (!open) {
                ++fileRequestIdRef.current;
                setPopup(undefined);
              }
            }}
          >
            <DialogPopup
              bottomStickOnMobile={false}
              className="h-[85dvh] w-[85vw] max-w-6xl overflow-hidden"
            >
              <div className="flex shrink-0 items-center gap-2 border-b py-2 ps-4 pe-12">
                <DialogTitle className="min-w-0" title={popup.path ?? project?.title ?? gt`Files`}>
                  <span className="block truncate">
                    {popup.path
                      ? fileBasename(popup.path) || popup.path
                      : (project?.title ?? gt`Files`)}
                  </span>
                </DialogTitle>
                {pendingDot}
                {popup.line != null && (
                  <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
                    {"L" + popup.line}
                    {popup.endLine && popup.endLine > popup.line ? "–" + popup.endLine : ""}
                  </span>
                )}
                <div className="ms-auto shrink-0">
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => {
                      setPanel(popup);
                      setPopup(undefined);
                    }}
                  >
                    <PanelRightIcon />
                    {gt`Dock to side`}
                  </Button>
                </div>
              </div>
              <div className="flex min-h-0 flex-1 flex-col">
                <Suspense>{viewer}</Suspense>
              </div>
            </DialogPopup>
          </Dialog>
        )}
        {panel && (
          <PreviewPanelShell mode="inline" widthStorageKey="canvas-panel-width">
            <div className="flex shrink-0 items-center gap-1 border-b border-border px-2 py-1">
              {panel.kind === "workspaceFile" ? (
                <>
                  <span className="text-xs font-medium">{panel.path ? gt`File` : gt`Files`}</span>
                  {pendingDot}
                  {panel.path !== null && (
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => {
                        setPopup(panel);
                        setPanel(undefined);
                      }}
                    >
                      <Maximize2Icon />
                      {gt`Open in popup`}
                    </Button>
                  )}
                </>
              ) : panel.kind === "file" ? (
                <span className="min-w-0 truncate text-xs font-medium">{gt`File`}</span>
              ) : (
                <>
                  {panel.kind === "browser" ? gt`Browser` : gt`Diff`} →
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={!panelDraft}
                    onClick={() => {
                      if (panelDraft)
                        void flow.fitView({
                          nodes: [{ id: panelDraft.id }],
                          maxZoom: 1,
                          padding: 0.2,
                        });
                    }}
                  >
                    {panelDraft ? gt`Prompt` : gt`New prompt card`}
                  </Button>
                  {panelDraft && (
                    <Button
                      size="icon-xs"
                      variant="ghost-muted"
                      aria-label={gt`New prompt card`}
                      title={gt`New prompt card`}
                      onClick={() => setTargetId(undefined)}
                    >
                      <PlusIcon />
                    </Button>
                  )}
                </>
              )}
              <div className="ml-auto">
                <Button
                  size="icon-sm"
                  variant="ghost-muted"
                  aria-label={gt`Close`}
                  onClick={() => {
                    if (panel.kind === "workspaceFile") ++fileRequestIdRef.current;
                    setPanel(undefined);
                  }}
                >
                  <XIcon />
                </Button>
              </div>
            </div>
            <div
              ref={filesPanelOpen ? filePanelRef : undefined}
              className="flex min-h-0 flex-1 flex-col"
              onKeyDown={(event) => {
                // React Flow listens natively on document and acts on modified Backspace/Delete even inside inputs.
                if (filesPanelOpen && DELETE_KEYS.includes(event.key)) {
                  event.nativeEvent.stopPropagation();
                }
              }}
            >
              <Suspense>
                {panel.kind === "workspaceFile" ? (
                  viewer
                ) : panel.kind === "file" && panelFileCard?.fileAttachmentId ? (
                  <AttachmentFilePreview
                    name={panelFileCard.fileName ?? gt`File`}
                    mimeType={panelFileCard.fileMimeType ?? "application/octet-stream"}
                    sizeBytes={panelFileCard.fileSizeBytes ?? 0}
                    htmlRender={panelFileCard.htmlRenderHeight !== undefined}
                    {...(panelFileCard.backingThreadId && {
                      threadRef: { environmentId, threadId: panelFileCard.backingThreadId },
                    })}
                    asset={{
                      environmentId,
                      attachmentId: panelFileCard.fileAttachmentId,
                    }}
                  />
                ) : panel.kind === "browser" ? (
                  <PreviewPanel
                    mode="embedded"
                    threadRef={panelRef}
                    visible
                    onAttachAnnotation={canEdit ? attachPreview : null}
                    onPictureInPicture={() => setPanel(undefined)}
                  />
                ) : (
                  <DiffPanel
                    mode="embedded"
                    threadRef={panelRef}
                    visible
                    workspaceMutationId={null}
                    composerDraftTarget={panelRef}
                    canvas={{
                      ref: panelRef,
                      projectId: board.projectId,
                      version: panel.version,
                      reviewTarget,
                    }}
                  />
                )}
              </Suspense>
            </div>
          </PreviewPanelShell>
        )}
        {importOpen && canEdit && canImport && (
          <ImportSessionDialog
            board={board}
            environmentId={environmentId}
            isScratch={isScratchCanvas}
            flushLayout={flushLayout}
            onClose={() => setImportOpen(false)}
            onImported={({ delta, focusNodeId }) => {
              acceptDelta(delta);
              setImportOpen(false);
              const duration = window.matchMedia("(prefers-reduced-motion: reduce)").matches
                ? 0
                : 320;
              requestAnimationFrame(() => {
                void flow
                  .fitView({
                    nodes: [{ id: focusNodeId }],
                    padding: 0.2,
                    maxZoom: 1,
                    duration,
                  })
                  .then((focused) => {
                    if (focused) {
                      void save({ viewport: flow.getViewport() });
                      return;
                    }
                    const target = delta.upsertNodes.find(({ id }) => id === focusNodeId);
                    if (!target) return;
                    void flow
                      .setCenter(
                        target.position.x + (target.width ?? CARD_WIDTH) / 2,
                        target.position.y + (target.height ?? 250) / 2,
                        { zoom: 0.85, duration },
                      )
                      .then((centered) => {
                        if (centered) void save({ viewport: flow.getViewport() });
                      });
                  });
              });
            }}
          />
        )}
      </div>
      {annotating && (
        <CanvasImageAnnotatorDialog
          card={annotating.card}
          pinId={annotating.pinId}
          onClose={() => setAnnotating(undefined)}
          onSave={async (imageSketch, file) => {
            if (!canEdit || !canUpload) return false;
            const id = annotating.card.id;
            if (!file) return flushLayout({ type: "restoreImage", id });
            const upload = (await imageUpload(file)) ?? (await prepareImage(file));
            if (!upload) {
              toastManager.add({
                type: "error",
                title: gt`Could not prepare PNG. Try a smaller image.`,
              });
              return false;
            }
            const result = await persistAttachments({
              environmentId,
              input: {
                threadId: ThreadId.make(board.id),
                messageId: newMessageId(),
                attachments: [upload],
              },
            });
            const attachment = result._tag === "Success" && result.value.attachments[0];
            if (!attachment || attachment.type !== "image") {
              toastManager.add({ type: "error", title: gt`Could not upload images` });
              return false;
            }
            return flushLayout({
              type: "saveSketch",
              id,
              imageAttachmentId: attachment.id,
              imageName: attachment.name,
              imageMimeType: attachment.mimeType,
              imageSketch,
            });
          }}
        />
      )}
      <CameraCaptureDialog
        open={camera !== null}
        onClose={() => setCamera(null)}
        onCapture={(file) => {
          const target = camera?.target;
          const center = viewportCenter();
          void uploadImages(
            [file],
            target ? target.position : { x: center.x - CARD_WIDTH / 2, y: center.y - 204 },
            target,
          );
        }}
      />
    </CanvasContext>
  );
}
