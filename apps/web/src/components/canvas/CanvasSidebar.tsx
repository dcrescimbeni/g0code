import { useAtomValue } from "@effect/atom-react";
import { selectProjectGroupingSettings } from "@t3tools/client-runtime/state/project-grouping";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import type {
  CanvasBoard,
  CanvasNode,
  CanvasNodeId,
  CanvasSnapshot,
  EnvironmentId,
} from "@t3tools/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import { AsyncResult } from "effect/reactivity";
import { T, useGT } from "gt-react";
import {
  AlertCircleIcon,
  BotIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  RotateCcwIcon,
  FileDiffIcon,
  FileIcon,
  ImageIcon,
  LayoutGridIcon,
  MessageSquareIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  PencilIcon,
  PlusIcon,
  ArrowLeftIcon,
  EllipsisIcon,
  PinIcon,
  SettingsIcon,
  StickyNoteIcon,
  Trash2Icon,
  TriangleAlertIcon,
} from "lucide-react";
import { useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import { useClientSettings } from "~/hooks/useSettings";
import { CanvasActivityDot, CanvasBoardIndicator, useCanvasActivity } from "./CanvasActivity";
import { CanvasProjectIcon } from "./CanvasProjectIcon";
import { canvasBoardKey } from "./canvasUnread";
import { CanvasTitleInput } from "./CanvasTitleInput";
import { Input } from "~/components/ui/input";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "~/components/ui/menu";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Spinner } from "~/components/ui/spinner";
import { cn } from "~/lib/utils";
import { canvasEnvironment } from "~/state/canvas";
import { useProjects } from "~/state/entities";
import { projectIconFallbacksByKeyAtom } from "~/state/projects";
import { environmentServerConfigsAtom } from "~/state/server";

import { CanvasPinButton, type TogglePin } from "./CanvasPinButton";
import {
  canvasNodeLabel,
  type CanvasAttention,
  type CanvasThread,
  type CanvasThreadItem,
} from "./canvasThreads";
import { useCreateCanvas } from "./useCreateCanvas";

function CardKindIcon({ kind }: { kind: CanvasNode["kind"] }) {
  const className = "size-3.5 shrink-0 text-muted-foreground";
  switch (kind) {
    case "prompt":
      return <MessageSquareIcon className={className} aria-hidden />;
    case "response":
      return <BotIcon className={className} aria-hidden />;
    case "diff":
      return <FileDiffIcon className={className} aria-hidden />;
    case "image":
      return <ImageIcon className={className} aria-hidden />;
    case "file":
      return <FileIcon className={className} aria-hidden />;
    case "note":
      return <StickyNoteIcon className={className} aria-hidden />;
  }
}

function cardFallbackLabel(kind: CanvasNode["kind"], gt: ReturnType<typeof useGT>) {
  switch (kind) {
    case "prompt":
      return gt`Untitled prompt`;
    case "response":
      return gt`Response`;
    case "diff":
      return gt`Diff`;
    case "image":
      return gt`Image`;
    case "file":
      return gt`File`;
    case "note":
      return gt`Note`;
  }
}

function AttentionIndicator({ attention }: { attention?: CanvasAttention | undefined }) {
  const gt = useGT();
  const label =
    attention === "approval"
      ? gt`Approval needed`
      : attention === "user_input"
        ? gt`Input needed`
        : gt`Needs attention`;
  return (
    <TriangleAlertIcon
      className="size-3.5 shrink-0 text-warning-foreground"
      role="img"
      aria-label={label}
    />
  );
}

