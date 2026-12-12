import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import type { ScopedProjectRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { canvasEnvironment } from "~/state/canvas";
import { environmentAtomList, environmentIdsKey } from "~/state/environmentAtomList";
import { useConnectedEnvironmentIds } from "~/state/environments";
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

export function useCreateCanvas() {
  const gt = useGT();
  const navigate = useNavigate();
  const create = useAtomCommand(canvasEnvironment.create);
  const save = useAtomCommand(canvasEnvironment.saveGraph);
  const [creating, setCreating] = useState(false);

  const createCanvas = useStableCallback(async ({ environmentId, projectId }: ScopedProjectRef) => {
    if (creating) return;
    setCreating(true);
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
  });

  return { createCanvas, creating };
}
