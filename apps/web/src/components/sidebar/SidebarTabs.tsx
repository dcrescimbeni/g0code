import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  FolderIcon,
  LayoutGridIcon,
  MessageSquareIcon,
  SearchIcon,
  SquarePlusIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { openCommandPalette } from "~/commandPaletteBus";
import { cn } from "~/lib/utils";
import { CanvasActivityDot, useCanvasActivity } from "../canvas/CanvasActivity";
import { filterAndSortCanvasHubEntries } from "../canvas/canvasHub";
import { SidebarCanvasRow } from "../canvas/SidebarCanvasRow";
import { useCanvasHub } from "../canvas/useCanvasHub";
import { useCreateCanvas } from "../canvas/useCreateCanvas";
import { Button } from "../ui/button";
import { SidebarContent, SidebarGroup, SidebarInput, useSidebarMobile } from "../ui/sidebar";
import { useNavigateToThreads } from "./mainAppLocation";
import { SidebarHeaderIconButton } from "./SidebarThreadHeader";

export function SidebarTabs({ canvas }: { canvas: boolean }) {
  const gt = useGT();
  const navigate = useNavigate();
  const threads = useNavigateToThreads();
  const activity = useCanvasActivity(gt`Canvas`);
  return (
    <div
      role="tablist"
      aria-label={gt`Workspace`}
      className="mb-2 flex rounded-lg border border-sidebar-border bg-sidebar-control-surface p-0.5"
    >
      {([false, true] as const).map((isCanvas) => {
        const active = canvas === isCanvas;
        const Icon = isCanvas ? LayoutGridIcon : MessageSquareIcon;
        return (
          <button
            key={String(isCanvas)}
            type="button"
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            aria-description={isCanvas && activity.tone ? activity.tooltip : undefined}
            onClick={() =>
              isCanvas ? void navigate({ to: "/canvases", search: {} }) : void threads()
            }
            onKeyDown={(event) => {
              if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                event.preventDefault();
                const other = isCanvas
                  ? event.currentTarget.previousElementSibling
                  : event.currentTarget.nextElementSibling;
                if (other instanceof HTMLElement) other.focus();
              }
            }}
            className={cn(
              "flex h-7 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md text-sm focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
              active
                ? "bg-sidebar-row-active font-medium text-sidebar-foreground"
                : "text-sidebar-muted-foreground hover:text-sidebar-foreground",
            )}
          >
            <Icon className="size-4 shrink-0" aria-hidden />
            <span className="truncate">{isCanvas ? gt`Canvas` : gt`Threads`}</span>
            {isCanvas && !active && <CanvasActivityDot tone={activity.tone} />}
          </button>
        );
      })}
    </div>
  );
}

export function CanvasSidebarContent() {
  const gt = useGT();
  const {
    entries,
    projectOptions,
    activeProject,
    effectiveProjectKey,
    creatableProjects,
    loading,
  } = useCanvasHub();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const navigate = useNavigate();
  const { createCanvas, creating } = useCreateCanvas();
  const [query, setQuery] = useState("");
  const recent = filterAndSortCanvasHubEntries(entries, {
    projectKey: effectiveProjectKey,
    query,
    sort: "updated",
  });
  const close = () => {
    if (isMobile) setOpenMobile(false);
  };
  const setSelectedProjectKey = (project: string | null) => {
    close();
    void navigate({ to: "/canvases", search: project ? { project } : {} });
  };
  const create = () => {
    close();
    if (activeProject?.canCreate)
      void createCanvas(scopeProjectRef(activeProject.environmentId, activeProject.projectId));
    else openCommandPalette({ open: "new-canvas-in" });
  };
  return (
    <SidebarContent
      fixedHeader={
        <SidebarGroup>
          <SidebarTabs canvas />
          <div className="isolate flex items-center gap-1">
            <div className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-sm text-sidebar-muted-foreground hover:bg-sidebar-row-hover focus-within:ring-1 focus-within:ring-inset focus-within:ring-ring/70">
              <SearchIcon className="size-4 shrink-0" aria-hidden />
              <SidebarInput
                nativeInput
                type="search"
                placeholder={gt`Search canvas`}
                aria-label={gt`Search canvas`}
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
                <Button
                  size="icon-micro"
                  variant="ghost-muted"
                  aria-label={gt`Clear search`}
                  onClick={() => setQuery("")}
                >
                  <XIcon />
                </Button>
              )}
            </div>
            <SidebarHeaderIconButton
              label={gt`New canvas`}
              disabled={creating || !creatableProjects.length}
              onClick={create}
            >
              <SquarePlusIcon />
            </SidebarHeaderIconButton>
          </div>
        </SidebarGroup>
      }
    >
      <SidebarGroup>
        <nav className="space-y-0.5" aria-label={gt`Filter by project`}>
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
              <T>All canvas</T>
            </span>
            <span className="shrink-0 rounded-sm bg-sidebar-row-active px-1.5 text-xs text-sidebar-muted-foreground tabular-nums">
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
                        <span className="shrink-0 rounded-sm bg-sidebar-row-active px-1.5 text-xs text-sidebar-muted-foreground tabular-nums">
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
        <h3 className="mt-4 px-2.5 pb-1 text-2xs font-medium tracking-wide text-sidebar-muted-foreground uppercase">
          <T>Recent</T>
        </h3>
        {recent.length ? (
          <ul>
            {recent.map(({ key, environmentId, board }) => (
              <SidebarCanvasRow
                key={key}
                environmentId={environmentId}
                board={board}
                onOpen={close}
              />
            ))}
          </ul>
        ) : (
          !loading && (
            <p
              role="status"
              className="px-2 py-4 text-center text-xs text-sidebar-muted-foreground"
            >
              {query.trim()
                ? gt`No matching canvas`
                : activeProject
                  ? gt`No canvas in this project`
                  : gt`No canvas yet`}
            </p>
          )
        )}
      </SidebarGroup>
    </SidebarContent>
  );
}
