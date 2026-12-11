import { AsyncResult, Atom } from "effect/reactivity";
import { createCanvasEnvironmentAtoms } from "@t3tools/client-runtime/state/canvas";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import { EnvironmentId, WS_METHODS } from "@t3tools/contracts";

import { connectionAtomRuntime } from "../connection/runtime";

export const canvasEnvironment = createCanvasEnvironmentAtoms(connectionAtomRuntime);

export const persistCanvasAttachments = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:canvas:persist-attachments",
  tag: WS_METHODS.assetsPersistChatAttachments,
});

export const canvasBoardsByEnvironment = Atom.family((key: string) => {
  const environmentIds = (JSON.parse(key) as string[]).map((id) => EnvironmentId.make(id));
  return Atom.make((get) =>
    environmentIds.flatMap(
      (environmentId) =>
        AsyncResult.getOrElse(
          get(canvasEnvironment.list({ environmentId, input: {} })),
          () => null,
        )?.boards.map((board) => ({ environmentId, board })) ?? [],
    ),
  ).pipe(Atom.withLabel("web-canvas-boards"));
});
