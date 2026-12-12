import { useAtomValue } from "@effect/atom-react";
import type { CanvasBoard, EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";

import { toastManager } from "~/components/ui/toast";
import { requestConfirmDialog } from "~/confirmDialog";
import { canvasEnvironment } from "~/state/canvas";
import { useAtomCommand } from "~/state/use-atom-command";

export function useCanvasBoardActions(environmentId: EnvironmentId, board: CanvasBoard) {
  const gt = useGT();
  const canRename = useAtomValue(canvasEnvironment.rename.permissionAtom(environmentId));
  const canRemove = useAtomValue(canvasEnvironment.remove.permissionAtom(environmentId));
  const rename = useAtomCommand(canvasEnvironment.rename);
  const remove = useAtomCommand(canvasEnvironment.remove);

  return {
    canRename,
    canRemove,
    rename: async (title: string) => {
      if (!canRename || !title.trim()) return false;
      if (title.trim() === board.title) return true;
      const result = await rename({
        environmentId,
        input: { canvasId: board.id, title: title.trim() },
      });
      if (result._tag === "Failure") {
        toastManager.add({ type: "error", title: gt`Could not rename canvas` });
        return false;
      }
      return true;
    },
    remove: async () => {
      if (
        !canRemove ||
        !(await requestConfirmDialog(
          gt`Delete ${{ title: board.title }}? Its cards and wires will be removed.`,
          { variant: "destructive" },
        ))
      )
        return false;
      const result = await remove({ environmentId, input: { canvasId: board.id } });
      if (result._tag === "Failure") {
        toastManager.add({ type: "error", title: gt`Could not delete canvas` });
        return false;
      }
      return true;
    },
  };
}
