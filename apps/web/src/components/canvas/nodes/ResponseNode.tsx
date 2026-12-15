import { CanvasPanelButtons } from "../CanvasPanelButtons";
import type { NodeProps } from "@xyflow/react";
import { T, useGT } from "gt-react";
import { ArrowRightToLineIcon, PlusIcon, SquareIcon } from "lucide-react";
import { memo } from "react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";

import { useCanvas, type FlowCanvasNode } from "../canvasContext";
import { wholeCard } from "../canvasGraph";
import { CanvasCard } from "./CanvasCard";
import { CanvasMarkdown } from "./CanvasMarkdown";
import { TuckedPromptChips } from "./TuckedPromptChips";

export const ResponseNode = memo(function ResponseNode({
  data: { card, hasHeight },
  selected,
}: NodeProps<FlowCanvasNode>) {
  const gt = useGT();
  const canvas = useCanvas();
  const running = card.runStatus === "running";
  const interrupted = card.runStatus === "interrupted";
  const stopping = canvas.cancellingNodes.has(card.id);
  const slice = { nodeId: card.id, selector: wholeCard, label: card.title ?? gt`Whole card` };
  const showContinue =
    canvas.canEdit && card.runStatus === "completed" && !canvas.outgoingContextById.has(card.id);
  const hasSelection = canvas.selectedSlices.some(({ nodeId }) => nodeId === card.id);

  return (
    <CanvasCard
      copyText={card.markdown}
      label={
        running ? (
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate text-card-foreground/80">
              {card.title ?? <T>Response</T>}
            </span>
            <span
              role="status"
              aria-label={stopping ? gt`Stopping response` : gt`Streaming response`}
              className="inline-flex shrink-0 items-center gap-1.5 font-normal text-info-foreground/80"
            >
              <Spinner size="xs" aria-hidden="true" role="presentation" />
              {stopping ? <T>Stopping…</T> : <T>Running</T>}
            </span>
          </span>
        ) : (
          (card.title ?? <T>Response</T>)
        )
      }
      nodeId={card.id}
      kind="response"
      selected={selected || hasSelection}
      running={running}
      explicitHeight={hasHeight}
      input
      contextSource
      changesInput
      actions={
        running ? (
          canvas.canCancelRun && (
            <Button
              size="xs"
              variant="ghost-destructive"
              disabled={stopping}
              onClick={() => void canvas.cancelRun(card.id)}
            >
              {stopping ? <Spinner size="xs" /> : <SquareIcon className="size-2.5 fill-current" />}
              {stopping ? <T>Stopping…</T> : <T>Stop</T>}
            </Button>
          )
        ) : (
          <>
            <CanvasPanelButtons card={card} />
            {interrupted && (
              <Badge variant="secondary">
                <T>Stopped</T>
              </Badge>
            )}
            {canvas.canEdit && (
              <Button
                size="xs"
                variant="ghost-muted"
                onClick={() => void canvas.pullSlices([slice])}
              >
                <ArrowRightToLineIcon />
                <T>Pull card</T>
              </Button>
            )}
          </>
        )
      }
    >
      <CanvasMarkdown card={card} hasHeight={hasHeight} />
      <TuckedPromptChips nodeId={card.id} />
      {showContinue && (
        <div
          // oxlint-disable-next-line shadcn/no-unknown-classes -- Keep React Flow gestures off the follow-up button.
          className="nodrag nopan absolute top-full left-1/2 flex -translate-x-1/2 flex-col items-center"
        >
          <span className="h-5 w-px bg-muted-foreground" />
          <Button variant="outline" onClick={() => void canvas.pullSlices([slice], "continue")}>
            <PlusIcon className="text-primary" />
            <T>Continue</T>
          </Button>
        </div>
      )}
    </CanvasCard>
  );
});
