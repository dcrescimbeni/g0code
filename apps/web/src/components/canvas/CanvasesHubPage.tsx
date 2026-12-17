import { groupBy } from "effect/Array";
import { useAtomValue } from "@effect/atom-react";
import { scopedProjectKey, scopeProjectRef } from "@t3tools/client-runtime/environment";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import type { CanvasBoard, EnvironmentId } from "@t3tools/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import { part, plural, T, useGT, useMessages } from "gt-react";
import {
  ArrowUpDownIcon,
  CheckIcon,
  ChevronDownIcon,
  EllipsisIcon,
  FolderIcon,
  LayoutGridIcon,
  ListIcon,
  MessageSquareIcon,
  PencilIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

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
import { isElectron } from "~/env";
import { cn } from "~/lib/utils";
import { CanvasActivityDot } from "./CanvasActivity";
import { canvasBoardKey, canvasBoardTone, summarizeCanvasActivity } from "./canvasUnread";
import { useUiStateStore } from "~/uiStateStore";
import { Spinner } from "~/components/ui/spinner";
import { canvasBoardsStateByEnvironment } from "~/state/canvas";
import { useProjects } from "~/state/entities";
import { useConnectedEnvironmentIds, useEnvironments } from "~/state/environments";
import { environmentServerConfigsAtom } from "~/state/server";
import { formatRelativeTimeLabel } from "~/timestampFormat";

import {
  buildCanvasHubProjectOptions,
  filterAndSortCanvasHubEntries,
  type CanvasHubEntry,
  type CanvasHubProjectOption,
  type CanvasHubSort,
  type CanvasHubViewMode,
} from "./canvasHub";
import { useCanvasBoardActions } from "./useCanvasBoardActions";
import { useCanvasCreationEnvironments, useCreateCanvas } from "./useCreateCanvas";

const VIEW_MODE_STORAGE_KEY = "t3code:canvas-hub:view-mode";
const SORT_STORAGE_KEY = "t3code:canvas-hub:sort";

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
          <div className="flex items-start gap-2.5 opacity-80 transition-transform duration-200 group-hover/canvas-card:scale-[1.02]">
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
}: {
  readonly entry: CanvasHubEntry;
  readonly viewMode: CanvasHubViewMode;
  readonly showEnvironment: boolean;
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
        tone === "info"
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
          {tone === "destructive" ? gt`Failed` : gt`Done`}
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
    <div className="shrink-0 opacity-0 transition-opacity focus-within:opacity-100 group-hover/canvas-card:opacity-100 pointer-coarse:opacity-100">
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
      <li className="group/canvas-card flex items-center gap-3 rounded-lg border border-border bg-card px-3 py-2.5 transition-colors hover:border-foreground/20 hover:bg-accent/35">
        <div className="flex size-8 shrink-0 items-center justify-center rounded-md border border-border bg-background/80 text-muted-foreground">
          <LayoutGridIcon className="size-4" aria-hidden />
        </div>
        {draftTitle !== undefined ? (
          renameForm
        ) : (
          <Link
            to="/canvas/$environmentId/$canvasId"
            params={{ environmentId: entry.environmentId, canvasId: entry.board.id }}
            className="flex min-w-0 flex-1 items-center gap-4 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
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
        "group/canvas-card flex flex-col overflow-hidden rounded-xl border bg-card transition-colors hover:border-foreground/20",
        tone === "info"
          ? "border-info/45"
          : tone === "destructive"
            ? "border-destructive/45"
            : tone === "success"
              ? "border-success/45"
              : "border-border",
      )}
    >
      <Link
        to="/canvas/$environmentId/$canvasId"
        params={{ environmentId: entry.environmentId, canvasId: entry.board.id }}
        tabIndex={-1}
        aria-hidden
        className="relative block"
      >
        <CanvasPreviewSurface boardId={entry.board.id} nodeCount={entry.board.nodeCount} />
        {pill && (
          <span className="absolute right-2 top-2 inline-flex rounded-full bg-card">{pill}</span>
        )}
      </Link>
      <div className="flex items-start gap-2 p-3">
        {draftTitle !== undefined ? (
          renameForm
        ) : (
          <Link
            to="/canvas/$environmentId/$canvasId"
            params={{ environmentId: entry.environmentId, canvasId: entry.board.id }}
            className="min-w-0 flex-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <div className="truncate text-sm font-medium text-foreground">{entry.board.title}</div>
            <div className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
              <span className="min-w-0 truncate">{locationLabel}</span>
              <span aria-hidden>·</span>
              <span className="shrink-0 tabular-nums">{cardCountLabel}</span>
              {updatedLabel && (
                <>
                  <span aria-hidden>·</span>
                  <span className="shrink-0 tabular-nums">{updatedLabel}</span>
                </>
              )}
            </div>
          </Link>
        )}
        {actionsMenu}
      </div>
    </li>
  );
}

