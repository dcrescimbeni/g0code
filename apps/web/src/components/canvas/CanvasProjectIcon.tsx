import { LayoutGridIcon, MessageSquareDashedIcon } from "lucide-react";

import { ProjectFavicon, type ProjectFaviconProject } from "~/components/ProjectFavicon";
import { cn } from "~/lib/utils";

const EMPTY_PROJECT_ICON_FALLBACKS: ReadonlyArray<ProjectFaviconProject> = [];

export function CanvasProjectIcon({
  project,
  fallbackProjects = EMPTY_PROJECT_ICON_FALLBACKS,
  isScratch = false,
  className = "size-4 shrink-0",
  fallbackClassName,
  defer,
}: {
  readonly project: ProjectFaviconProject | null;
  readonly fallbackProjects?: ReadonlyArray<ProjectFaviconProject> | undefined;
  readonly isScratch?: boolean | undefined;
  readonly className?: string | undefined;
  readonly fallbackClassName?: string | undefined;
  readonly defer?: boolean | undefined;
}) {
  if (project !== null) {
    return (
      <ProjectFavicon
        project={project}
        fallbackProjects={fallbackProjects}
        className={className}
        defer={defer}
      />
    );
  }
  if (isScratch) {
    return <MessageSquareDashedIcon className={cn(className, fallbackClassName)} aria-hidden />;
  }
  return <LayoutGridIcon className={cn(className, fallbackClassName)} aria-hidden />;
}