function CanvasThreadTreeBranch({
  items,
  selectedNodeIds,
  collapsedNodes,
  isRootLevel = false,
  onToggleCollapse,
  onTogglePin,
  onFocusCard,
}: {
  items: readonly CanvasThreadItem[];
  selectedNodeIds: ReadonlySet<CanvasNodeId>;
  collapsedNodes: ReadonlySet<CanvasNodeId>;
  isRootLevel?: boolean;
  onToggleCollapse: (nodeId: CanvasNodeId) => void;
  onTogglePin: TogglePin | undefined;
  onFocusCard: ((cardId: CanvasNodeId, hostCardId?: CanvasNodeId) => void) | undefined;
}) {
  const gt = useGT();

  return (
    <ul role="group" className={cn(isRootLevel && "mt-0.5 mb-1.5 ml-[7px]")}>
      {items.map((item, index) => {
        const isLast = index === items.length - 1;
        const hasChildren = item.children.length > 0;
        const isNodeExpanded = !collapsedNodes.has(item.node.id);
        const targetId = item.hostNodeId ?? item.node.id;
        const isSelected = selectedNodeIds.has(item.node.id) || selectedNodeIds.has(targetId);
        const label = item.label || cardFallbackLabel(item.node.kind, gt);
        const showSpinner =
          (item.status === "running" &&
            !(hasChildren && isNodeExpanded && item.hasRunningDescendant)) ||
          (hasChildren && !isNodeExpanded && item.hasRunningDescendant);

        return (
          <li key={item.node.id} className="relative pl-4">
            {isLast ? (
              <span
                aria-hidden
                className="pointer-events-none absolute top-0 left-[7px] h-[15px] w-[9px] rounded-bl-sm border-b border-l border-foreground/15"
              />
            ) : (
              <>
                <span
                  aria-hidden
                  className="pointer-events-none absolute top-0 bottom-0 left-[7px] w-px bg-foreground/15"
                />
                <span
                  aria-hidden
                  className="pointer-events-none absolute top-3.5 left-[8px] h-px w-2 bg-foreground/15"
                />
              </>
            )}

            <div
              className={cn(
                "group/canvas-card flex h-7 items-center gap-0.5 rounded-md pr-1.5 transition-colors",
                hasChildren ? "pl-0" : "pl-1",
                isSelected
                  ? "bg-accent text-accent-foreground"
                  : "text-muted-foreground hover:bg-accent/60",
              )}
            >
              {hasChildren && (
                <button
                  type="button"
                  aria-expanded={isNodeExpanded}
                  aria-label={isNodeExpanded ? gt`Collapse ${{ label }}` : gt`Expand ${{ label }}`}
                  onClick={() => onToggleCollapse(item.node.id)}
                  className="flex size-4 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  {isNodeExpanded ? (
                    <ChevronDownIcon className="size-3" aria-hidden />
                  ) : (
                    <ChevronRightIcon className="size-3" aria-hidden />
                  )}
                </button>
              )}

              <button
                type="button"
                disabled={!onFocusCard}
                onClick={() => onFocusCard?.(item.node.id, item.hostNodeId)}
                className="flex h-full min-w-0 flex-1 items-center gap-1.5 rounded text-left text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <CardKindIcon kind={item.node.kind} />
                <span className={cn("min-w-0 flex-1 truncate", isSelected && "text-foreground")}>
                  {label}
                </span>
                {item.isContextInput && (
                  <span className="shrink-0 rounded bg-muted px-1 text-3xs text-muted-foreground">
                    <T>Input</T>
                  </span>
                )}
                {item.isTucked && (
                  <span className="shrink-0 rounded bg-muted px-1 text-3xs text-muted-foreground">
                    <T>Tucked</T>
                  </span>
                )}
                {item.attention || (!isNodeExpanded && item.hasAttentionDescendant) ? (
                  <AttentionIndicator attention={item.attention} />
                ) : (
                  showSpinner && (
                    <span className="inline-flex shrink-0 text-info">
                      <Spinner size="xs" aria-label={gt`Running`} />
                    </span>
                  )
                )}
                {item.status === "failed" && item.isUnread ? (
                  <AlertCircleIcon
                    className="size-3 shrink-0 text-destructive"
                    aria-label={gt`Failed`}
                  />
                ) : (
                  (item.isUnread || (!isNodeExpanded && item.hasUnreadDescendant)) && (
                    <CanvasActivityDot tone="success" />
                  )
                )}
              </button>
              {onTogglePin && (
                <CanvasPinButton
                  nodeId={item.node.id}
                  pinned={!!item.node.pinnedAt}
                  onTogglePin={onTogglePin}
                />
              )}
            </div>

            {hasChildren && isNodeExpanded && (
              <CanvasThreadTreeBranch
                items={item.children}
                selectedNodeIds={selectedNodeIds}
                collapsedNodes={collapsedNodes}
                onToggleCollapse={onToggleCollapse}
                onTogglePin={onTogglePin}
                onFocusCard={onFocusCard}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function CanvasSidebar({
  environmentId,
  board,
  projectTitle,
  snapshot,
  threads,
  settledThreads,
  onSettleThread,
  onUnsettleThread,
  looseCards,
  runningNodes,
  attentionByNodeId,
  unreadNodeIds,
  unreadFailedNodeIds,
  open,
  selectedThreadId,
  selectedNodeIds,
  canEdit,
  canRename,
  canRemove,
  electron,
  onOpenChange,
  onRename,
  onRenameThread,
  onRemove,
  onHoverThread,
  onSelectThread,
  onTogglePin,
  onFocusCard,
}: {
  environmentId: EnvironmentId;
  board: CanvasBoard;
  projectTitle: string | undefined;
  snapshot: CanvasSnapshot;
  threads: readonly CanvasThread[];
  settledThreads: readonly CanvasThread[];
  onSettleThread: (thread: CanvasThread) => void;
  onUnsettleThread: (thread: CanvasThread, cardId?: CanvasNodeId, hostId?: CanvasNodeId) => void;
  onTogglePin: TogglePin;
  unreadNodeIds: ReadonlySet<CanvasNodeId>;
  unreadFailedNodeIds: ReadonlySet<CanvasNodeId>;
  runningNodes: ReadonlySet<CanvasNodeId>;
  attentionByNodeId: ReadonlyMap<CanvasNodeId, CanvasAttention>;
  looseCards: readonly CanvasNode[];
  open: boolean;
  selectedThreadId: CanvasNodeId | undefined;
  selectedNodeIds: ReadonlySet<CanvasNodeId>;
  canEdit: boolean;
  canRename: boolean;
  canRemove: boolean;
  electron: boolean;
  onOpenChange: (open: boolean) => void;
  onRenameThread: (thread: CanvasThread, title: string) => Promise<boolean>;
  onRename: (title: string) => Promise<boolean>;
  onRemove: () => Promise<boolean>;
  onHoverThread: (threadId: CanvasNodeId | undefined) => void;
  onSelectThread: (thread: CanvasThread) => void;
  onFocusCard: (cardId: CanvasNodeId, hostCardId?: CanvasNodeId) => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { createCanvas, creating } = useCreateCanvas();
  const canCreateCanvas = useAtomValue(canvasEnvironment.create.permissionAtom(environmentId));
  const activity = useCanvasActivity(gt`All canvases`, canvasBoardKey(environmentId, board.id));
  const boardsResult = useAtomValue(canvasEnvironment.list({ environmentId, input: {} }));
  const projects = useProjects();
  const serverConfigs = useAtomValue(environmentServerConfigsAtom);
  const groupingSettings = useClientSettings(selectProjectGroupingSettings);
  const projectIconFallbacksByKey = useAtomValue(projectIconFallbacksByKeyAtom(groupingSettings));
  const scratchWorkspaceRoot = serverConfigs.get(environmentId)?.scratchWorkspaceRoot;
  const projectById = new Map(
    projects
      .filter((entry) => entry.environmentId === environmentId)
      .map((entry) => [entry.id, entry] as const),
  );
  const otherBoards = (AsyncResult.getOrElse(boardsResult, () => null)?.boards ?? [])
    .filter((entry) => entry.id !== board.id)
    .slice(0, 8);

  const outlineScroll = useRef(0);
  const restoreOutlineScroll = (element: HTMLDivElement | null) => {
    if (!element) return;
    element.scrollTop = outlineScroll.current;
    return () => {
      outlineScroll.current = element.scrollTop;
    };
  };
  const [editingThread, setEditingThread] = useState<CanvasNodeId>();
  const [expandedThreads, setExpandedThreads] = useState<ReadonlySet<CanvasNodeId>>(
    () => new Set(threads[0] ? [threads[0].id] : []),
  );
  const [collapsedNodes, setCollapsedNodes] = useState<ReadonlySet<CanvasNodeId>>(() => new Set());
  const [pinnedOpen, setPinnedOpen] = useState(true);
  const [looseOpen, setLooseOpen] = useState(true);

  const unreadThreadCount = threads.filter((thread) => thread.unreadCount > 0).length;

  const runningThreadCount = threads.filter((thread) => thread.status === "running").length;
  const [settledOpen, setSettledOpen] = useState(false);

  const threadsByAnchor = new Map(threads.map((thread) => [thread.anchorNodeId, thread]));
  const cardLabel = (card: CanvasNode) =>
    threadsByAnchor.get(card.id)?.title ||
    canvasNodeLabel(card) ||
    cardFallbackLabel(card.kind, gt);
  const isRunning = (card: CanvasNode) =>
    runningNodes.has(card.id) ||
    card.runStatus === "running" ||
    threadsByAnchor.get(card.id)?.status === "running";
  const isUnread = (card: CanvasNode) =>
    unreadNodeIds.has(card.id) || !!threadsByAnchor.get(card.id)?.unreadCount;
  const pinnedCards = snapshot.nodes.filter((card) => card.pinnedAt && !card.settledAt);
  const pinnedIds = new Set(pinnedCards.map((card) => card.id));
  pinnedCards.sort((a, b) => b.pinnedAt!.localeCompare(a.pinnedAt!) || a.id.localeCompare(b.id));
  const renderCardSection = (cards: readonly CanvasNode[], isPinnedSection: boolean) => {
    if (!cards.length) return null;
    const expanded = isPinnedSection ? pinnedOpen : looseOpen;
    const setExpanded = isPinnedSection ? setPinnedOpen : setLooseOpen;
    return (
      <div
        className={
          isPinnedSection
            ? "mb-2 border-b border-border/70 pb-2"
            : "mt-3 border-t border-border/70 pt-2"
        }
      >
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          className="flex w-full items-center gap-1 rounded px-1.5 py-1 text-2xs font-medium tracking-wide text-muted-foreground uppercase hover:text-foreground"
        >
          {expanded ? (
            <ChevronDownIcon className="size-3 shrink-0" aria-hidden />
          ) : (
            <ChevronRightIcon className="size-3 shrink-0" aria-hidden />
          )}
          <span className="flex-1 text-left">
            {isPinnedSection ? gt`Pinned` : <T>Loose cards</T>}
          </span>
          <span className="tabular-nums">{cards.length}</span>
        </button>
        {expanded && (
          <ul className="mt-1 space-y-0.5 px-1">
            {cards.map((card) => {
              const isSelected = selectedNodeIds.has(card.id);
              const label = cardLabel(card);
              return (
                <li
                  key={card.id}
                  className={cn(
                    "group/canvas-card flex items-center rounded-md pr-1 text-xs hover:bg-accent/60",
                    isSelected ? "bg-accent text-accent-foreground" : "text-muted-foreground",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => onFocusCard(card.id, card.tuckedIntoNodeId)}
                    className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-2 py-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    {attentionByNodeId.has(card.id) ||
                    threadsByAnchor.get(card.id)?.attentionCount ? (
                      <AttentionIndicator attention={attentionByNodeId.get(card.id)} />
                    ) : isRunning(card) ? (
                      <Spinner size="xs" aria-label={gt`Running`} />
                    ) : isUnread(card) ? (
                      unreadFailedNodeIds.has(card.id) ||
                      threadsByAnchor.get(card.id)?.hasUnreadFailure ? (
                        <AlertCircleIcon
                          className="size-3 text-destructive"
                          aria-label={gt`Failed`}
                        />
                      ) : (
                        <CanvasActivityDot tone="success" />
                      )
                    ) : (
                      <CardKindIcon kind={card.kind} />
                    )}
                    <span
                      className={cn("min-w-0 flex-1 truncate", isSelected && "text-foreground")}
                    >
                      {label}
                    </span>
                  </button>
                  {canEdit && (
                    <CanvasPinButton
                      nodeId={card.id}
                      pinned={!!card.pinnedAt}
                      onTogglePin={onTogglePin}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    );
  };

  const toggleExpanded = (threadId: CanvasNodeId) => {
    setExpandedThreads((current) => {
      const next = new Set(current);
      if (next.has(threadId)) next.delete(threadId);
      else next.add(threadId);
      return next;
    });
  };

  const toggleNodeCollapsed = (nodeId: CanvasNodeId) => {
    setCollapsedNodes((current) => {
      const next = new Set(current);
      if (next.has(nodeId)) next.delete(nodeId);
      else next.add(nodeId);
      return next;
    });
  };

  const renderTitleMenu = (compact: boolean) => (
    <div className={cn("min-w-0 flex-1 px-1.5", !compact && "py-1")}>
      <div className="flex items-center gap-1 text-xs font-semibold text-foreground">
        {canRename ? (
          <CanvasTitleInput
            key={board.id}
            title={board.title}
            label={gt`Canvas title`}
            onSave={onRename}
          />
        ) : (
          <span className="truncate">{board.title}</span>
        )}
        <Menu>
          <MenuTrigger
            render={
              <Button size="icon-xs" variant="ghost-muted" aria-label={gt`Canvas navigation`} />
            }
          >
            <ChevronDownIcon aria-hidden />
          </MenuTrigger>
          <MenuPopup align="start">
            {canCreateCanvas && (
              <MenuItem
                disabled={creating}
                onClick={() => {
                  void createCanvas({ environmentId, projectId: board.projectId });
                }}
              >
                <PlusIcon />
                <T>New canvas</T>
              </MenuItem>
            )}
            {otherBoards.length > 0 && (
              <>
                <MenuSeparator />
                <MenuGroup>
                  <MenuGroupLabel>
                    <T>Switch canvas</T>
                  </MenuGroupLabel>
                  {otherBoards.map((other) => {
                    const otherProject = projectById.get(other.projectId) ?? null;
                    const otherIsScratch =
                      otherProject !== null && isScratchProject(otherProject, scratchWorkspaceRoot);
                    return (
                      <MenuItem
                        key={other.id}
                        onClick={() => {
                          void navigate({
                            to: "/canvas/$environmentId/$canvasId",
                            params: { environmentId, canvasId: other.id },
                          });
                        }}
                      >
                        <CanvasProjectIcon
                          project={otherIsScratch ? null : otherProject}
                          fallbackProjects={projectIconFallbacksByKey.get(
                            `${environmentId}:${other.projectId}`,
                          )}
                          isScratch={otherIsScratch}
                          className="size-4 shrink-0"
                        />
                        <span className="min-w-0 flex-1 truncate">{other.title}</span>
                        <CanvasBoardIndicator environmentId={environmentId} board={other} />
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {other.nodeCount}
                        </span>
                      </MenuItem>
                    );
                  })}
                </MenuGroup>
              </>
            )}
            {canRemove && (
              <>
                <MenuSeparator />
                <MenuItem
                  variant="destructive"
                  onClick={async () => {
                    if (await onRemove()) await navigate({ to: "/canvases", replace: true });
                  }}
                >
                  <Trash2Icon />
                  <T>Delete canvas</T>
                </MenuItem>
              </>
            )}
          </MenuPopup>
        </Menu>
      </div>
      {!compact && projectTitle && (
        <div className="truncate text-2xs leading-tight text-muted-foreground">{projectTitle}</div>
      )}
    </div>
  );

  const panelClass = cn(
    "pointer-events-auto absolute left-3 z-30 flex w-[min(17.5rem,calc(100%-1.5rem))] rounded-xl border border-border bg-card/95 backdrop-blur-md",
    electron ? "top-[var(--workspace-topbar-height)]" : "top-3",
  );

  if (!open) {
    return (
      <div
        data-canvas-sidebar="collapsed"
        className={cn(panelClass, "items-center gap-1 px-1.5 py-1 shadow-lg")}
      >
        <SharedTooltipTrigger
          label={activity.tooltip}
          side="bottom"
          render={
            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label={activity.tooltip}
              render={<Link to="/canvases" />}
            />
          }
        >
          <span className="relative inline-flex">
            <LayoutGridIcon className="size-4" />
            <CanvasActivityDot
              tone={activity.tone}
              className="absolute -right-1 -top-1 ring-2 ring-card"
            />
          </span>
        </SharedTooltipTrigger>
        {renderTitleMenu(true)}
        {unreadThreadCount > 0 && (
          <span
            className="flex items-center gap-1 rounded-md bg-success/15 px-1.5 py-0.5 text-2xs font-medium text-success-foreground tabular-nums"
            aria-label={gt`${{ count: unreadThreadCount }} unread`}
          >
            <CanvasActivityDot tone="success" />
            {unreadThreadCount}
          </span>
        )}
        {attentionByNodeId.size > 0 ? (
          <span className="flex items-center gap-1 rounded-md bg-warning/15 px-1.5 py-0.5 text-2xs font-medium text-warning-foreground tabular-nums">
            <AttentionIndicator />
            {attentionByNodeId.size}
          </span>
        ) : (
          runningThreadCount > 0 && (
            <span
              className="flex items-center gap-1 rounded-md bg-info/15 px-1.5 py-0.5 text-2xs font-medium text-info-foreground tabular-nums"
              aria-label={gt`${{ count: runningThreadCount }} running`}
            >
              <Spinner size="xs" aria-hidden="true" role="presentation" />
              {runningThreadCount}
            </span>
          )
        )}
        <SharedTooltipTrigger
          label={gt`Open sidebar`}
          side="bottom"
          render={
            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label={gt`Open sidebar`}
              onClick={() => onOpenChange(true)}
            />
          }
        >
          <PanelLeftOpenIcon />
        </SharedTooltipTrigger>
      </div>
    );
  }

  const renderThreads = (entries: readonly CanvasThread[]) => (
    <ul className="space-y-1">
      {entries.map((thread) => {
        const settled = !!thread.settledAt;
        const pinned = pinnedIds.has(thread.anchorNodeId);
        const action = settled ? gt`Un-settle thread` : gt`Settle thread`;
        const isSelected = !settled && selectedThreadId === thread.id;
        const isExpanded = expandedThreads.has(thread.id);
        const title = thread.title || gt`Untitled prompt`;

        return (
          <li
            key={thread.id}
            onMouseEnter={() => onHoverThread(settled ? undefined : thread.id)}
            onMouseLeave={() => onHoverThread(undefined)}
          >
            <div
              className={cn(
                "group/canvas-card flex items-center gap-1 rounded-lg px-1 py-1 transition-colors",
                isSelected ? "bg-accent text-accent-foreground" : "hover:bg-accent/55",
              )}
            >
              <button
                type="button"
                aria-expanded={isExpanded}
                aria-label={isExpanded ? gt`Collapse thread` : gt`Expand thread`}
                onClick={() => toggleExpanded(thread.id)}
                className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                {isExpanded ? (
                  <ChevronDownIcon className="size-3.5" aria-hidden />
                ) : (
                  <ChevronRightIcon className="size-3.5" aria-hidden />
                )}
              </button>

              {canEdit && !settled && editingThread === thread.id ? (
                <Input
                  size="compact"
                  autoFocus
                  aria-label={gt`Rename thread`}
                  defaultValue={
                    snapshot.nodes.find((node) => node.id === thread.anchorNodeId)?.title?.trim() ||
                    thread.title
                  }
                  onFocus={(event) => event.currentTarget.select()}
                  onBlur={(event) => {
                    setEditingThread(undefined);
                    const value = event.currentTarget.value.trim();
                    if (value) void onRenameThread(thread, value);
                  }}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing) return;
                    if (event.key === "Escape" || event.key === "Enter") {
                      event.preventDefault();
                      event.stopPropagation();
                      if (event.key === "Escape") event.currentTarget.value = "";
                      event.currentTarget.blur();
                    }
                  }}
                />
              ) : (
                <>
                  <button
                    type="button"
                    disabled={settled && !canEdit}
                    onDoubleClick={
                      canEdit && !settled ? () => setEditingThread(thread.id) : undefined
                    }
                    onClick={() => {
                      if (settled) return onUnsettleThread(thread);
                      onSelectThread(thread);
                      setExpandedThreads((current) => {
                        if (current.has(thread.id)) return current;
                        const next = new Set(current);
                        next.add(thread.id);
                        return next;
                      });
                    }}
                    className="flex min-w-0 flex-1 items-center gap-1.5 rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    <span
                      className={cn(
                        "min-w-0 flex-1 truncate text-xs font-medium",
                        settled ? "text-muted-foreground" : "text-foreground",
                      )}
                    >
                      {title}
                    </span>
                    {thread.hasUnreadFailure ? (
                      <AlertCircleIcon
                        className="size-3.5 shrink-0 text-destructive"
                        aria-label={gt`Failed`}
                      />
                    ) : (
                      thread.unreadCount > 0 && <CanvasActivityDot tone="success" />
                    )}
                    {thread.attentionCount > 0 ? (
                      <span className="inline-flex shrink-0 items-center gap-1 text-2xs text-warning-foreground tabular-nums">
                        <AttentionIndicator />
                        {thread.attentionCount}
                      </span>
                    ) : thread.status === "running" ? (
                      <span
                        className="inline-flex shrink-0 items-center gap-1 text-2xs text-muted-foreground tabular-nums"
                        aria-label={gt`Running`}
                      >
                        <span className="inline-flex text-info" aria-hidden="true">
                          <Spinner size="xs" aria-hidden="true" role="presentation" />
                        </span>
                        {thread.cardCount}
                      </span>
                    ) : (
                      <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
                        {thread.cardCount}
                      </span>
                    )}
                  </button>
                  {canEdit && (
                    <Menu>
                      <MenuTrigger
                        render={
                          <Button
                            size="icon-xs"
                            variant="ghost-muted"
                            aria-label={gt`More actions for ${{ label: title }}`}
                          />
                        }
                      >
                        <EllipsisIcon />
                      </MenuTrigger>
                      <MenuPopup align="end">
                        {!settled && (
                          <>
                            <MenuItem onClick={() => setEditingThread(thread.id)}>
                              <PencilIcon />
                              <T>Rename</T>
                            </MenuItem>
                            <MenuItem
                              onClick={() => void onTogglePin(thread.anchorNodeId, !pinned)}
                            >
                              <PinIcon />
                              {pinned ? gt`Unpin` : gt`Pin`}
                            </MenuItem>
                          </>
                        )}
                        <MenuItem
                          disabled={thread.status === "running"}
                          onClick={() =>
                            settled ? onUnsettleThread(thread) : onSettleThread(thread)
                          }
                        >
                          {settled ? <RotateCcwIcon /> : <CircleCheckIcon />}
                          {thread.status === "running" ? gt`Cannot settle while running` : action}
                        </MenuItem>
                      </MenuPopup>
                    </Menu>
                  )}
                </>
              )}
            </div>

            {isExpanded && thread.rootItems.length > 0 && (
              <CanvasThreadTreeBranch
                items={thread.rootItems}
                selectedNodeIds={selectedNodeIds}
                collapsedNodes={collapsedNodes}
                onTogglePin={canEdit && !settled ? onTogglePin : undefined}
                isRootLevel
                onToggleCollapse={toggleNodeCollapsed}
                onFocusCard={
                  !settled
                    ? onFocusCard
                    : canEdit
                      ? (id, host) => onUnsettleThread(thread, id, host)
                      : undefined
                }
              />
            )}
          </li>
        );
      })}
    </ul>
  );

  return (
    <aside
      data-canvas-sidebar="expanded"
      aria-label={gt`Canvas navigation`}
      className={cn(panelClass, "bottom-3 flex-col overflow-hidden shadow-xl")}
    >
      <header className="shrink-0 border-b border-border px-1.5 pt-1 pb-2">
        <div className="flex items-center justify-between">
          <Button
            size="sm"
            variant="ghost-muted"
            aria-label={activity.tooltip}
            render={<Link to="/canvases" />}
          >
            <ArrowLeftIcon />
            <T>All canvases</T>
            <CanvasActivityDot tone={activity.tone} />
          </Button>
          <div className="flex items-center">
            <SharedTooltipTrigger
              label={gt`Settings`}
              side="bottom"
              render={
                <Button
                  size="icon-sm"
                  variant="ghost-muted"
                  aria-label={gt`Settings`}
                  render={<Link to="/settings" />}
                />
              }
            >
              <SettingsIcon />
            </SharedTooltipTrigger>

            <SharedTooltipTrigger
              label={gt`Collapse sidebar`}
              side="bottom"
              render={
                <Button
                  size="icon-sm"
                  variant="ghost-muted"
                  aria-label={gt`Collapse sidebar`}
                  onClick={() => onOpenChange(false)}
                />
              }
            >
              <PanelLeftCloseIcon />
            </SharedTooltipTrigger>
          </div>
        </div>
        {renderTitleMenu(false)}
      </header>

      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex shrink-0 items-center gap-1.5 px-2.5 pt-2.5 pb-1.5">
          <h2 className="text-xs font-semibold text-foreground">
            <T>Outline</T>
          </h2>
          <span className="text-xs text-muted-foreground tabular-nums">{threads.length}</span>
        </div>
        <div
          ref={restoreOutlineScroll}
          className="min-h-0 flex-1 overflow-y-auto px-1.5 py-2"
          onMouseLeave={() => onHoverThread(undefined)}
        >
          {renderCardSection(pinnedCards, true)}
          {threads.length
            ? renderThreads(threads)
            : !settledThreads.length &&
              !looseCards.length &&
              !pinnedCards.length && (
                <p className="px-2 py-6 text-center text-xs text-muted-foreground">
                  <T>Add a prompt to get started.</T>
                </p>
              )}
          {renderCardSection(looseCards, false)}
          {settledThreads.length > 0 && (
            <div className="mt-3 border-t border-border/70 pt-2">
              <button
                type="button"
                aria-expanded={settledOpen}
                onClick={() => setSettledOpen(!settledOpen)}
                className="flex w-full items-center gap-1 rounded px-1.5 py-1 text-2xs font-medium tracking-wide text-muted-foreground uppercase hover:text-foreground"
              >
                {settledOpen ? (
                  <ChevronDownIcon className="size-3" aria-hidden />
                ) : (
                  <ChevronRightIcon className="size-3" aria-hidden />
                )}
                <span className="flex-1 text-left">
                  <T>Settled</T>
                </span>
                <span className="tabular-nums">{settledThreads.length}</span>
              </button>
              {settledOpen && renderThreads(settledThreads)}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
