import { useSearch } from "@tanstack/react-router";
import { useGT } from "gt-react";
import {
  buildCanvasHubProjectOptions,
  NO_PROJECT_CANVAS_KEY,
  type CanvasHubEntry,
  type CanvasHubRealProjectOption,
  type CanvasHubScratchProjectOption,
} from "./canvasHub";
import { summarizeCanvasActivity, type CanvasTone } from "./canvasUnread";
import { useCanvasCreationEnvironments, useScratchCanvasEnvironmentId } from "./useCreateCanvas";
import { groupBy } from "effect/Array";
import { useAtomValue } from "@effect/atom-react";
import { scopedProjectKey, scopeProjectRef } from "@t3tools/client-runtime/environment";
import { selectProjectGroupingSettings } from "@t3tools/client-runtime/state/project-grouping";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import type { ProjectFaviconProject } from "~/components/ProjectFavicon";
import { useClientSettings } from "~/hooks/useSettings";
import { canvasBoardsStateByEnvironment } from "~/state/canvas";
import { useProjects } from "~/state/entities";
import { useConnectedEnvironmentIds, useEnvironments } from "~/state/environments";
import { projectIconFallbacksByKeyAtom } from "~/state/projects";
import { environmentServerConfigsAtom } from "~/state/server";
import { useUiStateStore } from "~/uiStateStore";

const EMPTY_PROJECT_ICON_FALLBACKS: ReadonlyArray<ProjectFaviconProject> = [];

export type CanvasHubEntryWithProject = CanvasHubEntry & {
  readonly isScratch: boolean;
  readonly project: ProjectFaviconProject | null;
  readonly projectIconFallbacks: ReadonlyArray<ProjectFaviconProject>;
};

export type CanvasHubRealProjectOptionWithTone = CanvasHubRealProjectOption & {
  readonly project: ProjectFaviconProject;
  readonly projectIconFallbacks: ReadonlyArray<ProjectFaviconProject>;
  readonly tone: CanvasTone;
};

export type CanvasHubScratchProjectOptionWithTone = CanvasHubScratchProjectOption & {
  readonly tone: CanvasTone;
};

export type CanvasHubProjectOptionWithTone =
  | CanvasHubRealProjectOptionWithTone
  | CanvasHubScratchProjectOptionWithTone;

export function useCanvasHub() {
  const gt = useGT();
  const projects = useProjects();
  const { environments } = useEnvironments();
  const connectedEnvironmentIds = useConnectedEnvironmentIds();
  const serverConfigs = useAtomValue(environmentServerConfigsAtom);
  const canvasCreationEnvironments = useCanvasCreationEnvironments();
  const scratchCanvasEnvironmentId = useScratchCanvasEnvironmentId();
  const groupingSettings = useClientSettings(selectProjectGroupingSettings);
  const projectIconFallbacksByKey = useAtomValue(projectIconFallbacksByKeyAtom(groupingSettings));
  const seenBoards = useUiStateStore((state) => state.canvasBoardSeenAtByKey);

  const { entries: rawBoards, loading } = useAtomValue(
    canvasBoardsStateByEnvironment(JSON.stringify(connectedEnvironmentIds)),
  );

  const selectedProjectKey = useSearch({ strict: false, select: (search) => search.project });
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
  const isScratchKey = (projectKey: string): boolean => {
    const project = projectByKey.get(projectKey);
    return (
      project !== undefined &&
      isScratchProject(project, serverConfigs.get(project.environmentId)?.scratchWorkspaceRoot)
    );
  };

  const entries: CanvasHubEntryWithProject[] = rawBoards.map(({ environmentId, board }) => {
    const physicalKey = scopedProjectKey(scopeProjectRef(environmentId, board.projectId));
    const project = projectByKey.get(physicalKey);
    const scratch = isScratchKey(physicalKey);
    return {
      key: `${environmentId}:${board.id}`,
      environmentId,
      environmentLabel: environmentLabelById.get(environmentId) ?? "",
      board,
      projectKey: scratch ? NO_PROJECT_CANVAS_KEY : physicalKey,
      projectTitle: scratch ? gt`No project` : (project?.title ?? gt`Unknown project`),
      isScratch: scratch,
      project: !scratch && project ? project : null,
      projectIconFallbacks:
        !scratch && project
          ? (projectIconFallbacksByKey.get(`${environmentId}:${board.projectId}`) ??
            EMPTY_PROJECT_ICON_FALLBACKS)
          : EMPTY_PROJECT_ICON_FALLBACKS,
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

  const byProject = groupBy(entries, (entry) => entry.projectKey);
  const projectOptions: CanvasHubRealProjectOptionWithTone[] = buildCanvasHubProjectOptions(
    nonArchivedProjects,
    entries,
  ).map((option) => ({
    ...option,
    project: projectByKey.get(option.key)!,
    projectIconFallbacks:
      projectIconFallbacksByKey.get(`${option.environmentId}:${option.projectId}`) ??
      EMPTY_PROJECT_ICON_FALLBACKS,
    tone: summarizeCanvasActivity(byProject[option.key] ?? [], seenBoards).tone,
  }));

  const noProjectBoards = byProject[NO_PROJECT_CANVAS_KEY] ?? [];
  const noProjectOption: CanvasHubScratchProjectOptionWithTone | null =
    noProjectBoards.length > 0 || scratchCanvasEnvironmentId !== null
      ? {
          key: NO_PROJECT_CANVAS_KEY,
          isScratch: true,
          environmentId: scratchCanvasEnvironmentId,
          projectId: null,
          title: gt`No project`,
          environmentLabel:
            scratchCanvasEnvironmentId !== null
              ? (environmentLabelById.get(scratchCanvasEnvironmentId) ?? "")
              : "",
          canCreate: scratchCanvasEnvironmentId !== null,
          boardCount: noProjectBoards.length,
          tone: summarizeCanvasActivity(noProjectBoards, seenBoards).tone,
        }
      : null;

  const normalizedSelectedKey =
    selectedProjectKey !== undefined &&
    (selectedProjectKey === NO_PROJECT_CANVAS_KEY || isScratchKey(selectedProjectKey))
      ? NO_PROJECT_CANVAS_KEY
      : selectedProjectKey;
  const activeProject: CanvasHubProjectOptionWithTone | null =
    normalizedSelectedKey === NO_PROJECT_CANVAS_KEY
      ? noProjectOption
      : (projectOptions.find((option) => option.key === normalizedSelectedKey) ?? null);
  const effectiveProjectKey = activeProject?.key ?? null;
  const creatableProjects: readonly CanvasHubProjectOptionWithTone[] = [
    ...(noProjectOption?.canCreate ? [noProjectOption] : []),
    ...projectOptions.filter((option) => option.canCreate),
  ];

  return {
    entries,
    loading,
    noProjectOption,
    activeProject,
    effectiveProjectKey,
    projectOptions,
    creatableProjects,
    showEnvironment,
  };
}
