import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import type { FilePathPosition } from "@t3tools/shared/fileLinks";
import { useSyncExternalStore } from "react";

import { useProjects } from "~/state/entities";

import { useHandleNewThread } from "./useHandleNewThread";

export interface ActiveProjectTarget {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly projectName: string;
  readonly threadRef: ScopedThreadRef;
  readonly openFile?:
    | ((target: FilePathPosition, options?: { readonly dock?: boolean }) => void)
    | undefined;
  readonly referencedPaths?: ReadonlySet<string> | undefined;
}

let activeProjectTargetOverride: ActiveProjectTarget | null = null;
const overrideListeners = new Set<() => void>();

function subscribeActiveProjectTargetOverride(listener: () => void) {
  overrideListeners.add(listener);
  return () => {
    overrideListeners.delete(listener);
  };
}

function getActiveProjectTargetOverride(): ActiveProjectTarget | null {
  return activeProjectTargetOverride;
}

export function setActiveProjectTargetOverride(target: ActiveProjectTarget | null): void {
  if (activeProjectTargetOverride === target) return;
  activeProjectTargetOverride = target;
  for (const listener of overrideListeners) listener();
}

export function clearActiveProjectTargetOverride(expected: ActiveProjectTarget): void {
  if (activeProjectTargetOverride !== expected) return;
  setActiveProjectTargetOverride(null);
}

export function useActiveProjectTarget(): ActiveProjectTarget | null {
  const override = useSyncExternalStore(
    subscribeActiveProjectTargetOverride,
    getActiveProjectTargetOverride,
    () => null,
  );
  const { activeDraftThread, activeThread } = useHandleNewThread();
  const projects = useProjects();
  if (override) return override;
  const thread = activeThread ?? activeDraftThread;
  const threadId = activeThread?.id ?? activeDraftThread?.threadId;
  const project = thread
    ? projects.find(
        (candidate) =>
          candidate.environmentId === thread.environmentId && candidate.id === thread.projectId,
      )
    : null;
  const cwd = thread?.worktreePath ?? project?.workspaceRoot;

  if (!thread || !threadId || !project || !cwd) return null;

  return {
    environmentId: project.environmentId,
    cwd,
    projectName: project.title,
    threadRef: scopeThreadRef(thread.environmentId, threadId),
  };
}
