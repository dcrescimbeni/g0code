import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { availableScratchWorkspaceRoot } from "@t3tools/client-runtime/operations/projects";
import type { EnvironmentId, ScopedProjectRef } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useState } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { canvasEnvironment } from "~/state/canvas";
import { environmentAtomList, environmentIdsKey } from "~/state/environmentAtomList";
import {
  useConnectedEnvironmentIds,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "~/state/environments";
import { projectEnvironment } from "~/state/projects";
import { useAtomCommand } from "~/state/use-atom-command";
import { toastManager } from "~/components/ui/toast";

import { makeCanvasNode } from "./canvasGraph";

const canvasPermissions = environmentAtomList(
  "canvas-create-permissions",
  canvasEnvironment.create.permissionAtom,
);

export function useCanvasCreationEnvironments() {
  const ids = useConnectedEnvironmentIds();
  const allowed = useAtomValue(canvasPermissions(environmentIdsKey(ids)));
  return ids.filter((_, index) => allowed[index]);
}

export function useScratchCanvasEnvironmentId(
  fallback: EnvironmentId | null = null,
): EnvironmentId | null {
  const canvasEnvironmentIds = useCanvasCreationEnvironments();
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const isEligible = (environmentId: EnvironmentId | null): environmentId is EnvironmentId => {
    if (environmentId === null || !canvasEnvironmentIds.includes(environmentId)) return false;
    const environment = environments.find((entry) => entry.environmentId === environmentId);
    return (
      availableScratchWorkspaceRoot(environment?.connection.phase, environment?.serverConfig) !==
      null
    );
  };

  if (isEligible(primaryEnvironmentId)) return primaryEnvironmentId;
  if (isEligible(fallback)) return fallback;
  const offering = environments.filter((entry) => isEligible(entry.environmentId));
  return offering.length === 1 ? (offering[0]?.environmentId ?? null) : null;
}

export function useCreateCanvas() {
  const gt = useGT();
  const navigate = useNavigate();
  const create = useAtomCommand(canvasEnvironment.create);
  const save = useAtomCommand(canvasEnvironment.saveGraph);
  const openScratch = useAtomCommand(projectEnvironment.openScratch, { reportFailure: false });
  const [creating, setCreating] = useState(false);

  const createInProject = async ({ environmentId, projectId }: ScopedProjectRef) => {
    const result = await create({
      environmentId,
      input: { projectId, title: gt`Untitled canvas` },
    });
    if (result._tag === "Failure") {
      toastManager.add({ type: "error", title: gt`Could not create canvas` });
      setCreating(false);
      return;
    }
    const canvasId = result.value.board.id;
    const seeded = await save({
      environmentId,
      input: { canvasId, createNodes: [makeCanvasNode(canvasId, "prompt", { x: 120, y: 180 })] },
    });
    if (seeded._tag === "Failure") {
      toastManager.add({ type: "error", title: gt`Could not add the first prompt` });
    }
    setCreating(false);
    await navigate({ to: "/canvas/$environmentId/$canvasId", params: { environmentId, canvasId } });
  };

  const createCanvas = useStableCallback(async (projectRef: ScopedProjectRef) => {
    if (creating) return;
    setCreating(true);
    await createInProject(projectRef);
  });

  const createScratchCanvas = useStableCallback(async (environmentId: EnvironmentId) => {
    if (creating) return;
    setCreating(true);
    const opened = await openScratch({ environmentId, input: {} });
    if (opened._tag === "Failure") {
      toastManager.add({ type: "error", title: gt`Could not create canvas` });
      setCreating(false);
      return;
    }
    await createInProject(scopeProjectRef(opened.value.environmentId, opened.value.id));
  });

  return { createCanvas, createScratchCanvas, creating };
}
