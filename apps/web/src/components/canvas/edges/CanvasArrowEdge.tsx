import { BaseEdge, EdgeLabelRenderer, getBezierPath, type EdgeProps } from "@xyflow/react";
import { T, useGT } from "gt-react";
import { memo } from "react";

import { Button } from "~/components/ui/button";

import { useCanvas, useCanvasSelectorLabel, type FlowCanvasEdge } from "../canvasContext";
import { CanvasToolTracePopover } from "./CanvasToolTracePopover";

export const CanvasArrowEdge = memo(function CanvasArrowEdge(props: EdgeProps<FlowCanvasEdge>) {
  const canvas = useCanvas();
  const gt = useGT();
  const label = useCanvasSelectorLabel();
  const edge = props.data?.edge;
  const changes = edge?.edgeKind === "changes";
  const [normalPath, normalX, normalY] = getBezierPath(props);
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
        data-canvas-edge={edge?.edgeKind}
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
                <CanvasToolTracePopover summary={summary} targetNodeId={edge.targetNodeId} />
              </span>
            )}
            {showSelector && (
              <span className="rounded-full border border-border bg-card px-2 py-0.5 text-xs text-muted-foreground shadow-sm">
                {label(edge.selector, canvas.nodesById.get(edge.sourceNodeId))}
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
