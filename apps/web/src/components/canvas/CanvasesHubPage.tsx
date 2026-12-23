import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { Link, useNavigate } from "@tanstack/react-router";
import { part, plural, T, useGT, useMessages } from "gt-react";
import {
  ArrowUpDownIcon,
  CheckIcon,
  EllipsisIcon,
  LayoutGridIcon,
  ListIcon,
  MessageSquareDashedIcon,
  PencilIcon,
  PlusIcon,
  SearchIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useId, useState } from "react";

import { openCommandPalette } from "~/commandPaletteBus";

import { Button } from "~/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "~/components/ui/empty";
import { Input } from "~/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "~/components/ui/input-group";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "~/components/ui/menu";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { SidebarInset } from "~/components/ui/sidebar";
import { Skeleton } from "~/components/ui/skeleton";
import { ProjectFavicon } from "~/components/ProjectFavicon";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { isElectron } from "~/env";
import { cn } from "~/lib/utils";
import { COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS } from "~/workspaceTitlebar";
import { CanvasActivityDot } from "./CanvasActivity";
import { CanvasProjectIcon } from "./CanvasProjectIcon";
import { canvasBoardKey, canvasBoardTone } from "./canvasUnread";
import { useUiStateStore } from "~/uiStateStore";
import { Spinner } from "~/components/ui/spinner";
import { formatRelativeTimeLabel } from "~/timestampFormat";

import {
  filterAndSortCanvasHubEntries,
  type CanvasHubProjectOption,
  type CanvasHubSort,
  type CanvasHubViewMode,
} from "./canvasHub";
import { useCanvasBoardActions } from "./useCanvasBoardActions";
import { useCanvasHub, type CanvasHubEntryWithProject } from "./useCanvasHub";
import { useCreateCanvas } from "./useCreateCanvas";

const VIEW_MODE_STORAGE_KEY = "t3code:canvas-hub:view-mode";
const SORT_STORAGE_KEY = "t3code:canvas-hub:sort";

const HUB_GRID = "grid grid-cols-1 gap-4 sm:grid-cols-[repeat(auto-fill,14rem)]";
const HUB_LINK =
  "min-w-0 flex-1 after:absolute after:inset-0 after:rounded-[inherit] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring";

function readStoredViewMode(): CanvasHubViewMode {
  try {
    return window.localStorage.getItem(VIEW_MODE_STORAGE_KEY) === "list" ? "list" : "grid";
  } catch {
    return "grid";
  }
}

function writeStoredViewMode(mode: CanvasHubViewMode) {
  try {
    window.localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode);
  } catch {}
}

function readStoredSort(): CanvasHubSort {
  try {
    const raw = window.localStorage.getItem(SORT_STORAGE_KEY);
    if (raw === "title" || raw === "cards" || raw === "updated") return raw;
    return "updated";
  } catch {
    return "updated";
  }
}

function writeStoredSort(sort: CanvasHubSort) {
  try {
    window.localStorage.setItem(SORT_STORAGE_KEY, sort);
  } catch {}
}