function NewCanvasControl({
  activeProject,
  creatableProjects,
  showEnvironment,
  creating,
  onCreate,
}: {
  readonly activeProject: CanvasHubProjectOption | null;
  readonly creatableProjects: readonly CanvasHubProjectOption[];
  readonly showEnvironment: boolean;
  readonly creating: boolean;
  readonly onCreate: (environmentId: EnvironmentId, projectId: CanvasBoard["projectId"]) => void;
}) {
  if (creatableProjects.length === 0) return null;

  const newLabel = (
    <>
      <span className="hidden sm:inline">
        <T>New canvas</T>
      </span>
      <span className="sm:hidden">
        <T>New</T>
      </span>
    </>
  );

  if (activeProject?.canCreate) {
    return (
      <Button
        size="sm"
        disabled={creating}
        onClick={() => onCreate(activeProject.environmentId, activeProject.projectId)}
      >
        <PlusIcon />
        {newLabel}
      </Button>
    );
  }

  if (creatableProjects.length === 1) {
    const only = creatableProjects[0]!;
    return (
      <Button
        size="sm"
        disabled={creating}
        onClick={() => onCreate(only.environmentId, only.projectId)}
      >
        <PlusIcon />
        {newLabel}
      </Button>
    );
  }

  return (
    <Menu>
      <MenuTrigger render={<Button size="sm" disabled={creating} />}>
        <PlusIcon />
        {newLabel}
        <ChevronDownIcon />
      </MenuTrigger>
      <MenuPopup align="end">
        {creatableProjects.map((project) => (
          <MenuItem
            key={project.key}
            onClick={() => onCreate(project.environmentId, project.projectId)}
          >
            <FolderIcon />
            <span className="min-w-0 flex-1 truncate">{project.title}</span>
            {showEnvironment && (
              <span className="shrink-0 text-xs text-muted-foreground">
                {project.environmentLabel}
              </span>
            )}
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}

export function CanvasesHubPage() {
  const gt = useGT();
  const projects = useProjects();
  const { environments } = useEnvironments();
  const connectedEnvironmentIds = useConnectedEnvironmentIds();
  const serverConfigs = useAtomValue(environmentServerConfigsAtom);
  const canvasCreationEnvironments = useCanvasCreationEnvironments();
  const { createCanvas, creating } = useCreateCanvas();

  const { entries: rawBoards, loading } = useAtomValue(
    canvasBoardsStateByEnvironment(JSON.stringify(connectedEnvironmentIds)),
  );

  const [selectedProjectKey, setSelectedProjectKey] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<CanvasHubSort>(readStoredSort);
  const [viewMode, setViewMode] = useState<CanvasHubViewMode>(readStoredViewMode);

  const environmentLabelById = new Map(
    environments.map((env) => [env.environmentId, env.label] as const),
  );
  const showEnvironment = environments.length > 1;
  const projectByKey = new Map(
    projects.map((project) => [
      scopedProjectKey(scopeProjectRef(project.environmentId, project.id)),
      project,
    ]),
  );

  const entries: CanvasHubEntry[] = rawBoards.map(({ environmentId, board }) => {
    const projectKey = scopedProjectKey(scopeProjectRef(environmentId, board.projectId));
    const project = projectByKey.get(projectKey);
    return {
      key: `${environmentId}:${board.id}`,
      environmentId,
      environmentLabel: environmentLabelById.get(environmentId) ?? "",
      board,
      projectKey,
      projectTitle: project?.title ?? gt`Unknown project`,
    };
  });

  const nonArchivedProjects = projects
    .filter(
      (project) =>
        project.archivedAt == null &&
        !isScratchProject(project, serverConfigs.get(project.environmentId)?.scratchWorkspaceRoot),
    )
    .map((project) => ({
      key: scopedProjectKey(scopeProjectRef(project.environmentId, project.id)),
      environmentId: project.environmentId,
      projectId: project.id,
      title: project.title,
      environmentLabel: environmentLabelById.get(project.environmentId) ?? "",
      canCreate: canvasCreationEnvironments.includes(project.environmentId),
    }));

  const seenBoards = useUiStateStore((state) => state.canvasBoardSeenAtByKey);
  const byProject = groupBy(entries, (entry) => entry.projectKey);
  const projectOptions = buildCanvasHubProjectOptions(nonArchivedProjects, entries).map(
    (project) => ({
      ...project,
      tone: summarizeCanvasActivity(byProject[project.key] ?? [], seenBoards).tone,
    }),
  );
  const activeProject =
    selectedProjectKey !== null
      ? (projectOptions.find((option) => option.key === selectedProjectKey) ?? null)
      : null;
  const effectiveProjectKey = activeProject?.key ?? null;
  const creatableProjects = projectOptions.filter((option) => option.canCreate);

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

  const handleCreate = (environmentId: EnvironmentId, projectId: CanvasBoard["projectId"]) => {
    void createCanvas(scopeProjectRef(environmentId, projectId));
  };

  const sortLabel =
    sort === "title" ? gt`Alphabetical` : sort === "cards" ? gt`Most cards` : gt`Recently updated`;

  return (
    <SidebarInset className="flex h-dvh min-w-0 flex-row overflow-hidden">
      <aside
        aria-label={gt`Canvas hub navigation`}
        className="hidden w-60 shrink-0 flex-col border-r border-border bg-sidebar md:flex"
      >
        <div
          className={cn(
            "flex h-[var(--workspace-topbar-height)] shrink-0 items-center gap-2 border-b border-border px-3",
            isElectron && "drag-region",
          )}
        >
          <div
            className={cn(
              "flex min-w-0 items-center gap-2",
              isElectron && "ml-[var(--workspace-titlebar-content-left)]",
            )}
          >
            <LayoutGridIcon className="size-4 shrink-0 text-sidebar-foreground" aria-hidden />
            <span className="truncate text-sm font-semibold text-sidebar-foreground">
              <T>Canvases</T>
            </span>
          </div>
        </div>

        <nav
          className="min-h-0 flex-1 overflow-y-auto px-2 py-2.5"
          aria-label={gt`Filter by project`}
        >
          <button
            type="button"
            aria-current={effectiveProjectKey === null ? "page" : undefined}
            onClick={() => setSelectedProjectKey(null)}
            className={cn(
              "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
              effectiveProjectKey === null
                ? "bg-sidebar-row-active font-medium text-sidebar-foreground"
                : "text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
            )}
          >
            <LayoutGridIcon className="size-4 shrink-0" aria-hidden />
            <span className="min-w-0 flex-1 truncate">
              <T>All canvases</T>
            </span>
            <span className="shrink-0 text-xs text-sidebar-muted-foreground tabular-nums">
              {entries.length}
            </span>
          </button>

          {projectOptions.length > 0 && (
            <div className="mt-4">
              <div className="px-2.5 pb-1 text-2xs font-medium tracking-wide text-sidebar-muted-foreground uppercase">
                <T>Projects</T>
              </div>
              <ul className="space-y-0.5">
                {projectOptions.map((project) => {
                  const isActive = effectiveProjectKey === project.key;
                  return (
                    <li key={project.key}>
                      <button
                        type="button"
                        aria-current={isActive ? "page" : undefined}
                        onClick={() => setSelectedProjectKey(project.key)}
                        className={cn(
                          "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                          isActive
                            ? "bg-sidebar-row-active font-medium text-sidebar-foreground"
                            : "text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
                        )}
                      >
                        <FolderIcon className="size-4 shrink-0" aria-hidden />
                        <span className="min-w-0 flex-1 truncate">{project.title}</span>
                        <CanvasActivityDot tone={project.tone} />
                        <span className="shrink-0 text-xs text-sidebar-muted-foreground tabular-nums">
                          {project.boardCount}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </nav>

        <footer className="flex shrink-0 flex-col gap-0.5 border-t border-border p-2">
          <Link
            to="/"
            className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm text-sidebar-muted-foreground transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <MessageSquareIcon className="size-4 shrink-0" aria-hidden />
            <span>
              <T>Chats</T>
            </span>
          </Link>
          <Link
            to="/settings"
            className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm text-sidebar-muted-foreground transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <SettingsIcon className="size-4 shrink-0" aria-hidden />
            <span>
              <T>Settings</T>
            </span>
          </Link>
        </footer>
      </aside>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header
          className={cn(
            "flex h-[var(--workspace-topbar-height)] shrink-0 items-center gap-2 border-b border-border px-4 md:px-6",
            isElectron && "drag-region wco:pr-(--workspace-native-controls-inset)",
          )}
        >
          <div
            className={cn(
              "flex items-center gap-1 md:hidden [-webkit-app-region:no-drag]",
              isElectron && "ml-[var(--workspace-titlebar-content-left)]",
            )}
          >
            <SharedTooltipTrigger
              label={gt`Chats`}
              side="bottom"
              render={
                <Button
                  size="icon-sm"
                  variant="ghost-muted"
                  aria-label={gt`Chats`}
                  render={<Link to="/" />}
                />
              }
            >
              <MessageSquareIcon />
            </SharedTooltipTrigger>
          </div>

          <div className="min-w-0 flex-1 max-w-sm [-webkit-app-region:no-drag]">
            <InputGroup>
              <InputGroupAddon align="inline-start">
                <SearchIcon className="text-muted-foreground" aria-hidden />
              </InputGroupAddon>
              <InputGroupInput
                size="sm"
                type="search"
                aria-label={gt`Search canvases`}
                placeholder={gt`Search canvases…`}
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
              <MenuTrigger render={<Button size="sm" variant="outline" />}>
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

            <div className="flex items-center gap-0.5 rounded-lg border border-border bg-card p-0.5">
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

            <NewCanvasControl
              activeProject={activeProject}
              creatableProjects={creatableProjects}
              showEnvironment={showEnvironment}
              creating={creating}
              onCreate={handleCreate}
            />

            <div className="md:hidden">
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
            </div>
          </div>
        </header>

        {projectOptions.length > 0 && (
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
            {projectOptions.map((project) => {
              const isActive = effectiveProjectKey === project.key;
              return (
                <button
                  key={project.key}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => setSelectedProjectKey(project.key)}
                  className={cn(
                    "inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition-colors",
                    isActive
                      ? "bg-accent text-accent-foreground"
                      : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
                  )}
                >
                  <CanvasActivityDot tone={project.tone} />
                  {project.title}
                </button>
              );
            })}
          </div>
        )}

        <div className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto px-4 py-6 md:px-8">
          <div className="mx-auto max-w-6xl">
            <div className="mb-5 flex items-baseline justify-between gap-3">
              <div>
                <h1 className="text-lg font-semibold text-foreground">
                  {activeProject ? activeProject.title : <T>All canvases</T>}
                </h1>
                {!loading && (
                  <p className="text-xs text-muted-foreground tabular-nums">
                    {gt`${plural(
                      { count: visibleEntries.length },
                      {
                        one: part`${{ count: visibleEntries.length }} canvas`,
                        other: part`${{ count: visibleEntries.length }} canvases`,
                      },
                    )}`}
                  </p>
                )}
              </div>
            </div>

            {loading && entries.length === 0 ? (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {[0, 1, 2, 3].map((slot) => (
                  <div
                    key={slot}
                    className="overflow-hidden rounded-xl border border-border bg-card"
                  >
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
                      <T>No matching canvases</T>
                    ) : activeProject ? (
                      <T>No canvases in this project</T>
                    ) : (
                      <T>No canvases yet</T>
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
                      <T>Add a project in Chats before creating your first canvas.</T>
                    )}
                  </EmptyDescription>
                </EmptyHeader>
                <div className="flex items-center gap-2">
                  {query.trim() ? (
                    <Button size="sm" variant="outline" onClick={() => setQuery("")}>
                      <T>Clear search</T>
                    </Button>
                  ) : creatableProjects.length > 0 ? (
                    <NewCanvasControl
                      activeProject={activeProject}
                      creatableProjects={creatableProjects}
                      showEnvironment={showEnvironment}
                      creating={creating}
                      onCreate={handleCreate}
                    />
                  ) : (
                    <Button size="sm" variant="outline" render={<Link to="/" />}>
                      <MessageSquareIcon />
                      <T>Go to chats</T>
                    </Button>
                  )}
                </div>
              </Empty>
            ) : viewMode === "list" ? (
              <ul className="space-y-2" aria-label={gt`Canvases`}>
                {visibleEntries.map((entry) => (
                  <CanvasHubItem
                    key={entry.key}
                    entry={entry}
                    viewMode="list"
                    showEnvironment={showEnvironment}
                  />
                ))}
              </ul>
            ) : (
              <ul
                className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
                aria-label={gt`Canvases`}
              >
                {visibleEntries.map((entry) => (
                  <CanvasHubItem
                    key={entry.key}
                    entry={entry}
                    viewMode="grid"
                    showEnvironment={showEnvironment}
                  />
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </SidebarInset>
  );
}
