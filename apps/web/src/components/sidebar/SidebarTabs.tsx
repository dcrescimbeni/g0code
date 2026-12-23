import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { LayoutGridIcon, MessageSquareDashedIcon, PlusIcon } from "lucide-react";
import { openCommandPalette } from "~/commandPaletteBus";
import { cn } from "~/lib/utils";
import { ProjectFavicon } from "../ProjectFavicon";
import { CanvasActivityDot } from "../canvas/CanvasActivity";
import { filterAndSortCanvasHubEntries } from "../canvas/canvasHub";
import { SidebarCanvasRow } from "../canvas/SidebarCanvasRow";
import { useCanvasHub } from "../canvas/useCanvasHub";
import { SidebarContent, SidebarGroup, useSidebarMobile } from "../ui/sidebar";
import { SidebarHeaderIconButton } from "./SidebarThreadHeader";

export function CanvasSidebarContent() {
  const gt = useGT();
  const { entries, noProjectOption, projectOptions, activeProject, effectiveProjectKey, loading } =
    useCanvasHub();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const navigate = useNavigate();
  const recent = filterAndSortCanvasHubEntries(entries, {
    projectKey: effectiveProjectKey,
    query: "",
    sort: "updated",
  });
  const close = () => {
    if (isMobile) setOpenMobile(false);
  };
  const setSelectedProjectKey = (project: string | null) => {
    close();
    void navigate({ to: "/canvases", search: project ? { project } : {} });
  };
  return (
    <SidebarContent>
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
              <T>All canvases</T>
            </span>
            <span className="shrink-0 rounded-sm bg-sidebar-row-active px-1.5 text-xs text-sidebar-muted-foreground tabular-nums">
              {entries.length}
            </span>
          </button>

          {noProjectOption && (
            <button
              type="button"
              aria-current={effectiveProjectKey === noProjectOption.key ? "page" : undefined}
              onClick={() => setSelectedProjectKey(noProjectOption.key)}
              className={cn(
                "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                effectiveProjectKey === noProjectOption.key
                  ? "bg-sidebar-row-active font-medium text-sidebar-foreground"
                  : "text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
              )}
            >
              <MessageSquareDashedIcon className="size-4 shrink-0" aria-hidden />
              <span className="min-w-0 flex-1 truncate">{noProjectOption.title}</span>
              <CanvasActivityDot tone={noProjectOption.tone} />
              <span className="shrink-0 rounded-sm bg-sidebar-row-active px-1.5 text-xs text-sidebar-muted-foreground tabular-nums">
                {noProjectOption.boardCount}
              </span>
            </button>
          )}

          <div className="mt-4">
            <div className="flex items-center justify-between pl-2.5 pb-1 text-2xs font-medium tracking-wide text-sidebar-muted-foreground uppercase">
              <T>Projects</T>
              <SidebarHeaderIconButton
                label={gt`Add project`}
                onClick={() => {
                  close();
                  openCommandPalette({ open: "add-project" });
                }}
              >
                <PlusIcon />
              </SidebarHeaderIconButton>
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
                      <ProjectFavicon
                        project={project.project}
                        fallbackProjects={project.projectIconFallbacks}
                        className="size-4 shrink-0"
                        defer={projectOptions.length > 6}
                      />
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
        </nav>
        <h3 className="mt-4 px-2.5 pb-1 text-2xs font-medium tracking-wide text-sidebar-muted-foreground uppercase">
          <T>Recent</T>
        </h3>
        {recent.length ? (
          <ul>
            {recent.map((entry) => (
              <SidebarCanvasRow
                key={entry.key}
                environmentId={entry.environmentId}
                board={entry.board}
                project={entry.project}
                projectIconFallbacks={entry.projectIconFallbacks}
                isScratch={entry.isScratch}
                deferIcon={recent.length > 6}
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
              {activeProject?.isScratch
                ? gt`No canvas without a project`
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
