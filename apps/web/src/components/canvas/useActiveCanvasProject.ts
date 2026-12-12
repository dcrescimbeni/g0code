import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { CanvasId, EnvironmentId, type CanvasStreamEvent } from "@t3tools/contracts";
import { useMatch } from "@tanstack/react-router";
import { AsyncResult, Atom } from "effect/reactivity";

import { canvasEnvironment } from "~/state/canvas";

const EMPTY = Atom.make(AsyncResult.success(null));

export function useActiveCanvasProject() {
  const match = useMatch({ from: "/_chat/canvas/$environmentId/$canvasId", shouldThrow: false });
  const environmentId = match ? EnvironmentId.make(match.params.environmentId) : null;
  const board = useAtomValue<AsyncResult.AsyncResult<CanvasStreamEvent | null, unknown>>(
    match && environmentId
      ? canvasEnvironment.board({
          environmentId,
          input: { canvasId: CanvasId.make(match.params.canvasId) },
        })
      : EMPTY,
  );
  const event = AsyncResult.getOrElse(board, () => null);
  return environmentId && event?.type === "snapshot"
    ? scopeProjectRef(environmentId, event.snapshot.board.projectId)
    : null;
}
