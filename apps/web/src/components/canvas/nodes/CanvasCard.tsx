import type { CanvasNode, CanvasNodeId } from "@t3tools/contracts";
import {
  Handle,
  NodeResizeControl,
  Position,
  ResizeControlVariant,
  useUpdateNodeInternals,
} from "@xyflow/react";
import { useGT } from "gt-react";
import { ArrowRightToLineIcon, XIcon } from "lucide-react";
import { useEffect, type MouseEvent, type ReactNode } from "react";

import { MessageCopyButton } from "~/components/chat/MessageCopyButton";
import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { cn } from "~/lib/utils";

import { useCanvas, type CanvasResizeDirection } from "../canvasContext";
import { CanvasPinButton } from "../CanvasPinButton";
import { CARD_SIZE_LIMITS } from "../canvasGraph";

const EDGE_CONTROLS = [
  { position: "left", direction: "horizontal" },
  { position: "right", direction: "horizontal" },
  { position: "top", direction: "vertical" },
  { position: "bottom", direction: "vertical" },
] as const;

const CORNER_CONTROLS = ["top-left", "top-right", "bottom-left", "bottom-right"] as const;

const SIDE_HANDLES = [
  { id: "top", position: Position.Top },
  { id: "right", position: Position.Right },
  { id: "bottom", position: Position.Bottom },
  { id: "left", position: Position.Left },
] as const;

