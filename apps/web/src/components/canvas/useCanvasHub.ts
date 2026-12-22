import { useSearch } from "@tanstack/react-router";
import { useGT } from "gt-react";
import {
  buildCanvasHubProjectOptions,
  NO_PROJECT_CANVAS_KEY,
  type CanvasHubEntry,
  type CanvasHubProjectOption,
  type CanvasHubScratchProjectOption,
} from "./canvasHub";
import { summarizeCanvasActivity, type CanvasTone } from "./canvasUnread";
import { useCanvasCreationEnvironments, useScratchCanvasEnvironmentId } from "./useCreateCanvas";
import { groupBy } from "effect/Array";
import { useAtomValue } from "@effect/atom-react";
import { scopedProjectKey, scopeProjectRef } from "@t3tools/client-runtime/environment";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import { canvasBoardsStateByEnvironment } from "~/state/canvas";
import { useProjects } from "~/state/entities";
import { useConnectedEnvironmentIds, useEnvironments } from "~/state/environments";
import { environmentServerConfigsAtom } from "~/state/server";
import { useUiStateStore } from "~/uiStateStore";

export type CanvasHubProjectOptionWithTone = CanvasHubProjectOption & {
  readonly tone: CanvasTone;
};

export function useCanvasHub() {
  const gt = useGT();
  const projects = useProjects();
  const { environments } = useEnvironments();
  const connectedEnvironmentIds = useConnectedEnvironmentIds();
  const serverConfigs = useAtomValue(environmentServerConfigsAtom);
  const canvasCreationEnvironments = useCanvasCreationEnvironments();
  const scratchCanvasEnvironmentId = useScratchCanvasEnvironmentId();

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

  const entries: CanvasHubEntry[] = rawBoards.map(({ environmentId, board }) => {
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

  const noProjectBoards = byProject[NO_PROJECT_CANVAS_KEY] ?? [];
  const noProjectOption: (CanvasHubScratchProjectOption & { readonly tone: CanvasTone }) | null =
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
