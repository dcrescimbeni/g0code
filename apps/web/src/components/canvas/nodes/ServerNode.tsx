import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthPreviewOperateScope,
  AuthTerminalOperateScope,
  type DiscoveredLocalServer,
} from "@t3tools/contracts";
import { isLoopbackHost } from "@t3tools/shared/preview";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { T, useGT, useMessages, Var } from "gt-react";
import { CableIcon, ExternalLinkIcon, GlobeIcon, SquareIcon } from "lucide-react";
import { memo, useState, type MouseEvent } from "react";

import {
  resolveExternalServerUrl,
  tunnelsEnvironmentLoopback,
} from "~/browser/browserTargetResolver";
import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Spinner } from "~/components/ui/spinner";
import { toastManager } from "~/components/ui/toast";
import { readLocalApi } from "~/localApi";
import { cn, isMacPlatform } from "~/lib/utils";
import { useEnvironment } from "~/state/environments";
import {
  canForwardPorts,
  findPortForward,
  forwardPort,
  forwardedUrl,
  stopPortForward,
  useForwardLocality,
  usePortForwards,
} from "~/state/portForwards";
import { previewEnvironment } from "~/state/preview";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";

import { useCanvas, type FlowCanvasServerNode } from "../canvasContext";

const TARGET_HANDLES = [
  { id: "top", position: Position.Top },
  { id: "right", position: Position.Right },
  { id: "bottom", position: Position.Bottom },
  { id: "left", position: Position.Left },
] as const;

function serverDisplayAddress(server: DiscoveredLocalServer): string {
  return isLoopbackHost(server.host) ? `localhost:${server.port}` : `${server.host}:${server.port}`;
}