export function CanvasCard({
  children,
  label,
  actions,
  onPull,
  pullDisabled = false,
  copyText,
  nodeId,
  kind,
  selected,
  running = false,
  explicitHeight = false,
  input = false,
  contextSource = false,
  output = true,
  changesInput = false,
  changesOutput = false,
}: {
  children: ReactNode;
  label: ReactNode;
  actions?: ReactNode;
  onPull?: (() => void) | undefined;
  pullDisabled?: boolean;
  copyText?: string | (() => Promise<string>) | undefined;
  nodeId: CanvasNodeId;
  kind: CanvasNode["kind"];
  selected: boolean;
  running?: boolean;
  explicitHeight?: boolean;
  input?: boolean;
  contextSource?: boolean;
  output?: boolean;
  changesInput?: boolean;
  changesOutput?: boolean;
}) {
  const gt = useGT();
  const updateNodeInternals = useUpdateNodeInternals();
  const {
    activateCard,
    canEdit,
    deleteNode,
    togglePin,
    nodesById,
    runningNodes,
    tuckedPromptsById,
    onNodeResizeStart,
    onNodeResize,
    onNodeResizeEnd,
    resetNodeHeight,
  } = useCanvas();
  const hasHiddenCards =
    nodesById.get(nodeId)?.zettelChildNodeIds?.length || tuckedPromptsById.has(nodeId);
  const limits = CARD_SIZE_LIMITS[kind];
  const targetInteractive = kind === "prompt";
  const sourceConnectable = canEdit && (contextSource || kind === "prompt");
  const handleSignature = `${Number(Boolean(input))}:${Number(Boolean(output))}`;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- React Flow caches handle bounds until notified of handle changes.
  useEffect(() => {
    if (handleSignature) updateNodeInternals(nodeId);
  }, [updateNodeInternals, nodeId, handleSignature]);

  const handleDoubleClick = (event: MouseEvent) => {
    if (!canEdit || !explicitHeight) return;
    if (
      event.target instanceof Element &&
      event.target.closest(".react-flow__resize-control.top, .react-flow__resize-control.bottom")
    ) {
      event.stopPropagation();
      void resetNodeHeight(nodeId);
    }
  };

  return (
    <article
      onPointerDownCapture={() => activateCard(nodeId)}
      onFocusCapture={() => activateCard(nodeId)}
      data-selected={selected || undefined}
      data-running={running || undefined}
      onDoubleClick={handleDoubleClick}
      className={cn(
        "group/canvas-card rounded-xl border border-border bg-card text-card-foreground shadow-md data-selected:border-primary",
        !running && "data-selected:ring-1 data-selected:ring-inset data-selected:ring-primary",
        running && "border-2 border-dashed",
        running && !selected && "border-info/50 dark:border-info-foreground/45",
        explicitHeight && "flex h-full flex-col",
      )}
    >
      {canEdit && (
        <>
          {EDGE_CONTROLS.map(({ position, direction }) => (
            <NodeResizeControl
              key={position}
              nodeId={nodeId}
              position={position}
              variant={ResizeControlVariant.Line}
              resizeDirection={direction}
              minWidth={limits.minWidth}
              minHeight={limits.minHeight}
              onResizeStart={() => onNodeResizeStart(nodeId)}
              onResize={() => onNodeResize(nodeId)}
              onResizeEnd={(_event, params) =>
                onNodeResizeEnd(
                  nodeId,
                  direction,
                  params,
                  position === "left" || position === "top",
                )
              }
            />
          ))}
          {CORNER_CONTROLS.map((position) => (
            <NodeResizeControl
              key={position}
              nodeId={nodeId}
              position={position}
              variant={ResizeControlVariant.Handle}
              minWidth={limits.minWidth}
              minHeight={limits.minHeight}
              onResizeStart={() => onNodeResizeStart(nodeId)}
              onResize={() => onNodeResize(nodeId)}
              onResizeEnd={(_event, params) =>
                onNodeResizeEnd(
                  nodeId,
                  "both" satisfies CanvasResizeDirection,
                  params,
                  position !== "bottom-right",
                )
              }
            />
          ))}
        </>
      )}
      {input &&
        SIDE_HANDLES.map(({ id, position }) => (
          <Handle
            key={`target-${id}`}
            id={id}
            type="target"
            position={position}
            isConnectable={canEdit}
            isConnectableStart={targetInteractive}
            isConnectableEnd={canEdit}
            {...(!targetInteractive && { "data-canvas-handle-passive": "" })}
          />
        ))}
      {output &&
        SIDE_HANDLES.map(({ id, position }) => (
          <Handle
            key={`source-${id}`}
            id={id}
            type="source"
            position={position}
            isConnectable={sourceConnectable}
            isConnectableStart={contextSource}
            isConnectableEnd={sourceConnectable}
            {...(!contextSource && { "data-canvas-handle-passive": "" })}
          />
        ))}
      {changesInput && (
        <Handle id="changes-in" type="target" position={Position.Bottom} isConnectable={false} />
      )}
      {changesOutput && (
        <Handle id="changes-out" type="source" position={Position.Bottom} isConnectable={false} />
      )}
      <header
        data-canvas-card-header
        className={cn(
          "flex min-h-10 shrink-0 items-center justify-between gap-2 rounded-t-xl border-b border-border px-3 py-1",
          running ? "bg-info/10 dark:bg-info/12" : "bg-muted/35",
        )}
      >
        <div className="min-w-0 flex-1 truncate text-xs font-semibold">{label}</div>
        <div
          // oxlint-disable-next-line shadcn/no-unknown-classes -- React Flow must ignore pointer gestures on header actions.
          className="nodrag flex shrink-0 items-center gap-1"
        >
          {actions}
          {canEdit && (
            <CanvasPinButton
              nodeId={nodeId}
              pinned={!!nodesById.get(nodeId)?.pinnedAt}
              onTogglePin={togglePin}
            />
          )}
          {onPull && (
            <SharedTooltipTrigger
              label={gt`Pull into prompt`}
              render={
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={gt`Pull into prompt`}
                  disabled={pullDisabled}
                  onClick={onPull}
                />
              }
            >
              <ArrowRightToLineIcon />
            </SharedTooltipTrigger>
          )}
          {copyText && (
            <MessageCopyButton size="icon-xs" variant="ghost" label={gt`Copy`} text={copyText} />
          )}
          {canEdit && !hasHiddenCards && !runningNodes.has(nodeId) && (
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={gt`Delete card`}
              onClick={() => deleteNode(nodeId)}
            >
              <XIcon />
            </Button>
          )}
        </div>
      </header>
      {children}
    </article>
  );
}
