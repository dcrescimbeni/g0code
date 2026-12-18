import type { CanvasNodeId } from "@t3tools/contracts";
import { CARD_WIDTH } from "@t3tools/shared/canvasGraph";
import { ViewportPortal } from "@xyflow/react";
import { CircleCheckIcon } from "lucide-react";
import { Button } from "~/components/ui/button";
import { T, useGT } from "gt-react";

import type { FlowCanvasNode } from "./canvasContext";
import { DEFAULT_PROMPT_HEIGHT } from "./canvasGraph";
import type { CanvasThread } from "./canvasThreads";

const FRAME_PADDING = 28;
const FALLBACK_CARD_HEIGHT = DEFAULT_PROMPT_HEIGHT;

export function CanvasThreadFocusOverlay({
  thread,
  nodes,
  canSettle,
  onSettle,
}: {
  thread: CanvasThread | undefined;
  canSettle?: boolean;
  onSettle?: (thread: CanvasThread) => void;
  nodes: readonly FlowCanvasNode[];
}) {
  const gt = useGT();
  if (!thread || thread.nodeIds.length === 0) return null;

  const memberIds = new Set<CanvasNodeId>(thread.nodeIds);
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const node of nodes) {
    if (!memberIds.has(node.data.card.id)) continue;
    const width = node.measured?.width ?? node.width ?? CARD_WIDTH;
    const height = node.measured?.height ?? node.height ?? FALLBACK_CARD_HEIGHT;
    minX = Math.min(minX, node.position.x);
    minY = Math.min(minY, node.position.y);
    maxX = Math.max(maxX, node.position.x + width);
    maxY = Math.max(maxY, node.position.y + height);
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null;

  const label = thread.title || gt`Untitled prompt`;
  const left = minX - FRAME_PADDING;
  const top = minY - FRAME_PADDING;
  const width = maxX - minX + FRAME_PADDING * 2;
  const height = maxY - minY + FRAME_PADDING * 2;

  return (
    <ViewportPortal>
      <div
        aria-hidden={!onSettle}
        data-canvas-thread-frame={thread.id}
        className="pointer-events-none absolute rounded-2xl border-2 border-foreground/25 bg-foreground/[0.03] transition-opacity duration-150"
        style={{
          transform: `translate(${left}px, ${top}px)`,
          width,
          height,
        }}
      >
        <div
          // oxlint-disable-next-line shadcn/no-unknown-classes -- React Flow leaves the frame action interactive.
          className={`${onSettle ? "pointer-events-auto nodrag nopan" : ""} absolute -top-11 left-0 flex max-w-96 items-center rounded-full border border-border bg-card/95 px-3.5 py-1.5 text-sm font-semibold text-foreground shadow-sm`}
        >
          <span className="truncate">{label}</span>
          {onSettle && (
            <Button
              variant="ghost-muted"
              size="xs"
              disabled={!canSettle}
              onClick={() => onSettle(thread)}
            >
              <CircleCheckIcon />
              <T>Settle</T>
            </Button>
          )}
        </div>
      </div>
    </ViewportPortal>
  );
}
