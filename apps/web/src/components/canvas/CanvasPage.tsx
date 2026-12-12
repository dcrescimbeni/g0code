import * as Schema from "effect/Schema";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { CanvasBriefPanel, briefSources } from "./CanvasBriefPanel";
import { applyCanvasDelta } from "@t3tools/client-runtime/state/canvas";
import {
  briefMention,
  CARD_WIDTH,
  isCanvasNodeVisible,
  placeCanvasCard,
  placeCanvasChild,
} from "@t3tools/shared/canvasGraph";
import { useAtomValue } from "@effect/atom-react";
import {
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
  ThreadId,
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
  type EnvironmentId,
  type ModelSelection,
  type ProviderInstanceId,
  type ProviderOptionSelections,
  type UploadChatAttachment,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { useNavigate } from "@tanstack/react-router";
import {
  Background,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type EdgeTypes,
  type NodeTypes,
  type OnNodesChange,
  type ReactFlowProps,
  type ResizeParams,
} from "@xyflow/react";
import { AsyncResult } from "effect/reactivity";
import { T, useGT } from "gt-react";
import {
  FileTextIcon,
  ArrowRightToLineIcon,
  LayersIcon,
  ImagePlusIcon,
  MaximizeIcon,
  PlusIcon,
  StickyNoteIcon,
  Trash2Icon,
} from "lucide-react";
import { useEffect, useRef, useState, type DragEvent } from "react";

import {
  classifyComposerAttachmentFile,
  normalizeComposerImageFileMimeType,
} from "~/components/chat/composerAttachmentFiles";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { SidebarInset, SidebarTrigger, useSidebar } from "~/components/ui/sidebar";
import { toastManager } from "~/components/ui/toast";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { useComposerDraftStore } from "~/composerDraftStore";
import { isElectron } from "~/env";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import { useStableCallback } from "~/hooks/useStableCallback";
import { prepareImageForAttachment, readFileAsDataUrl } from "~/lib/imageCompression";
import { newMessageId } from "~/lib/utils";
import { getAppModelOptionsForInstance } from "~/modelSelection";
import { providerInstanceEntriesFor } from "~/providerInstances";
import { canvasEnvironment, persistCanvasAttachments } from "~/state/canvas";
import { environmentProjects } from "~/state/projects";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";

import {
  CanvasContext,
  canvasSliceKey,
  type CanvasResizeDirection,
  type FlowCanvasEdge,
  type FlowCanvasNode,
} from "./canvasContext";
import {
  bundleCanvasSlices,
  CANVAS_SLICE_DRAG_TYPE,
  makeCanvasNode,
  makeContextEdge,
  wholeCard,
  type CanvasSlice,
} from "./canvasGraph";
import { CanvasArrowEdge } from "./edges/CanvasArrowEdge";
import { DiffNode } from "./nodes/DiffNode";
import { ImageNode } from "./nodes/ImageNode";
import { NoteNode } from "./nodes/NoteNode";
import { PromptNode } from "./nodes/PromptNode";
import { ResponseNode } from "./nodes/ResponseNode";
import { ZettelNode } from "./nodes/ZettelNode";
import { useCanvasBoardActions } from "./useCanvasBoardActions";
import "./canvas.css";

const SeenBriefIds = Schema.Array(Schema.String);
const NODE_TYPES = {
  prompt: PromptNode,
  note: NoteNode,
  image: ImageNode,
  response: ResponseNode,
  diff: DiffNode,
  zettel: ZettelNode,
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

type Position = CanvasNode["position"];
type LayoutPatch = Omit<CanvasLayoutPatch, "id">;
type NodeView = Pick<FlowCanvasNode, "selected" | "measured" | "dragging" | "resizing"> & {
  position?: Position;
  width?: number;
  height?: number;
};
type CanvasFlowProps = ReactFlowProps<FlowCanvasNode, FlowCanvasEdge>;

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
  if (!prepared.ok) return null;
  const image = prepared.file;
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

export function CanvasPage({
  environmentId,
  canvasId,
}: {
  environmentId: EnvironmentId;
  canvasId: CanvasId;
}) {
  const board = useAtomValue(canvasEnvironment.board({ environmentId, input: { canvasId } }));
  const event = AsyncResult.getOrElse(board, () => null);
  return (
    <SidebarInset className="h-dvh min-w-0 overflow-hidden">
      {event?.type === "snapshot" ? (
        <ReactFlowProvider key={JSON.stringify([environmentId, canvasId])}>
          <CanvasSurface environmentId={environmentId} streamed={event.snapshot} />
        </ReactFlowProvider>
      ) : (
        <>
          <WorkspacePageHeader electron={isElectron}>
            <SidebarTrigger />
            <T>Canvas</T>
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
}: {
  environmentId: EnvironmentId;
  streamed: CanvasSnapshot;
}) {
  const gt = useGT();
  const flow = useReactFlow<FlowCanvasNode, FlowCanvasEdge>();
  const navigate = useNavigate();
  const sidebar = useSidebar();
  const surface = useRef<HTMLDivElement>(null);
  const queuedLayout = useRef(new Map<CanvasNodeId, LayoutPatch>());
  const layoutTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const resizingNodes = useRef(new Map<CanvasNodeId, boolean>());
  const rememberedModelOptions = useRef(new Map<string, ProviderOptionSelections>());
  const promptSaves = useRef(new Map<CanvasNodeId, Promise<boolean>>());
  const stickyActiveProvider = useComposerDraftStore((store) => store.stickyActiveProvider);
  const stickyModelSelectionByProvider = useComposerDraftStore(
    (store) => store.stickyModelSelectionByProvider,
  );
  const [briefOpen, setBriefOpen] = useState(false);
  const [committed, setCommitted] = useState<CanvasSnapshot>();
  const [nodeViews, setNodeViews] = useState<ReadonlyMap<string, NodeView>>(() => new Map());
  const [selectedEdges, setSelectedEdges] = useState<ReadonlySet<string>>(() => new Set());
  const [slices, setSlices] = useState<
    readonly (CanvasSlice & { noteBody?: string; diffVersion?: number })[]
  >([]);
  const [newEditorId, setNewEditorId] = useState<CanvasNodeId>();
  const [uploading, setUploading] = useState(false);
  const [title, setTitle] = useState<string>();
  const [collapsing, setCollapsing] = useState(false);
  const snapshot = committed && committed.revision > streamed.revision ? committed : streamed;
  const briefCount = snapshot.brief?.entries.filter((item) => !item.dismissed).length ?? 0;
  const { board } = snapshot;
  const [seenBriefIds, setSeenBriefIds] = useLocalStorage(
    `canvas-brief-seen:${environmentId}:${board.id}`,
    [],
    SeenBriefIds,
  );
  const suggestions =
    snapshot.brief?.entries.filter((entry) => !entry.dismissed && entry.status === "suggested") ??
    [];
  const unseen = new Set(
    suggestions.filter((entry) => !seenBriefIds.includes(entry.id)).map((entry) => entry.id),
  );
  const markBriefSeen = useStableCallback(() =>
    setSeenBriefIds(suggestions.map((entry) => entry.id)),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- persist the read marker after the panel has been open long enough to read changes.
  useEffect(() => {
    if (!briefOpen || !unseen.size || !snapshot.brief?.updatedAt) return;
    const timer = window.setTimeout(markBriefSeen, 8000);
    return () => window.clearTimeout(timer);
  }, [briefOpen, unseen.size, snapshot.brief?.updatedAt, markBriefSeen]);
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
  const canEdit = useAtomValue(canvasEnvironment.saveGraph.permissionAtom(environmentId));
  const canRun = useAtomValue(canvasEnvironment.runPrompt.permissionAtom(environmentId));
  const canUpload = useAtomValue(persistCanvasAttachments.permissionAtom(environmentId));
  const canRollback = useAtomValue(canvasEnvironment.rollbackDiff.permissionAtom(environmentId));
  const canCollapse = useAtomValue(
    canvasEnvironment.collapseToZettel.permissionAtom(environmentId),
  );
  const canExpandZettel = useAtomValue(
    canvasEnvironment.expandZettel.permissionAtom(environmentId),
  );
  const rollbackDiffCommand = useAtomCommand(canvasEnvironment.rollbackDiff);
  const collapseZettelCommand = useAtomCommand(canvasEnvironment.collapseToZettel);
  const expandZettelCommand = useAtomCommand(canvasEnvironment.expandZettel);
  const saveGraph = useAtomCommand(canvasEnvironment.saveGraph);
  const dispatch = useAtomCommand(canvasEnvironment.runPrompt);
  const persistAttachments = useAtomCommand(persistCanvasAttachments);
  const actions = useCanvasBoardActions(environmentId, board);

  const nodesById = new Map(snapshot.nodes.map((node) => [node.id, node]));
  const visibleCards = snapshot.nodes.filter(isCanvasNodeVisible);
  const visibleIds = new Set(visibleCards.map(({ id }) => id));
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
  for (const edge of snapshot.edges) {
    if (edge.toolSummary?.status === "running") {
      runningNodes.add(edge.sourceNodeId);
      runningNodes.add(edge.targetNodeId);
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
  const selectedCards = visibleCards.filter(
    ({ id, kind }) => kind !== "zettel" && nodeViews.get(id)?.selected,
  );
  const selectedNodeIds = selectedCards.map(({ id }) => id);
  const showCollapse = canEdit && canCollapse && selectedNodeIds.length >= 2;
  const canCollapseSelection = selectedCards.every(
    ({ id, runStatus }) => runStatus !== "running" && !runningNodes.has(id),
  );

  const nodes: FlowCanvasNode[] = visibleCards.map((card) => ({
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
    draggable: canEdit && !runningNodes.has(card.id),
    ...nodeViews.get(card.id),
  }));
  const edges: FlowCanvasEdge[] = snapshot.edges
    .filter(
      ({ sourceNodeId, targetNodeId }) =>
        visibleIds.has(sourceNodeId) && visibleIds.has(targetNodeId),
    )
    .map((edge) => ({
      id: edge.id,
      type: "canvasArrow",
      source: edge.sourceNodeId,
      target: edge.targetNodeId,
      sourceHandle: edge.edgeKind === "changes" ? "changes-out" : (edge.sourceHandle ?? null),
      targetHandle: edge.edgeKind === "changes" ? "changes-in" : (edge.targetHandle ?? null),
      markerEnd: edge.edgeKind === "context" ? CONTEXT_MARKER : OUTPUT_MARKER,
      data: { edge },
      selected: selectedEdges.has(edge.id),
    }));

  const acceptDelta = (delta: CanvasDelta) =>
    setCommitted((current) => {
      const base = current && current.revision > streamed.revision ? current : streamed;
      return applyCanvasDelta(base, delta) ?? current;
    });
  const save = async (input: Omit<CanvasSaveGraphInput, "canvasId">) => {
    if (!canEdit) return false;
    const result = await saveGraph({ environmentId, input: { canvasId: board.id, ...input } });
    if (result._tag === "Success") {
      acceptDelta(result.value);
      return true;
    }
    toastManager.add({ type: "error", title: gt`Could not save canvas changes` });
    return false;
  };

  const acceptCanvasUpdate = (result: AtomCommandResult<CanvasDelta, unknown>) => {
    if (result._tag === "Success") {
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
    const pending = [...queuedLayout.current];
    queuedLayout.current.clear();
    const layout = pending.map(([id, patch]) => ({ id, ...patch }));
    if (!layout.length && !edit) return true;
    const saved = await save({ layout, ...(edit && { edit }) });
    setNodeViews((current) => {
      const next = new Map(current);
      for (const [id, patch] of pending) {
        const view = next.get(id);
        if (!view) continue;
        const nextView = { ...view };
        if (patch.position !== undefined && nextView.position === patch.position) {
          delete nextView.position;
        }
        if (patch.width !== undefined && nextView.width === patch.width) {
          delete nextView.width;
        }
        if (
          patch.height === null ||
          (patch.height !== undefined && nextView.height === patch.height)
        ) {
          delete nextView.height;
        }
        next.set(id, nextView);
      }
      return next;
    });
    return saved;
  });

  const scheduleLayoutSave = () => {
    clearTimeout(layoutTimer.current);
    layoutTimer.current = setTimeout(() => {
      void flushLayout();
    }, LAYOUT_SAVE_DELAY);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- flushes the final drag/resize geometry if the user leaves before its save timer fires
  useEffect(
    () => () => {
      void flushLayout();
    },
    [flushLayout],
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

  const collapseSelection = useStableCallback(async () => {
    if (!showCollapse || !canCollapseSelection || collapsing) return;
    setCollapsing(true);
    await flushLayout();
    const result = await collapseZettelCommand({
      environmentId,
      input: { canvasId: board.id, nodeIds: selectedNodeIds },
    });
    setCollapsing(false);
    if (!acceptCanvasUpdate(result)) return;
    const ids = new Set(selectedNodeIds);
    setNodeViews((current) => new Map([...current].filter(([id]) => !ids.has(id as CanvasNodeId))));
    setSlices((current) => current.filter(({ nodeId }) => !ids.has(nodeId)));
  });

  const expandZettel = useStableCallback(async (zettelNodeId: CanvasNodeId) => {
    if (!canExpandZettel) return false;
    await flushLayout();
    const result = await expandZettelCommand({
      environmentId,
      input: { canvasId: board.id, zettelNodeId },
    });
    return acceptCanvasUpdate(result);
  });

  const renameZettel = useStableCallback((id: CanvasNodeId, title: string) => {
    const node = nodesById.get(id);
    if (node?.kind !== "zettel" || !title.trim()) return Promise.resolve(false);
    return save({
      edit: { type: "renameZettel", id, title: title.trim() },
    });
  });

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

  const saveVisibleCard = async (
    card: CanvasNode,
    changes: Omit<CanvasSaveGraphInput, "canvasId"> = { createNodes: [card] },
  ) => {
    const view = flow.getViewport();
    const shift = (start: number, size: number, available: number) =>
      start < 24 ? 24 - start : Math.min(0, available - start - size * view.zoom - 24);
    const bounds = surface.current;
    const dx = bounds
      ? shift(view.x + card.position.x * view.zoom, card.width ?? CARD_WIDTH, bounds.clientWidth)
      : 0;
    const dy = bounds
      ? shift(view.y + card.position.y * view.zoom, card.height ?? 240, bounds.clientHeight)
      : 0;
    const viewport = dx || dy ? { ...view, x: view.x + dx, y: view.y + dy } : undefined;
    const saved = await save({
      ...changes,
      ...(viewport && { viewport }),
    });
    if (saved && viewport) void flow.setViewport(viewport);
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
    return image?.kind === "image"
      ? saveVisibleCard({ ...prompt, position }, { edit, layout: [{ id, position }] })
      : save({ edit });
  });

  const onNodeResizeStart = useStableCallback((nodeId: CanvasNodeId) => {
    resizingNodes.current.set(nodeId, false);
  });

  const onNodeResize = useStableCallback((nodeId: CanvasNodeId) => {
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
      if (!didResize || !canEdit || runningNodes.has(nodeId)) return;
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
    if (!canEdit || runningNodes.has(nodeId)) return false;
    const node = nodesById.get(nodeId);
    if (!node) return false;
    const existing = queuedLayout.current.get(nodeId);
    if (existing) {
      queuedLayout.current.set(nodeId, { ...existing, height: null });
      await flushLayout();
      return true;
    }
    setNodeViews((current) => {
      const view = current.get(nodeId);
      if (!view || view.height === undefined) return current;
      const next = new Map(current);
      const { height: _height, ...rest } = view;
      next.set(nodeId, rest);
      return next;
    });
    if (node.height === undefined) return true;
    return save({ layout: [{ id: nodeId, height: null }] });
  });

  const onNodesChange = useStableCallback<Parameters<OnNodesChange<FlowCanvasNode>>, void>(
    (changes) => {
      const batch = [...changes].filter(
        (change) =>
          change.type === "select" || change.type === "dimensions" || change.type === "position",
      );
      if (batch.length === 0) return;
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
        if (!card || runningNodes.has(card.id)) continue;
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

  const viewportCenter = useStableCallback(() => {
    const bounds = surface.current?.getBoundingClientRect();
    return bounds
      ? flow.screenToFlowPosition({
          x: bounds.left + bounds.width / 2,
          y: bounds.top + bounds.height / 2,
        })
      : { x: 120, y: 180 };
  });

  const addCard = useStableCallback(async (kind: "note" | "image", markdown: string = "") => {
    if (!canEdit) return;
    const center = viewportCenter();
    const position = placeCanvasCard(
      { x: center.x - CARD_WIDTH / 2, y: center.y - 110 },
      occupied(),
    );
    const card = makeCanvasNode(board.id, kind, position);
    if (!markdown) setNewEditorId(card.id);
    await saveVisibleCard(kind === "note" ? { ...card, markdown } : card);
  });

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
    async (position: Position, context: readonly CanvasSlice[] = [], generate = false) => {
      const base = makeCanvasNode(board.id, "prompt", position);
      const prompt = generate
        ? { ...base, imageAspectRatio: "auto" as const }
        : defaultModelSelection
          ? { ...base, modelSelection: defaultModelSelection }
          : base;
      const edges = bundleCanvasSlices(prompt, context);
      if (generate) setNewEditorId(prompt.id);
      const changes = { createNodes: [prompt], upsertEdges: edges };
      return generate || briefOpen ? saveVisibleCard(prompt, changes) : save(changes);
    },
  );

  const pullSlices = useStableCallback(
    async (context: readonly CanvasSlice[], generate = false) => {
      const boxes = occupied();
      const ids = new Set<string>(context.map((slice) => slice.nodeId));
      const sources = boxes.filter((box) => ids.has(box.id));
      if (!sources.length) return false;
      const position = placeCanvasChild(sources, boxes);
      const saved = await addPrompt(position, context, generate);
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
    return (
      node &&
      !runningNodes.has(id) &&
      !node.zettelChildNodeIds?.length &&
      !tuckedPromptsById.has(id)
    );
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

  const savePrompt = useStableCallback(
    (
      id: CanvasNodeId,
      changes: Pick<CanvasNode, "promptText" | "modelSelection" | "imageAspectRatio">,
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
        return save({
          ...(changes.modelSelection && !node.imageAspectRatio
            ? { defaultModelSelection: changes.modelSelection }
            : {}),
          edit: { type: "prompt", id, ...changes },
        });
      };
      const pending = promptSaves.current.get(id);
      const next = pending ? pending.then(write) : write();
      promptSaves.current.set(id, next);
      void next.then(() => {
        if (promptSaves.current.get(id) === next) promptSaves.current.delete(id);
      });
      return next;
    },
  );

  const runPrompt = useStableCallback(
    async (promptNodeId: CanvasNodeId, promptText: string, modelSelection: ModelSelection) => {
      if (briefMention.test(promptText) && !briefCount)
        return gt`Add an entry to the brief before using @brief.`;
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
      return null;
    },
  );

  const pinTrace = useStableCallback(
    (targetNodeId: CanvasNodeId, name: string, markdown: string) => {
      const target = flow.getNode(targetNodeId);
      const position = target
        ? placeCanvasCard(
            { x: target.position.x + (target.width ?? CARD_WIDTH) + 176, y: target.position.y },
            occupied(),
          )
        : viewportCenter();
      return save({
        createNodes: [{ ...makeCanvasNode(board.id, "response", position), title: name, markdown }],
      });
    },
  );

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

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- receive board paste events unless an editor or dialog owns the paste
  useEffect(() => {
    const owner = surface.current?.ownerDocument;
    if (!owner) return;
    const paste = (event: ClipboardEvent) => {
      if (!canEdit || event.defaultPrevented || !event.clipboardData) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          target.closest("textarea, input, dialog, [role=dialog], [role=alertdialog]"))
      )
        return;
      const files = [...event.clipboardData.files].filter(isImage);
      if (files.length > 0) {
        if (!canUpload) return;
        event.preventDefault();
        void uploadImages(files, viewportCenter());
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
  }, [canEdit, canUpload, uploadImages, viewportCenter, addCard]);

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
      void addPrompt(placeCanvasCard(position, occupied()), selectedSlices).then((saved) => {
        if (saved) setSlices([]);
      });
      return;
    }
    const files = [...event.dataTransfer.files];
    if (files.length === 0) return;
    event.preventDefault();
    void uploadImages(files, position);
  });

  const isValidConnection: NonNullable<CanvasFlowProps["isValidConnection"]> = (connection) => {
    const source = nodesById.get(connection.source as CanvasNodeId);
    return (
      canEdit &&
      source !== undefined &&
      source.kind !== "prompt" &&
      (source.kind !== "image" || !!source.imageAttachmentId) &&
      nodesById.get(connection.target as CanvasNodeId)?.kind === "prompt" &&
      !incomingById
        .get(connection.target as CanvasNodeId)
        ?.some(
          (edge) =>
            edge.sourceNodeId === source.id &&
            (edge.selector?.kind ?? "whole_card") === "whole_card",
        )
    );
  };

  const collapseButton = showCollapse && (
    <Button
      size="sm"
      variant="outline"
      disabled={!canCollapseSelection || collapsing}
      onClick={() => void collapseSelection()}
    >
      <LayersIcon />
      <T>Collapse to Zettel</T>
    </Button>
  );

  return (
    <CanvasContext
      value={{
        environmentId,
        projectId: board.projectId,
        cwd: project?.workspaceRoot,
        defaultModelSelection,
        effortDisplay: settings.effortDisplay,
        sendShortcut: settings.sendShortcut,
        richTextEnabled: settings.composerRichTextEnabled,
        showSkillsInSlashMenu: settings.showSkillsInSlashMenu,
        getRememberedModelOptions,
        instanceEntries,
        modelOptionsByInstance,
        canEdit,
        canRun,
        canUpload: canUpload && !uploading,
        uploadImages,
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
        canExpandZettel,
        rollbackDiff,
        expandZettel,
        renameZettel,
        tuckPrompt,
        untuckPrompt,
        runningNodes,
        selectedSlices,
        selectSlice,
        pullSlices,
        deleteNode,
        deleteEdge,
        saveNote,
        savePrompt,
        runPrompt,
        briefCount,
        pinTrace,
        onNodeResizeStart,
        onNodeResize,
        onNodeResizeEnd,
        resetNodeHeight,
      }}
    >
      <WorkspacePageHeader electron={isElectron} className="border-b">
        {sidebar.isMobile && <SidebarTrigger />}
        <div className="min-w-0 max-w-72 flex-1">
          <Input
            size="compact"
            aria-label={gt`Canvas title`}
            readOnly={!actions.canRename}
            value={title ?? board.title}
            onChange={(event) => setTitle(event.currentTarget.value)}
            onBlur={() => {
              if (title === undefined) return;
              if (!title.trim()) return setTitle(undefined);
              void actions.rename(title).then((saved) => {
                if (saved) setTitle((current) => (current === title ? undefined : current));
              });
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
              if (event.key === "Escape") setTitle(undefined);
            }}
          />
        </div>
        {project && <Badge variant="secondary">{project.title}</Badge>}
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {collapseButton}
          <Button
            size="sm"
            variant="outline"
            disabled={!canEdit}
            onClick={() => void addPrompt(placeCanvasCard(viewportCenter(), occupied()))}
          >
            <PlusIcon />
            <T>Prompt</T>
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!canEdit}
            onClick={() => void addCard("note")}
          >
            <StickyNoteIcon />
            <T>Note</T>
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!canEdit || (!canUpload && !canRun)}
            onClick={() => void addCard("image")}
          >
            <ImagePlusIcon />
            <T>Image</T>
          </Button>
          <Button
            size="sm"
            variant="ghost-muted"
            onClick={async () => {
              if (await flow.fitView({ maxZoom: 1 })) void save({ viewport: flow.getViewport() });
            }}
          >
            <MaximizeIcon />
            <T>Fit view</T>
          </Button>
          <Button
            size="sm"
            variant={briefOpen ? "secondary" : "outline"}
            aria-expanded={briefOpen}
            aria-description={!briefOpen && unseen.size > 0 ? gt`New` : undefined}
            onClick={() => setBriefOpen(!briefOpen)}
          >
            <FileTextIcon />
            <T>Brief</T>
            {!briefOpen && unseen.size > 0 && (
              <span className="size-1.5 rounded-full bg-primary" aria-hidden="true" />
            )}
          </Button>
          <Button
            size="icon-sm"
            variant="ghost-muted"
            aria-label={gt`Delete canvas`}
            disabled={!actions.canRemove}
            onClick={async () => {
              if (await actions.remove()) await navigate({ to: "/", replace: true });
            }}
          >
            <Trash2Icon />
          </Button>
        </div>
      </WorkspacePageHeader>
      <div className="relative flex min-h-0 flex-1">
        <div ref={surface} data-canvas-surface className="relative min-h-0 min-w-0 flex-1">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={NODE_TYPES}
            edgeTypes={EDGE_TYPES}
            onNodesChange={onNodesChange}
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
                const deleteNodeIds = selection.nodes
                  .filter(({ data }) => canDeleteNode(data.card.id))
                  .map(({ data }) => data.card.id);
                const protectedIds = new Set(
                  selection.nodes
                    .filter(({ data }) => !canDeleteNode(data.card.id))
                    .map(({ id }) => id),
                );
                const deleteEdgeIds = selection.edges.flatMap(({ data, source, target }) =>
                  data &&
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
                if (canEdit && event.detail === 2) {
                  void addPrompt(flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }));
                }
              },
            )}
            onMoveEnd={useStableCallback<
              Parameters<NonNullable<CanvasFlowProps["onMoveEnd"]>>,
              void
            >((event, viewport) => {
              if (event && canEdit) void save({ viewport });
            })}
            isValidConnection={useStableCallback(isValidConnection)}
            onConnect={useStableCallback<
              Parameters<NonNullable<CanvasFlowProps["onConnect"]>>,
              void
            >((connection) => {
              const target = nodesById.get(connection.target as CanvasNodeId);
              const source = nodesById.get(connection.source as CanvasNodeId);
              if (target && source && isValidConnection(connection)) {
                void save({ upsertEdges: [makeContextEdge(target, source.id, wholeCard)] });
              }
            })}
            onConnectEnd={useStableCallback<
              Parameters<NonNullable<CanvasFlowProps["onConnectEnd"]>>,
              void
            >((event, state) => {
              if (state.isValid || state.fromHandle?.type !== "source") return;
              const target = event.target;
              if (!(target instanceof Element) || !target.classList.contains("react-flow__pane"))
                return;
              const source = nodesById.get(state.fromNode?.id as CanvasNodeId);
              const point = "changedTouches" in event ? event.changedTouches[0] : event;
              if (!source || source.kind === "prompt" || !point) return;
              const position = flow.screenToFlowPosition({ x: point.clientX, y: point.clientY });
              void addPrompt(placeCanvasCard(position, occupied()), [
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
                  (type) => type === CANVAS_SLICE_DRAG_TYPE || (canUpload && type === "Files"),
                )
              )
                return;
              event.preventDefault();
              event.dataTransfer.dropEffect = "copy";
            }}
            onDrop={onDrop}
            defaultViewport={board.viewport ?? { x: 0, y: 0, zoom: 1 }}
            deleteKeyCode={canEdit ? DELETE_KEYS : null}
            nodesConnectable={canEdit}
            selectionKeyCode="Shift"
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
            <Controls showInteractive={false} showFitView={false} />
            <MiniMap pannable zoomable />
          </ReactFlow>
          {(selectedSlices.length > 0 || showCollapse) && (
            <div
              role="region"
              aria-label={gt`Canvas selection`}
              className="absolute inset-x-0 bottom-5 z-10 mx-auto flex w-fit max-w-3/4 flex-wrap items-center justify-center gap-2 rounded-xl border border-border bg-card p-2 shadow-lg"
            >
              {collapseButton}
              {selectedSlices.length > 0 && (
                <>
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
                      onClick={() => void pullSlices(selectedSlices, true)}
                    >
                      <ImagePlusIcon />
                      <T>Generate image</T>
                    </Button>
                  )}
                  {!briefOpen && canEdit && (
                    <Button size="sm" variant="outline" onClick={() => setBriefOpen(true)}>
                      <FileTextIcon />
                      <T>Brief</T>
                    </Button>
                  )}
                  <Button size="sm" variant="ghost-muted" onClick={() => setSlices([])}>
                    <T>Clear</T>
                  </Button>
                </>
              )}
            </div>
          )}
        </div>
        <CanvasBriefPanel
          open={briefOpen}
          unseen={unseen}
          snapshot={snapshot}
          environmentId={environmentId}
          model={defaultModelSelection}
          canEdit={canEdit}
          onSave={(briefEdit) => save({ briefEdit })}
          onClose={() => setBriefOpen(false)}
          selection={briefOpen ? briefSources(selectedSlices, nodesById) : []}
          clearSelection={() => setSlices([])}
          onJump={async (node, quote) => {
            if (sidebar.isMobile) setBriefOpen(false);
            await flow.fitView({ nodes: [{ id: node.id }], maxZoom: 1, padding: 0.2 });
            const card = surface.current?.querySelector(`[data-id="${CSS.escape(node.id)}"]`);
            const block = Array.from(
              card?.querySelectorAll<HTMLElement>("[data-brief-block]") ?? [],
            ).find(
              (element) =>
                node.parsedBlocks?.some(
                  (block) =>
                    block.blockId === element.dataset.briefBlock && block.markdown.includes(quote),
                ) || element.textContent?.includes(quote),
            );
            const target = block ?? card;
            if (block) block.scrollIntoView({ block: "center", inline: "nearest" });
            if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches)
              target?.animate(
                [{ backgroundColor: "var(--accent)" }, { backgroundColor: "transparent" }],
                { duration: 950 },
              );
          }}
        />
      </div>
    </CanvasContext>
  );
}
