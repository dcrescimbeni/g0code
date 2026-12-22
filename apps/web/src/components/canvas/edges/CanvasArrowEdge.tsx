import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  Position,
  type EdgeProps,
} from "@xyflow/react";
import { T, useGT } from "gt-react";
import { memo } from "react";

import { Button } from "~/components/ui/button";

import { useCanvas, type FlowCanvasEdge } from "../canvasContext";
import { CanvasSelectorPreview } from "../nodes/CanvasContextPills";
import { CanvasToolTracePopover } from "./CanvasToolTracePopover";

function sameSideBezierPath({
  sourceX,
  sourceY,
  targetX,
  targetY,
  position,
}: {
  sourceX: number;
  sourceY: number;
  targetX: number;
  targetY: number;
  position: Position;
}): [path: string, labelX: number, labelY: number] {
  const offset = Math.max(
    56,
    Math.min(140, Math.hypot(targetX - sourceX, targetY - sourceY) * 0.28),
  );
  let c1x = sourceX;
  let c1y = sourceY;
  let c2x = targetX;
  let c2y = targetY;
  switch (position) {
    case Position.Left: {
      const x = Math.min(sourceX, targetX) - offset;
      c1x = x;
      c2x = x;
      break;
    }
    case Position.Right: {
      const x = Math.max(sourceX, targetX) + offset;
      c1x = x;
      c2x = x;
      break;
    }
    case Position.Top: {
      const y = Math.min(sourceY, targetY) - offset;
      c1y = y;
      c2y = y;
      break;
    }
    case Position.Bottom: {
      const y = Math.max(sourceY, targetY) + offset;
      c1y = y;
      c2y = y;
      break;
    }
  }
  const labelX = sourceX * 0.125 + c1x * 0.375 + c2x * 0.375 + targetX * 0.125;
  const labelY = sourceY * 0.125 + c1y * 0.375 + c2y * 0.375 + targetY * 0.125;
  return [
    `M${sourceX},${sourceY} C${c1x},${c1y} ${c2x},${c2y} ${targetX},${targetY}`,
    labelX,
    labelY,
  ];
}

export const CanvasArrowEdge = memo(function CanvasArrowEdge(props: EdgeProps<FlowCanvasEdge>) {
  const canvas = useCanvas();
  const gt = useGT();

  const edge = props.data?.edge;
  const live = props.data?.live === true;
  const changes = edge?.edgeKind === "changes";
  const [normalPath, normalX, normalY] =
    props.sourcePosition === props.targetPosition
      ? sameSideBezierPath({
          sourceX: props.sourceX,
          sourceY: props.sourceY,
          targetX: props.targetX,
          targetY: props.targetY,
          position: props.sourcePosition,
        })
      : getBezierPath(props);
  const { sourceX, sourceY, targetX, targetY } = props;
  const baseline = Math.max(sourceY, targetY) + 54;
  const midX = (sourceX + targetX) / 2;
  const direction = Math.sign(targetX - sourceX) || 1;
  const bend = Math.min(32, Math.abs(sourceX - targetX) / 2);
  const path = changes
    ? `M ${sourceX} ${sourceY} C ${sourceX} ${baseline - 16}, ${sourceX} ${baseline}, ${sourceX + direction * bend} ${baseline} L ${targetX - direction * bend} ${baseline} C ${targetX} ${baseline}, ${targetX} ${baseline - 16}, ${targetX} ${targetY}`
    : normalPath;
  const x = changes ? midX : normalX;
  const y = changes ? baseline - 16 : normalY;
  const summary = edge?.toolSummary;
  const version = edge?.producedDiffVersion ?? edge?.producedCodeVersion;
  const showSelector =
    edge?.edgeKind === "context" && edge.selector && edge.selector.kind !== "whole_card";
  return (
    <>
      <BaseEdge
        id={props.id}
        path={path}
        {...(props.markerEnd ? { markerEnd: props.markerEnd } : {})}
        data-canvas-edge={edge?.edgeKind ?? (live ? "context" : undefined)}
      />
      {edge && (summary || showSelector || changes) && (
        <EdgeLabelRenderer>
          <div
            // oxlint-disable-next-line shadcn/no-unknown-classes -- React Flow leaves the arrow label interactive.
            className="nodrag nopan pointer-events-auto absolute flex items-center gap-1 whitespace-nowrap"
            style={{ transform: `translate(-50%, -50%) translate(${x}px, ${y}px)` }}
          >
            {changes && (
              <span className="rounded-full border border-primary/40 bg-card px-2 py-0.5 text-xs text-primary shadow-sm">
                {version === undefined ? gt`changes` : gt`changes · v${{ version }}`}
              </span>
            )}
            {summary && (
              <span className="rounded-md bg-card">
                <CanvasToolTracePopover summary={summary} />
              </span>
            )}
            {showSelector && (
              <span className="max-w-52 truncate rounded-full border border-border bg-card px-2 py-0.5 text-xs text-muted-foreground shadow-sm">
                <CanvasSelectorPreview edge={edge} />
              </span>
            )}
            {changes &&
              summary?.status === "completed" &&
              canvas.canEdit &&
              !canvas.runningNodes.has(edge.sourceNodeId) && (
                <Button size="xs" variant="outline" onClick={() => void canvas.tuckPrompt(edge)}>
                  <T>Tuck</T>
                </Button>
              )}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
});