export const ServerNode = memo(function ServerNode({
  data: {
    server: { server },
  },
  selected,
}: NodeProps<FlowCanvasServerNode>) {
  const gt = useGT();
  const m = useMessages();
  const canvas = useCanvas();
  const canOpen = useEnvironmentScope(canvas.environmentId, AuthPreviewOperateScope);
  const canStop = useAtomValue(
    previewEnvironment.stopLocalServer.permissionAtom(canvas.environmentId),
  );
  const environment = useEnvironment(canvas.environmentId);
  const supportsStop = environment?.serverConfig?.environment.capabilities.localServerStop === true;
  const forwards = usePortForwards();
  const forwardable =
    useEnvironmentScope(canvas.environmentId, AuthTerminalOperateScope) &&
    environment?.connection.phase === "connected" &&
    canForwardPorts(environment);
  const locality = useForwardLocality(forwardable ? canvas.environmentId : null);
  const canForward = locality === "remote";
  const stopServer = useAtomCommand(previewEnvironment.stopLocalServer, {
    label: "canvas server stop",
  });
  const [stopping, setStopping] = useState(false);
  const [forwarding, setForwarding] = useState(false);
  const [opening, setOpening] = useState(false);

  const address = serverDisplayAddress(server);
  const stoppable = canStop && supportsStop && server.pid !== null;
  const forward = findPortForward(forwards, canvas.environmentId, server.port);
  const externalClickLabel = isMacPlatform(navigator.platform) ? "⌘-click" : "Ctrl-click";

  const reportFailure = (title: string, error: unknown) => {
    toastManager.add({
      type: "error",
      title,
      description: thrownErrorMessage(error, m) ?? String(error),
    });
  };

  const openExternal = async () => {
    const useForward = forwardable && locality !== "local";
    const url = useForward
      ? await forwardPort(canvas.environmentId, server.port, m).then(
          (entry) => forwardedUrl(entry, server.url),
          (error: unknown) => {
            reportFailure(gt`Could not forward port ${{ port: server.port }}`, error);
            return null;
          },
        )
      : resolveExternalServerUrl(canvas.environmentId, server.url);
    if (url === null) return;
    if (
      !useForward &&
      locality !== "local" &&
      tunnelsEnvironmentLoopback(environment?.entry.target) &&
      isLoopbackHost(new URL(url).hostname)
    ) {
      reportFailure(
        gt`Unable to open in browser`,
        new Error(
          gt`localhost:${{ port: server.port }} runs on another machine, and port forwarding isn't available for it right now.`,
        ),
      );
      return;
    }
    const localApi = readLocalApi();
    if (localApi) {
      await localApi.shell
        .openExternal(url)
        .catch((error: unknown) => reportFailure(gt`Unable to open in browser`, error));
      return;
    }
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const handleOpenPreview = async (event: MouseEvent<HTMLElement>) => {
    if (event.button > 1) return;
    if (event.metaKey || event.ctrlKey || event.button === 1) {
      event.preventDefault();
      await openExternal();
      return;
    }
    if (opening) return;
    setOpening(true);
    await canvas.openServerPreview(server);
    setOpening(false);
  };

  const handleStop = async () => {
    if (server.pid === null || stopping) return;
    setStopping(true);
    const result = await stopServer({
      environmentId: canvas.environmentId,
      input: { pid: server.pid, port: server.port },
    });
    setStopping(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      reportFailure(gt`Could not stop server`, squashAtomCommandFailure(result));
    }
  };

  const handleToggleForward = async () => {
    if (forwarding) return;
    setForwarding(true);
    await (
      forward
        ? stopPortForward(canvas.environmentId, server.port)
        : forwardPort(canvas.environmentId, server.port, m)
    ).catch((error: unknown) =>
      reportFailure(gt`Could not forward port ${{ port: server.port }}`, error),
    );
    setForwarding(false);
  };

  const subtitle = [
    forward
      ? gt({
          context: "a remote dev server reachable on this machine's port",
        })`Forwarded to :${{ port: forward.localPort }}`
      : null,
    server.terminal === null
      ? gt({ context: "who started a dev server" })`Agent`
      : gt({ context: "who started a dev server" })`Terminal`,
    server.processName,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <article
      data-canvas-server-card
      data-selected={selected || undefined}
      className={cn(
        "rounded-xl border border-border bg-card text-card-foreground shadow-md data-selected:border-primary data-selected:ring-1 data-selected:ring-inset data-selected:ring-primary",
      )}
    >
      {TARGET_HANDLES.map(({ id, position }) => (
        <Handle
          key={`target-${id}`}
          id={id}
          type="target"
          position={position}
          isConnectable={false}
          data-canvas-handle-passive=""
        />
      ))}
      <header
        data-canvas-card-header
        className="flex min-h-10 items-center justify-between gap-2 rounded-t-xl border-b border-border bg-success/10 px-3 py-1"
      >
        <div className="flex min-w-0 flex-1 items-center gap-2 text-xs font-semibold">
          <span aria-hidden className="size-2 shrink-0 rounded-full bg-success" />
          <span className="truncate">
            <T>Running server</T>
          </span>
        </div>
        <div
          // oxlint-disable-next-line shadcn/no-unknown-classes -- React Flow must ignore pointer gestures on header actions.
          className="nodrag flex shrink-0 items-center gap-1"
        >
          {canForward ? (
            <SharedTooltipTrigger
              label={
                forward ? (
                  <T>
                    Forwarded to localhost:<Var>{forward.localPort}</Var> on this machine. Click to
                    stop.
                  </T>
                ) : (
                  <T>Forward to this machine, for any app here</T>
                )
              }
              render={
                <Button
                  size="icon-xs"
                  variant={forward ? "secondary" : "ghost-muted"}
                  aria-pressed={forward !== undefined}
                  aria-label={
                    forward
                      ? gt`Stop forwarding localhost:${{ port: server.port }}`
                      : gt`Forward localhost:${{ port: server.port }} to this machine`
                  }
                  disabled={forwarding}
                  onClick={() => void handleToggleForward()}
                />
              }
            >
              {forwarding ? <Spinner aria-hidden size="xs" /> : <CableIcon aria-hidden />}
            </SharedTooltipTrigger>
          ) : null}
          <SharedTooltipTrigger
            label={<T>Open in system browser</T>}
            render={
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`Open ${{ address }} in system browser`}
                onClick={() => void openExternal()}
              />
            }
          >
            <ExternalLinkIcon aria-hidden />
          </SharedTooltipTrigger>
          {stoppable ? (
            <SharedTooltipTrigger
              label={<T>Stop server</T>}
              render={
                <Button
                  size="icon-xs"
                  variant="ghost-destructive"
                  aria-label={gt`Stop ${{ address }}`}
                  disabled={stopping}
                  onClick={() => void handleStop()}
                />
              }
            >
              {stopping ? (
                <Spinner aria-hidden size="xs" />
              ) : (
                <SquareIcon aria-hidden className="size-3 fill-current" />
              )}
            </SharedTooltipTrigger>
          ) : null}
        </div>
      </header>
      <div
        // oxlint-disable-next-line shadcn/no-unknown-classes -- React Flow must ignore pointer gestures on interactive card body controls.
        className="nodrag flex flex-col gap-2.5 p-3"
      >
        <div className="min-w-0">
          <div className="truncate font-mono text-sm font-medium text-foreground">{address}</div>
          {subtitle ? (
            <div className="truncate text-xs text-muted-foreground">{subtitle}</div>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          <SharedTooltipTrigger
            label={
              <T>
                Open in the browser panel. <Var>{externalClickLabel}</Var> for your browser.
              </T>
            }
            render={
              <Button
                size="sm"
                variant="outline"
                disabled={!canOpen || opening}
                onClick={(event) => void handleOpenPreview(event)}
                onAuxClick={(event) => void handleOpenPreview(event)}
              />
            }
          >
            {opening ? <Spinner aria-hidden size="xs" /> : <GlobeIcon aria-hidden />}
            <T>Open preview</T>
          </SharedTooltipTrigger>
        </div>
      </div>
    </article>
  );
});