function CanvasPreviewSurface({
  boardId,
  nodeCount,
}: {
  readonly boardId: string;
  readonly nodeCount: number;
}) {
  const patternId = `canvas-hub-dots-${boardId}`;
  return (
    <div
      aria-hidden
      className="relative aspect-[16/10] w-full overflow-hidden border-b border-border bg-background/80"
    >
      <svg className="pointer-events-none absolute inset-0 size-full text-border" aria-hidden>
        <defs>
          <pattern id={patternId} width="14" height="14" patternUnits="userSpaceOnUse">
            <circle cx="7" cy="7" r="1" fill="currentColor" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill={`url(#${patternId})`} />
      </svg>
      {nodeCount > 0 ? (
        <div className="relative flex h-full w-full items-center justify-center p-5">
          <div className="flex items-start gap-2.5 opacity-80 transition-opacity group-hover/canvas-card:opacity-100 group-focus-within/canvas-card:opacity-100">
            <div className="flex w-20 flex-col gap-1.5 rounded-lg border border-border bg-card p-2 shadow-xs">
              <div className="h-1.5 w-11 rounded-full bg-foreground/20" />
              <div className="h-1 w-14 rounded-full bg-muted-foreground/25" />
              <div className="h-1 w-9 rounded-full bg-muted-foreground/20" />
            </div>
            {nodeCount > 1 && (
              <div className="mt-3 flex w-24 flex-col gap-1.5 rounded-lg border border-border bg-card p-2 shadow-xs">
                <div className="h-1.5 w-14 rounded-full bg-foreground/20" />
                <div className="h-1 w-full rounded-full bg-muted-foreground/25" />
                <div className="h-1 w-16 rounded-full bg-muted-foreground/20" />
                {nodeCount > 2 && <div className="h-1 w-12 rounded-full bg-muted-foreground/15" />}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="relative flex h-full w-full items-center justify-center">
          <div className="flex size-8 items-center justify-center rounded-lg border border-dashed border-border/90 bg-card/60 text-muted-foreground/60">
            <LayoutGridIcon className="size-4" />
          </div>
        </div>
      )}
    </div>
  );
}

function CanvasHubItem({
  entry,
  viewMode,
  showEnvironment,
  deferIcon,
}: {
  readonly entry: CanvasHubEntryWithProject;
  readonly viewMode: CanvasHubViewMode;
  readonly showEnvironment: boolean;
  readonly deferIcon: boolean;
}) {
  const gt = useGT();
  const messages = useMessages();
  const navigate = useNavigate();
  const actions = useCanvasBoardActions(entry.environmentId, entry.board);
  const seenAt = useUiStateStore(
    (state) => state.canvasBoardSeenAtByKey[canvasBoardKey(entry.environmentId, entry.board.id)],
  );
  const tone = canvasBoardTone(entry.board, seenAt);
  const pill = tone && (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-2xs font-medium",
        tone === "warning"
          ? "bg-warning/15 text-warning-foreground"
          : tone === "info"
            ? "bg-info/15 text-info-foreground"
            : tone === "destructive"
              ? "bg-destructive/15 text-destructive"
              : "bg-success/15 text-success-foreground",
      )}
    >
      {tone === "info" ? (
        <>
          <Spinner size="xs" aria-hidden role="presentation" />
          {gt`${{ count: entry.board.runningCount }} running`}
        </>
      ) : (
        <>
          <CanvasActivityDot tone={tone} />
          {tone === "warning"
            ? gt`${{ count: entry.board.pendingAttentionCount }} waiting on you`
            : tone === "destructive"
              ? gt`Failed`
              : gt`Done`}
        </>
      )}
    </span>
  );
  const [draftTitle, setDraftTitle] = useState<string>();
  const [saving, setSaving] = useState(false);

  const openCanvas = () => {
    void navigate({
      to: "/canvas/$environmentId/$canvasId",
      params: { environmentId: entry.environmentId, canvasId: entry.board.id },
    });
  };

  const commitRename = async () => {
    if (draftTitle === undefined || saving) return;
    const trimmed = draftTitle.trim();
    if (!trimmed || trimmed === entry.board.title) {
      setDraftTitle(undefined);
      return;
    }
    setSaving(true);
    const saved = await actions.rename(trimmed);
    setSaving(false);
    if (saved) setDraftTitle(undefined);
  };

  const updatedLabel = formatRelativeTimeLabel(entry.board.updatedAt, undefined, messages);
  const cardCountLabel = gt`${plural(
    { count: entry.board.nodeCount },
    {
      one: part`${{ count: entry.board.nodeCount }} card`,
      other: part`${{ count: entry.board.nodeCount }} cards`,
    },
  )}`;
  const locationLabel = showEnvironment
    ? `${entry.projectTitle} · ${entry.environmentLabel}`
    : entry.projectTitle;

  const actionsMenu = (actions.canRename || actions.canRemove) && draftTitle === undefined && (
    <div className="relative z-10 shrink-0 opacity-0 transition-opacity has-aria-expanded:opacity-100 group-focus-within/canvas-card:opacity-100 group-hover/canvas-card:opacity-100 pointer-coarse:opacity-100">
      <Menu>
        <MenuTrigger
          render={
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={gt`Canvas actions`}
              onClick={(event) => event.stopPropagation()}
            />
          }
        >
          <EllipsisIcon />
        </MenuTrigger>
        <MenuPopup align="end">
          <MenuItem onClick={openCanvas}>
            <LayoutGridIcon />
            <T>Open canvas</T>
          </MenuItem>
          {actions.canRename && (
            <MenuItem onClick={() => setDraftTitle(entry.board.title)}>
              <PencilIcon />
              <T>Rename canvas</T>
            </MenuItem>
          )}
          {actions.canRemove && (
            <>
              <MenuSeparator />
              <MenuItem variant="destructive" onClick={() => void actions.remove()}>
                <Trash2Icon />
                <T>Delete canvas</T>
              </MenuItem>
            </>
          )}
        </MenuPopup>
      </Menu>
    </div>
  );

  const renameForm = draftTitle !== undefined && (
    <form
      className={cn(
        "flex min-w-0 flex-1 items-center",
        viewMode === "grid" ? "min-h-10" : "min-h-9",
      )}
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
        disabled={saving}
        onChange={(event) => setDraftTitle(event.currentTarget.value)}
        onBlur={() => void commitRename()}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            setDraftTitle(undefined);
          }
        }}
      />
    </form>
  );

  if (viewMode === "list") {
    return (
      <li className="group/canvas-card relative flex items-center gap-3 rounded-lg border border-border bg-card px-3 py-2.5 transition-colors hover:border-foreground/20 hover:bg-accent/35">
        <div className="flex size-8 shrink-0 items-center justify-center rounded-md border border-border bg-background/80 text-muted-foreground">
          <CanvasProjectIcon
            project={entry.project}
            fallbackProjects={entry.projectIconFallbacks}
            isScratch={entry.isScratch}
            className="size-4 shrink-0"
            defer={deferIcon}
          />
        </div>
        {draftTitle !== undefined ? (
          renameForm
        ) : (
          <Link
            to="/canvas/$environmentId/$canvasId"
            params={{ environmentId: entry.environmentId, canvasId: entry.board.id }}
            className={cn(HUB_LINK, "flex items-center gap-4 rounded-lg")}
          >
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium text-foreground">
                {entry.board.title}
              </div>
              <div className="truncate text-xs text-muted-foreground">{locationLabel}</div>
            </div>
            {pill}
            <span className="hidden shrink-0 text-xs text-muted-foreground tabular-nums sm:inline">
              {cardCountLabel}
            </span>
            <span className="hidden w-20 shrink-0 text-right text-xs text-muted-foreground tabular-nums md:inline">
              {updatedLabel}
            </span>
          </Link>
        )}
        {actionsMenu}
      </li>
    );
  }

  return (
    <li
      className={cn(
        "group/canvas-card relative flex flex-col overflow-hidden rounded-xl border bg-card transition-colors hover:bg-accent/35",
        tone === "warning"
          ? "border-warning/45"
          : tone === "info"
            ? "border-info/45"
            : tone === "destructive"
              ? "border-destructive/45"
              : tone === "success"
                ? "border-success/45"
                : "border-border hover:border-foreground/25",
      )}
    >
      <div className="relative">
        <CanvasPreviewSurface boardId={entry.board.id} nodeCount={entry.board.nodeCount} />
        {pill && (
          <span className="absolute right-2 top-2 inline-flex rounded-full bg-card">{pill}</span>
        )}
      </div>
      <div className="p-3">
        {draftTitle !== undefined ? (
          renameForm
        ) : (
          <>
            <div className="flex items-center gap-1.5">
              <Link
                to="/canvas/$environmentId/$canvasId"
                params={{ environmentId: entry.environmentId, canvasId: entry.board.id }}
                className={cn(HUB_LINK, "truncate rounded-xl text-sm font-medium text-foreground")}
              >
                {entry.board.title}
              </Link>
              {actionsMenu}
            </div>
            <div className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
              <span className="inline-flex min-w-0 items-center gap-1">
                <CanvasProjectIcon
                  project={entry.project}
                  fallbackProjects={entry.projectIconFallbacks}
                  isScratch={entry.isScratch}
                  className="size-3 shrink-0"
                  defer={deferIcon}
                />
                <span className="truncate">{locationLabel}</span>
              </span>
              <span aria-hidden>·</span>
              <span className="shrink-0 tabular-nums">{cardCountLabel}</span>
              {updatedLabel && (
                <>
                  <span aria-hidden>·</span>
                  <span className="shrink-0 tabular-nums">{updatedLabel}</span>
                </>
              )}
            </div>
          </>
        )}
      </div>
    </li>
  );
}

