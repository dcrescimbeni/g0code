import { WS_METHODS, type EnvironmentId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { Atom, type AtomRegistry } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/** @public Canvas graph and turn RPCs for canvas clients. */
export function createCanvasEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const revision = Atom.family((_environmentId: EnvironmentId) => Atom.make(0));
  const refresh = (
    { environmentId }: { readonly environmentId: EnvironmentId },
    registry: AtomRegistry.AtomRegistry,
  ) => Effect.sync(() => registry.update(revision(environmentId), (value) => value + 1));

  const refreshTrigger = ({ environmentId }: { readonly environmentId: EnvironmentId }) =>
    revision(environmentId);

  return {
    list: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:canvas:list",
      tag: WS_METHODS.canvasList,
      refreshTrigger,
    }),
    board: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:canvas:board",
      tag: WS_METHODS.canvasSubscribe,
      completeWhen: (event) => event.type === "deleted",
    }),
    get: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:canvas:get",
      tag: WS_METHODS.canvasGet,
      refreshTrigger,
    }),
    create: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:canvas:create",
      tag: WS_METHODS.canvasCreate,
      onSuccess: refresh,
    }),
    rename: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:canvas:rename",
      tag: WS_METHODS.canvasRename,
      onSuccess: refresh,
    }),
    remove: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:canvas:remove",
      tag: WS_METHODS.canvasDelete,
      onSuccess: refresh,
    }),
    saveGraph: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:canvas:save-graph",
      tag: WS_METHODS.canvasSaveGraph,
      onSuccess: refresh,
    }),
    runPrompt: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:canvas:run-prompt",
      tag: WS_METHODS.canvasRunPrompt,
      onSuccess: refresh,
    }),
    rollbackDiff: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:canvas:rollback-diff",
      tag: WS_METHODS.canvasRollbackDiff,
      onSuccess: refresh,
    }),
    collapseToZettel: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:canvas:collapse-to-zettel",
      tag: WS_METHODS.canvasCollapseToZettel,
      onSuccess: refresh,
    }),
    expandZettel: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:canvas:expand-zettel",
      tag: WS_METHODS.canvasExpandZettel,
      onSuccess: refresh,
    }),
  };
}
