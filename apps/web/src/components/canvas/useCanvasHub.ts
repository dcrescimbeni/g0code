import { useSearch } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { buildCanvasHubProjectOptions, type CanvasHubEntry } from "./canvasHub";
import { summarizeCanvasActivity } from "./canvasUnread";
import { useCanvasCreationEnvironments } from "./useCreateCanvas";
import { groupBy } from "effect/Array";
import { useAtomValue } from "@effect/atom-react";
import { scopedProjectKey, scopeProjectRef } from "@t3tools/client-runtime/environment";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import { canvasBoardsStateByEnvironment } from "~/state/canvas";
import { useProjects } from "~/state/entities";
import { useConnectedEnvironmentIds, useEnvironments } from "~/state/environments";
import { environmentServerConfigsAtom } from "~/state/server";
import { useUiStateStore } from "~/uiStateStore";

export function useCanvasHub() {
  const gt = useGT();
  const projects = useProjects();
  const { environments } = useEnvironments();
  const connectedEnvironmentIds = useConnectedEnvironmentIds();
  const serverConfigs = useAtomValue(environmentServerConfigsAtom);
  const canvasCreationEnvironments = useCanvasCreationEnvironments();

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
  const activeProject = projectOptions.find((option) => option.key === selectedProjectKey) ?? null;
  const effectiveProjectKey = activeProject?.key ?? null;
  const creatableProjects = projectOptions.filter((option) => option.canCreate);

  return {
    entries,
    loading,
    activeProject,
    effectiveProjectKey,
    projectOptions,
    creatableProjects,
    showEnvironment,
  };
}