function NewCanvasControl({
  canCreate,
  creating,
  onCreate,
}: {
  readonly canCreate: boolean;
  readonly creating: boolean;
  readonly onCreate: () => void;
}) {
  if (!canCreate) return null;

  return (
    <Button size="sm" disabled={creating} onClick={onCreate}>
      <PlusIcon />
      <span className="hidden sm:inline">
        <T>New canvas</T>
      </span>
      <span className="sm:hidden">
        <T>New</T>
      </span>
    </Button>
  );
}

function NewCanvasHubItem({
  viewMode,
  creating,
  onCreate,
}: {
  readonly viewMode: CanvasHubViewMode;
  readonly creating: boolean;
  readonly onCreate: () => void;
}) {
  const patternId = `canvas-hub-new-dots-${useId()}`;

  return (
    <li className={viewMode === "grid" ? "flex" : undefined}>
      <button
        type="button"
        disabled={creating}
        onClick={onCreate}
        className={cn(
          "group/new-canvas relative isolate flex w-full cursor-pointer items-center justify-center overflow-hidden border border-border bg-card text-foreground transition-colors hover:border-foreground/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-60",
          viewMode === "list" ? "rounded-lg px-3 py-2" : "min-h-48 flex-1 rounded-xl p-4",
        )}
      >
        <span aria-hidden className="pointer-events-none absolute inset-0 -z-10 bg-background/80">
          <svg className="absolute inset-0 size-full text-border" aria-hidden>
            <defs>
              <pattern id={patternId} width="14" height="14" patternUnits="userSpaceOnUse">
                <circle cx="7" cy="7" r="1" fill="currentColor" />
              </pattern>
            </defs>
            <rect width="100%" height="100%" fill={`url(#${patternId})`} />
          </svg>
          {viewMode === "list" ? (
            <svg
              viewBox="0 0 600 48"
              preserveAspectRatio="none"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              className="absolute inset-0 size-full text-info/45 opacity-80 transition-[color,opacity] duration-150 group-hover/new-canvas:text-info group-hover/new-canvas:opacity-100 group-focus-visible/new-canvas:text-info group-focus-visible/new-canvas:opacity-100"
              aria-hidden
            >
              <path vectorEffect="non-scaling-stroke" d="M0 24H600" />
            </svg>
          ) : (
            <svg
              viewBox="0 0 224 204"
              preserveAspectRatio="none"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              className="absolute inset-0 size-full text-info/45 opacity-80 transition-[color,opacity] duration-150 group-hover/new-canvas:text-info group-hover/new-canvas:opacity-100 group-focus-visible/new-canvas:text-info group-focus-visible/new-canvas:opacity-100"
              aria-hidden
            >
              <path
                vectorEffect="non-scaling-stroke"
                d="M-4 46C23 46 3 102 33 102H191C221 102 201 158 228 158"
              />
            </svg>
          )}
        </span>
        <span
          className={cn(
            "relative inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-foreground/15 bg-card font-semibold tracking-tight text-foreground shadow-sm transition-[border-color,box-shadow,transform] duration-150",
            "before:pointer-events-none before:absolute before:top-1/2 before:-left-1 before:size-2 before:-translate-y-1/2 before:rounded-full before:border-2 before:border-info before:bg-card",
            "after:pointer-events-none after:absolute after:top-1/2 after:-right-1 after:size-2 after:-translate-y-1/2 after:rounded-full after:border-2 after:border-info after:bg-card",
            "group-hover/new-canvas:border-info group-hover/new-canvas:ring-2 group-hover/new-canvas:ring-info/20",
            "group-focus-visible/new-canvas:border-info group-focus-visible/new-canvas:ring-2 group-focus-visible/new-canvas:ring-inset group-focus-visible/new-canvas:ring-info/20",
            "group-active/new-canvas:scale-[0.97]",
            viewMode === "list" ? "h-9 px-3.5 text-sm" : "h-11 px-4 text-sm",
          )}
        >
          <PlusIcon className="size-4 text-info-foreground" aria-hidden />
          <T>New canvas</T>
        </span>
      </button>
    </li>
  );
}

