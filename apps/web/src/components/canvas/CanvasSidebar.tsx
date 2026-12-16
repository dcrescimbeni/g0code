import { useAtomValue } from "@effect/atom-react";
import type {
  CanvasBoard,
  CanvasNode,
  CanvasNodeId,
  CanvasSnapshot,
  EnvironmentId,
  ModelSelection,
} from "@t3tools/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import { AsyncResult } from "effect/reactivity";
import { T, useGT } from "gt-react";
import {
  AlertCircleIcon,
  BotIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  FileDiffIcon,
  FileIcon,
  FileTextIcon,
  ImageIcon,
  LayersIcon,
  LayoutGridIcon,
  MessageSquareIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  PencilIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  StickyNoteIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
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

import { CanvasBriefPanel } from "./CanvasBriefPanel";
import { canvasNodeLabel, type CanvasThread, type CanvasThreadItem } from "./canvasThreads";
import { useCreateCanvas } from "./useCreateCanvas";

export type CanvasSidebarSection = "threads" | "brief";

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
    case "zettel":
      return <LayersIcon className={className} aria-hidden />;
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
    case "zettel":
      return gt`Zettel`;
  }
}

function CanvasThreadTreeBranch({
  items,
  selectedNodeIds,
  collapsedNodes,
  forceExpand,
  isRootLevel = false,
  onToggleCollapse,
  onFocusCard,
}: {
  items: readonly CanvasThreadItem[];
  selectedNodeIds: ReadonlySet<CanvasNodeId>;
  collapsedNodes: ReadonlySet<CanvasNodeId>;
  forceExpand: boolean;
  isRootLevel?: boolean;
  onToggleCollapse: (nodeId: CanvasNodeId) => void;
  onFocusCard: (cardId: CanvasNodeId, hostCardId?: CanvasNodeId) => void;
}) {
  const gt = useGT();

  return (
    <ul role="group" className={cn(isRootLevel && "mt-0.5 mb-1.5 ml-[7px]")}>
      {items.map((item, index) => {
        const isLast = index === items.length - 1;
        const hasChildren = item.children.length > 0;
        const isNodeExpanded = !collapsedNodes.has(item.node.id) || forceExpand;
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
                "flex h-7 items-center gap-0.5 rounded-md pr-1.5 transition-colors",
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
                onClick={() => onFocusCard(item.node.id, item.hostNodeId)}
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
                {showSpinner && (
                  <span className="inline-flex shrink-0 text-info">
                    <Spinner size="xs" aria-label={gt`Running`} />
                  </span>
                )}
                {item.status === "failed" && (
                  <AlertCircleIcon
                    className="size-3 shrink-0 text-destructive"
                    aria-label={gt`Failed`}
                  />
                )}
              </button>
            </div>

            {hasChildren && isNodeExpanded && (
              <CanvasThreadTreeBranch
                items={item.children}
                selectedNodeIds={selectedNodeIds}
                collapsedNodes={collapsedNodes}
                forceExpand={forceExpand}
                onToggleCollapse={onToggleCollapse}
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
  looseCards,
  open,
  section,
  selectedThreadId,
  selectedNodeIds,
  canEdit,
  canRename,
  canRemove,
  briefCount,
  defaultModel,
  modelLabel,
  electron,
  onOpenChange,
  onSectionChange,
  onRename,
  onRenameThread,
  onRemove,
  onCreateThread,
  onHoverThread,
  onSelectThread,
  onFocusCard,
  onRemoveBriefEntry,
  onCreateBriefNote,
  onJumpBriefSource,
}: {
  environmentId: EnvironmentId;
  board: CanvasBoard;
  projectTitle: string | undefined;
  snapshot: CanvasSnapshot;
  threads: readonly CanvasThread[];
  looseCards: readonly CanvasNode[];
  open: boolean;
  section: CanvasSidebarSection;
  selectedThreadId: CanvasNodeId | undefined;
  selectedNodeIds: ReadonlySet<CanvasNodeId>;
  canEdit: boolean;
  canRename: boolean;
  canRemove: boolean;
  briefCount: number;
  defaultModel: ModelSelection | null;
  modelLabel: string | null;
  electron: boolean;
  onOpenChange: (open: boolean) => void;
  onSectionChange: (section: CanvasSidebarSection) => void;
  onRenameThread: (thread: CanvasThread, title: string) => Promise<boolean>;
  onRename: (title: string) => Promise<boolean>;
  onRemove: () => Promise<boolean>;
  onCreateThread: () => void;
  onHoverThread: (threadId: CanvasNodeId | undefined) => void;
  onSelectThread: (thread: CanvasThread) => void;
  onFocusCard: (cardId: CanvasNodeId, hostCardId?: CanvasNodeId) => void;
  onRemoveBriefEntry: (entryId: string) => Promise<boolean>;
  onCreateBriefNote: (markdown: string, title?: string) => void;
  onJumpBriefSource: (node: CanvasNode, quote: string) => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { createCanvas, creating } = useCreateCanvas();
  const canCreateCanvas = useAtomValue(canvasEnvironment.create.permissionAtom(environmentId));
  const boardsResult = useAtomValue(canvasEnvironment.list({ environmentId, input: {} }));
  const otherBoards = (AsyncResult.getOrElse(boardsResult, () => null)?.boards ?? [])
    .filter((entry) => entry.id !== board.id)
    .slice(0, 8);

  const [editingThread, setEditingThread] = useState<CanvasNodeId>();
  const [renaming, setRenaming] = useState(false);
  const [draftTitle, setDraftTitle] = useState(board.title);
  const [savingTitle, setSavingTitle] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "running">("all");
  const [expandedThreads, setExpandedThreads] = useState<ReadonlySet<CanvasNodeId>>(
    () => new Set(threads[0] ? [threads[0].id] : []),
  );
  const [collapsedNodes, setCollapsedNodes] = useState<ReadonlySet<CanvasNodeId>>(() => new Set());
  const [looseOpen, setLooseOpen] = useState(true);

  const runningThreadCount = threads.filter((thread) => thread.status === "running").length;
  const normalizedQuery = query.trim().toLowerCase();

  const visibleThreads = threads.filter((thread) => {
    if (filter === "running" && thread.status !== "running") return false;
    if (!normalizedQuery) return true;
    if (thread.title.toLowerCase().includes(normalizedQuery)) return true;
    return thread.items.some((item) => item.label.toLowerCase().includes(normalizedQuery));
  });

  const visibleLooseCards = normalizedQuery
    ? looseCards.filter((card) =>
        (canvasNodeLabel(card) || cardFallbackLabel(card.kind, gt))
          .toLowerCase()
          .includes(normalizedQuery),
      )
    : looseCards;

  const commitRename = async () => {
    if (savingTitle) return;
    const trimmed = draftTitle.trim();
    if (!trimmed || trimmed === board.title) {
      setRenaming(false);
      return;
    }
    setSavingTitle(true);
    const saved = await onRename(trimmed);
    setSavingTitle(false);
    if (saved) setRenaming(false);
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
    <Menu>
      <MenuTrigger
        render={
          <button
            type="button"
            className={cn(
              "flex min-w-0 flex-1 items-center gap-1 rounded-md px-1.5 py-1 text-left transition-colors hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
              compact && "max-w-44",
            )}
          />
        }
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1">
            <span className="truncate text-xs font-semibold text-foreground">{board.title}</span>
            <ChevronDownIcon className="size-3 shrink-0 text-muted-foreground" aria-hidden />
          </div>
          {!compact && projectTitle && (
            <div className="truncate text-2xs leading-tight text-muted-foreground">
              {projectTitle}
            </div>
          )}
        </div>
      </MenuTrigger>
      <MenuPopup align="start">
        {canRename && (
          <MenuItem
            onClick={() => {
              setDraftTitle(board.title);
              setRenaming(true);
              if (!open) onOpenChange(true);
            }}
          >
            <PencilIcon />
            <T>Rename canvas</T>
          </MenuItem>
        )}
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
              {otherBoards.map((other) => (
                <MenuItem
                  key={other.id}
                  onClick={() => {
                    void navigate({
                      to: "/canvas/$environmentId/$canvasId",
                      params: { environmentId, canvasId: other.id },
                    });
                  }}
                >
                  <LayoutGridIcon />
                  <span className="min-w-0 flex-1 truncate">{other.title}</span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {other.nodeCount}
                  </span>
                </MenuItem>
              ))}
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
  );

  const topOffsetClass = electron ? "top-[var(--workspace-topbar-height)]" : "top-3";

  if (!open) {
    return (
      <div
        data-canvas-sidebar="collapsed"
        className={cn(
          "pointer-events-auto absolute left-3 z-20 flex items-center gap-1 rounded-xl border border-border bg-card/95 px-1.5 py-1 shadow-lg backdrop-blur-md",
          topOffsetClass,
        )}
      >
        <SharedTooltipTrigger
          label={gt`All canvases`}
          side="bottom"
          render={
            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label={gt`All canvases`}
              render={<Link to="/canvases" />}
            />
          }
        >
          <LayoutGridIcon />
        </SharedTooltipTrigger>
        {renderTitleMenu(true)}
        {runningThreadCount > 0 && (
          <span
            className="flex items-center gap-1 rounded-md bg-info/15 px-1.5 py-0.5 text-2xs font-medium text-info-foreground tabular-nums"
            aria-label={gt`${{ count: runningThreadCount }} running`}
          >
            <Spinner size="xs" aria-hidden="true" role="presentation" />
            {runningThreadCount}
          </span>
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

  return (
    <aside
      data-canvas-sidebar="expanded"
      aria-label={gt`Canvas navigation`}
      className={cn(
        "pointer-events-auto absolute bottom-3 left-3 z-20 flex w-[min(19.5rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-xl border border-border bg-card/95 shadow-xl backdrop-blur-md",
        topOffsetClass,
      )}
    >
      <header className="flex shrink-0 items-center gap-1.5 border-b border-border px-2 py-2">
        <SharedTooltipTrigger
          label={gt`All canvases`}
          side="bottom"
          render={
            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label={gt`All canvases`}
              render={<Link to="/canvases" />}
            />
          }
        >
          <LayoutGridIcon />
        </SharedTooltipTrigger>

        {renaming ? (
          <form
            className="min-w-0 flex-1"
            onSubmit={(event) => {
              event.preventDefault();
              void commitRename();
            }}
          >
            <Input
              size="compact"
              autoFocus
              aria-label={gt`Canvas title`}
              value={draftTitle}
              disabled={savingTitle}
              onChange={(event) => setDraftTitle(event.currentTarget.value)}
              onBlur={() => void commitRename()}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.stopPropagation();
                  setRenaming(false);
                }
              }}
            />
          </form>
        ) : (
          renderTitleMenu(false)
        )}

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
      </header>

      <div className="flex min-h-0 flex-1">
        <nav
          aria-label={gt`Canvas sections`}
          className="flex w-12 shrink-0 flex-col items-center gap-1 border-r border-border py-2"
        >
          <button
            type="button"
            aria-pressed={section === "threads"}
            onClick={() => onSectionChange("threads")}
            className={cn(
              "relative flex w-10 flex-col items-center gap-0.5 rounded-lg py-1.5 text-3xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
              section === "threads"
                ? "bg-accent text-accent-foreground"
                : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
            )}
          >
            <MessageSquareIcon className="size-4" aria-hidden />
            <span className="truncate">
              <T>Threads</T>
            </span>
            {runningThreadCount > 0 && (
              <span className="absolute top-0.5 right-0.5 flex min-w-3.5 items-center justify-center rounded-full bg-info px-1 text-3xs leading-3.5 font-semibold text-info-foreground tabular-nums">
                {runningThreadCount}
              </span>
            )}
          </button>

          <button
            type="button"
            aria-pressed={section === "brief"}
            onClick={() => onSectionChange("brief")}
            className={cn(
              "relative flex w-10 flex-col items-center gap-0.5 rounded-lg py-1.5 text-3xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
              section === "brief"
                ? "bg-accent text-accent-foreground"
                : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
            )}
          >
            <FileTextIcon className="size-4" aria-hidden />
            <span className="truncate">
              <T>Brief</T>
            </span>
            {briefCount > 0 && (
              <span className="absolute top-0.5 right-0.5 flex min-w-3.5 items-center justify-center rounded-full bg-muted px-1 text-3xs leading-3.5 font-medium text-muted-foreground tabular-nums">
                {briefCount}
              </span>
            )}
          </button>

          <div className="mt-auto flex flex-col items-center gap-1 pt-2">
            <SharedTooltipTrigger
              label={gt`Settings`}
              side="right"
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
          </div>
        </nav>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {section === "brief" ? (
            <CanvasBriefPanel
              embedded
              open
              snapshot={snapshot}
              environmentId={environmentId}
              model={defaultModel}
              canEdit={canEdit}
              modelLabel={modelLabel}
              onRemove={onRemoveBriefEntry}
              onCreateNote={onCreateBriefNote}
              onClose={() => onSectionChange("threads")}
              onJump={onJumpBriefSource}
            />
          ) : (
            <>
              <div className="flex shrink-0 items-center gap-1.5 px-2.5 pt-2.5 pb-1.5">
                <h2 className="text-xs font-semibold text-foreground">
                  <T>Threads</T>
                </h2>
                <span className="text-xs text-muted-foreground tabular-nums">{threads.length}</span>
                <div className="ml-auto flex items-center gap-1">
                  <SharedTooltipTrigger
                    label={gt`Filter threads`}
                    side="bottom"
                    render={
                      <Button
                        size="icon-xs"
                        variant={searchOpen || query ? "secondary" : "ghost-muted"}
                        aria-label={gt`Filter threads`}
                        aria-pressed={searchOpen}
                        onClick={() => {
                          if (searchOpen) {
                            setSearchOpen(false);
                            setQuery("");
                          } else {
                            setSearchOpen(true);
                          }
                        }}
                      />
                    }
                  >
                    {searchOpen ? <XIcon /> : <SearchIcon />}
                  </SharedTooltipTrigger>
                  <Button size="xs" variant="outline" disabled={!canEdit} onClick={onCreateThread}>
                    <PlusIcon />
                    <T>New</T>
                  </Button>
                </div>
              </div>

              {(searchOpen || runningThreadCount > 0 || filter === "running") && (
                <div className="shrink-0 space-y-1.5 border-b border-border/70 px-2.5 pb-2">
                  {searchOpen && (
                    <Input
                      size="compact"
                      autoFocus
                      aria-label={gt`Filter threads`}
                      placeholder={gt`Filter threads…`}
                      value={query}
                      onChange={(event) => setQuery(event.currentTarget.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Escape") {
                          event.stopPropagation();
                          setQuery("");
                          setSearchOpen(false);
                        }
                      }}
                    />
                  )}
                  {(runningThreadCount > 0 || filter === "running") && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-pressed={filter === "all"}
                        onClick={() => setFilter("all")}
                        className={cn(
                          "rounded-md px-2 py-0.5 text-2xs font-medium transition-colors",
                          filter === "all"
                            ? "bg-accent text-accent-foreground"
                            : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
                        )}
                      >
                        <T>All</T>
                      </button>
                      <button
                        type="button"
                        aria-pressed={filter === "running"}
                        onClick={() => setFilter("running")}
                        className={cn(
                          "flex items-center gap-1 rounded-md px-2 py-0.5 text-2xs font-medium transition-colors",
                          filter === "running"
                            ? "bg-info/15 text-info-foreground"
                            : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
                        )}
                      >
                        <span className="inline-flex shrink-0 text-info" aria-hidden="true">
                          <Spinner size="xs" aria-hidden="true" role="presentation" />
                        </span>
                        <T>Running</T>
                        <span className="tabular-nums">{runningThreadCount}</span>
                      </button>
                    </div>
                  )}
                </div>
              )}

              <div
                className="min-h-0 flex-1 overflow-y-auto px-1.5 py-2"
                onMouseLeave={() => onHoverThread(undefined)}
              >
                {visibleThreads.length === 0 ? (
                  <p className="px-2 py-6 text-center text-xs text-muted-foreground">
                    {threads.length === 0 ? (
                      <T>Add a prompt to start a thread.</T>
                    ) : (
                      <T>No matching threads.</T>
                    )}
                  </p>
                ) : (
                  <ul className="space-y-1">
                    {visibleThreads.map((thread) => {
                      const isSelected = selectedThreadId === thread.id;
                      const isExpanded =
                        expandedThreads.has(thread.id) || normalizedQuery.length > 0;
                      const title = thread.title || gt`Untitled prompt`;

                      return (
                        <li
                          key={thread.id}
                          onMouseEnter={() => onHoverThread(thread.id)}
                          onMouseLeave={() => onHoverThread(undefined)}
                        >
                          <div
                            className={cn(
                              "group/thread flex items-center gap-1 rounded-lg px-1 py-1 transition-colors",
                              isSelected
                                ? "bg-accent text-accent-foreground"
                                : "hover:bg-accent/55",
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

                            {canEdit && editingThread === thread.id ? (
                              <Input
                                size="compact"
                                autoFocus
                                aria-label={gt`Rename thread`}
                                defaultValue={
                                  snapshot.nodes
                                    .find((node) => node.id === thread.anchorNodeId)
                                    ?.title?.trim() || thread.title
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
                                  onDoubleClick={
                                    canEdit ? () => setEditingThread(thread.id) : undefined
                                  }
                                  onClick={() => {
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
                                  <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
                                    {title}
                                  </span>
                                  {thread.status === "running" ? (
                                    <span
                                      className="inline-flex shrink-0 items-center gap-1 text-2xs text-muted-foreground tabular-nums"
                                      aria-label={gt`Running`}
                                    >
                                      <span className="inline-flex text-info" aria-hidden="true">
                                        <Spinner size="xs" aria-hidden="true" role="presentation" />
                                      </span>
                                      {thread.cardCount}
                                    </span>
                                  ) : thread.status === "failed" ? (
                                    <span className="inline-flex shrink-0 items-center gap-1 text-2xs text-muted-foreground tabular-nums">
                                      <AlertCircleIcon
                                        className="size-3.5 shrink-0 text-destructive"
                                        aria-label={gt`Failed`}
                                      />
                                      {thread.cardCount}
                                    </span>
                                  ) : (
                                    <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
                                      {thread.cardCount}
                                    </span>
                                  )}
                                </button>
                                {canEdit && (
                                  <span className="shrink-0 opacity-0 group-hover/thread:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100">
                                    <SharedTooltipTrigger
                                      label={gt`Rename thread`}
                                      render={
                                        <Button
                                          size="icon-xs"
                                          variant="ghost-muted"
                                          aria-label={gt`Rename thread`}
                                          onClick={() => setEditingThread(thread.id)}
                                        />
                                      }
                                    >
                                      <PencilIcon />
                                    </SharedTooltipTrigger>
                                  </span>
                                )}
                              </>
                            )}
                          </div>

                          {isExpanded && thread.rootItems.length > 0 && (
                            <CanvasThreadTreeBranch
                              items={thread.rootItems}
                              selectedNodeIds={selectedNodeIds}
                              collapsedNodes={collapsedNodes}
                              forceExpand={normalizedQuery.length > 0}
                              isRootLevel
                              onToggleCollapse={toggleNodeCollapsed}
                              onFocusCard={onFocusCard}
                            />
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}

                {visibleLooseCards.length > 0 && (
                  <div className="mt-3 border-t border-border/70 pt-2">
                    <button
                      type="button"
                      aria-expanded={looseOpen}
                      onClick={() => setLooseOpen(!looseOpen)}
                      className="flex w-full items-center gap-1 rounded px-1.5 py-1 text-2xs font-medium tracking-wide text-muted-foreground uppercase hover:text-foreground"
                    >
                      {looseOpen ? (
                        <ChevronDownIcon className="size-3 shrink-0" aria-hidden />
                      ) : (
                        <ChevronRightIcon className="size-3 shrink-0" aria-hidden />
                      )}
                      <span className="flex-1 text-left">
                        <T>Loose cards</T>
                      </span>
                      <span className="tabular-nums">{visibleLooseCards.length}</span>
                    </button>
                    {looseOpen && (
                      <ul className="mt-1 space-y-0.5 px-1">
                        {visibleLooseCards.map((card) => {
                          const isSelected = selectedNodeIds.has(card.id);
                          const label = canvasNodeLabel(card) || cardFallbackLabel(card.kind, gt);
                          return (
                            <li key={card.id}>
                              <button
                                type="button"
                                onClick={() => onFocusCard(card.id)}
                                className={cn(
                                  "flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-xs transition-colors hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                                  isSelected
                                    ? "bg-accent text-accent-foreground"
                                    : "text-muted-foreground",
                                )}
                              >
                                <CardKindIcon kind={card.kind} />
                                <span
                                  className={cn(
                                    "min-w-0 flex-1 truncate",
                                    isSelected && "text-foreground",
                                  )}
                                >
                                  {label}
                                </span>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </aside>
  );
}
