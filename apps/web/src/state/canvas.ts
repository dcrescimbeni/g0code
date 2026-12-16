import { AsyncResult, Atom } from "effect/reactivity";
import { createCanvasEnvironmentAtoms } from "@t3tools/client-runtime/state/canvas";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import { type CanvasBoard, EnvironmentId, WS_METHODS } from "@t3tools/contracts";

import { connectionAtomRuntime } from "../connection/runtime";

export const canvasEnvironment = createCanvasEnvironmentAtoms(connectionAtomRuntime);

export const persistCanvasAttachments = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:canvas:persist-attachments",
  tag: WS_METHODS.assetsPersistChatAttachments,
});

export const canvasBoardsStateByEnvironment = Atom.family((key: string) => {
  const environmentIds = (JSON.parse(key) as string[]).map((id) => EnvironmentId.make(id));
  return Atom.make((get) => {
    const entries: Array<{ environmentId: EnvironmentId; board: CanvasBoard }> = [];
    let loading = false;
    for (const environmentId of environmentIds) {
      const result = get(canvasEnvironment.list({ environmentId, input: {} }));
      if (AsyncResult.isInitial(result)) {
        loading = true;
      }
      const value = AsyncResult.getOrElse(result, () => null);
      if (value) {
        for (const board of value.boards) {
          entries.push({ environmentId, board });
        }
      }
    }
    return { entries, loading };
  }).pipe(Atom.withLabel("web-canvas-boards-state"));
});

export const canvasBoardsByEnvironment = Atom.family((key: string) => {
  const stateAtom = canvasBoardsStateByEnvironment(key);
  return Atom.make((get) => get(stateAtom).entries).pipe(Atom.withLabel("web-canvas-boards"));
});