export function CanvasesHubPage() {
  const gt = useGT();
  const {
    entries,
    loading,
    noProjectOption,
    activeProject,
    effectiveProjectKey,
    projectOptions,
    creatableProjects,
    showEnvironment,
  } = useCanvasHub();
  const { createCanvas, createScratchCanvas, creating } = useCreateCanvas();
  const navigate = useNavigate();
  const setSelectedProjectKey = (project: string | null) =>
    void navigate({ to: "/canvases", search: project ? { project } : {} });
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<CanvasHubSort>(readStoredSort);
  const [viewMode, setViewMode] = useState<CanvasHubViewMode>(readStoredViewMode);

  const visibleEntries = filterAndSortCanvasHubEntries(entries, {
    projectKey: effectiveProjectKey,
    query,
    sort,
  });

  const handleSortChange = (next: CanvasHubSort) => {
    setSort(next);
    writeStoredSort(next);
  };

  const handleViewModeChange = (next: CanvasHubViewMode) => {
    setViewMode(next);
    writeStoredViewMode(next);
  };

  const canCreate = creatableProjects.length > 0;
  const showNewCanvasItem = canCreate && !query.trim();

  const createForOption = (option: CanvasHubProjectOption) => {
    if (option.isScratch) {
      if (option.environmentId !== null) void createScratchCanvas(option.environmentId);
      return;
    }
    void createCanvas(scopeProjectRef(option.environmentId, option.projectId));
  };

  const handleCreate = () => {
    if (activeProject?.canCreate) {
      createForOption(activeProject);
      return;
    }
    if (creatableProjects.length === 1) {
      createForOption(creatableProjects[0]!);
      return;
    }
    openCommandPalette({ open: "new-canvas-in" });
  };

  const sortLabel =
    sort === "title" ? gt`Alphabetical` : sort === "cards" ? gt`Most cards` : gt`Recently updated`;

  return (
    <SidebarInset className="flex h-dvh min-w-0 flex-row overflow-hidden">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <WorkspacePageHeader electron={isElectron} className="gap-2 border-b border-border">
          <div className="min-w-0 flex-1 max-w-sm [-webkit-app-region:no-drag]">
            <InputGroup>
              <InputGroupAddon align="inline-start">
                <SearchIcon className="text-muted-foreground" aria-hidden />
              </InputGroupAddon>
              <InputGroupInput
                size="sm"
                type="search"
                aria-label={gt`Search canvas`}
                placeholder={gt({ context: "search field placeholder" })`Search`}
                value={query}
                onChange={(event) => setQuery(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape" && query) {
                    event.stopPropagation();
                    setQuery("");
                  }
                }}
              />
              {query && (
                <InputGroupAddon align="inline-end">
                  <Button
                    size="icon-micro"
                    variant="ghost-muted"
                    aria-label={gt`Clear search`}
                    onClick={() => setQuery("")}
                  >
                    <XIcon />
                  </Button>
                </InputGroupAddon>
              )}
            </InputGroup>
          </div>

          <div className="ml-auto flex shrink-0 items-center gap-1.5 [-webkit-app-region:no-drag]">
            <Menu>
              <MenuTrigger render={<Button size="sm" variant="outline" aria-label={sortLabel} />}>
                <ArrowUpDownIcon />
                <span className="hidden sm:inline">{sortLabel}</span>
              </MenuTrigger>
              <MenuPopup align="end">
                <MenuItem onClick={() => handleSortChange("updated")}>
                  <CheckIcon className={cn(sort !== "updated" && "opacity-0")} />
                  <T>Recently updated</T>
                </MenuItem>
                <MenuItem onClick={() => handleSortChange("title")}>
                  <CheckIcon className={cn(sort !== "title" && "opacity-0")} />
                  <T>Alphabetical</T>
                </MenuItem>
                <MenuItem onClick={() => handleSortChange("cards")}>
                  <CheckIcon className={cn(sort !== "cards" && "opacity-0")} />
                  <T>Most cards</T>
                </MenuItem>
              </MenuPopup>
            </Menu>

            <div className="flex items-center gap-0.5 rounded-lg border border-border bg-card p-px">
              <SharedTooltipTrigger
                label={gt`Grid view`}
                side="bottom"
                render={
                  <Button
                    size="icon-xs"
                    variant={viewMode === "grid" ? "secondary" : "ghost-muted"}
                    aria-label={gt`Grid view`}
                    aria-pressed={viewMode === "grid"}
                    onClick={() => handleViewModeChange("grid")}
                  />
                }
              >
                <LayoutGridIcon />
              </SharedTooltipTrigger>
              <SharedTooltipTrigger
                label={gt`List view`}
                side="bottom"
                render={
                  <Button
                    size="icon-xs"
                    variant={viewMode === "list" ? "secondary" : "ghost-muted"}
                    aria-label={gt`List view`}
                    aria-pressed={viewMode === "list"}
                    onClick={() => handleViewModeChange("list")}
                  />
                }
              >
                <ListIcon />
              </SharedTooltipTrigger>
            </div>

            <NewCanvasControl canCreate={canCreate} creating={creating} onCreate={handleCreate} />
          </div>
        </WorkspacePageHeader>

        {(noProjectOption || projectOptions.length > 0) && (
          <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border px-4 py-2 md:hidden">
            <button
              type="button"
              aria-pressed={effectiveProjectKey === null}
              onClick={() => setSelectedProjectKey(null)}
              className={cn(
                "shrink-0 rounded-full px-2.5 py-1 text-xs font-medium transition-colors",
                effectiveProjectKey === null
                  ? "bg-accent text-accent-foreground"
                  : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
              )}
            >
              <T>All canvases</T>
            </button>
            {noProjectOption && (
              <button
                type="button"
                aria-pressed={effectiveProjectKey === noProjectOption.key}
                onClick={() => setSelectedProjectKey(noProjectOption.key)}
                className={cn(
                  "inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium transition-colors",
                  effectiveProjectKey === noProjectOption.key
                    ? "bg-accent text-accent-foreground"
                    : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
                )}
              >
                <MessageSquareDashedIcon className="size-3.5 shrink-0" aria-hidden />
                {noProjectOption.title}
                <CanvasActivityDot tone={noProjectOption.tone} />
              </button>
            )}
            {projectOptions.map((project) => {
              const isActive = effectiveProjectKey === project.key;
              return (
                <button
                  key={project.key}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => setSelectedProjectKey(project.key)}
                  className={cn(
                    "inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium transition-colors",
                    isActive
                      ? "bg-accent text-accent-foreground"
                      : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
                  )}
                >
                  <ProjectFavicon
                    project={project.project}
                    fallbackProjects={project.projectIconFallbacks}
                    className="size-3.5 shrink-0"
                    defer={projectOptions.length > 6}
                  />
                  {project.title}
                  <CanvasActivityDot tone={project.tone} />
                </button>
              );
            })}
          </div>
        )}

        <div
          className={cn(
            "min-h-0 flex-1 overflow-y-auto px-4 py-6 max-md:pl-4! md:pl-(--workspace-gutter-start) md:pr-(--workspace-gutter-end) [[data-panel-animations=true]_&]:motion-safe:transition-[padding-left] [[data-panel-animations=true]_&]:motion-safe:duration-(--panel-animation-duration) [[data-panel-animations=true]_&]:motion-safe:ease-out",
            COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS,
          )}
        >
          <div className="mb-5 flex items-baseline gap-2">
            <h1 className="truncate text-lg font-semibold text-foreground">
              {activeProject ? activeProject.title : <T>All canvases</T>}
            </h1>
            {!loading && (
              <span className="text-xs text-muted-foreground tabular-nums">
                {visibleEntries.length}
              </span>
            )}
          </div>

          {loading && entries.length === 0 ? (
            <div className={HUB_GRID}>
              {[0, 1, 2, 3].map((slot) => (
                <div key={slot} className="overflow-hidden rounded-xl border border-border bg-card">
                  <div className="aspect-[16/10] w-full overflow-hidden">
                    <Skeleton shape="block" className="size-full" />
                  </div>
                  <div className="space-y-2 p-3">
                    <Skeleton shape="block" className="h-4 w-3/4" />
                    <Skeleton shape="block" className="h-3 w-1/2" />
                  </div>
                </div>
              ))}
            </div>
          ) : visibleEntries.length === 0 ? (
            <Empty size="compact">
              <EmptyMedia variant="icon">
                <LayoutGridIcon />
              </EmptyMedia>
              <EmptyHeader>
                <EmptyTitle>
                  {query.trim() ? (
                    <T>No matching canvas</T>
                  ) : activeProject?.isScratch ? (
                    <T>No canvas without a project</T>
                  ) : activeProject ? (
                    <T>No canvas in this project</T>
                  ) : (
                    <T>No canvas yet</T>
                  )}
                </EmptyTitle>
                <EmptyDescription>
                  {query.trim() ? (
                    <T>Try a different search term or clear the filter.</T>
                  ) : creatableProjects.length > 0 ? (
                    <T>
                      Create a canvas to explore ideas, run branches, and wire context visually.
                    </T>
                  ) : (
                    <T>Add a project to create your first canvas.</T>
                  )}
                </EmptyDescription>
              </EmptyHeader>
              <div className="flex items-center gap-2">
                {query.trim() ? (
                  <Button size="sm" variant="outline" onClick={() => setQuery("")}>
                    <T>Clear search</T>
                  </Button>
                ) : canCreate ? (
                  <NewCanvasControl
                    canCreate={canCreate}
                    creating={creating}
                    onCreate={handleCreate}
                  />
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => openCommandPalette({ open: "add-project" })}
                  >
                    <PlusIcon />
                    <T>Add project</T>
                  </Button>
                )}
              </div>
            </Empty>
          ) : viewMode === "list" ? (
            <ul className="space-y-2" aria-label={gt`Canvas`}>
              {showNewCanvasItem && (
                <NewCanvasHubItem viewMode="list" creating={creating} onCreate={handleCreate} />
              )}
              {visibleEntries.map((entry) => (
                <CanvasHubItem
                  key={entry.key}
                  entry={entry}
                  viewMode="list"
                  showEnvironment={showEnvironment}
                  deferIcon={visibleEntries.length > 6}
                />
              ))}
            </ul>
          ) : (
            <ul className={HUB_GRID} aria-label={gt`Canvas`}>
              {showNewCanvasItem && (
                <NewCanvasHubItem viewMode="grid" creating={creating} onCreate={handleCreate} />
              )}
              {visibleEntries.map((entry) => (
                <CanvasHubItem
                  key={entry.key}
                  entry={entry}
                  viewMode="grid"
                  showEnvironment={showEnvironment}
                  deferIcon={visibleEntries.length > 6}
                />
              ))}
            </ul>
          )}
        </div>
      </div>
    </SidebarInset>
  );
}
