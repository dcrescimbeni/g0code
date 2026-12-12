import type { NodeProps } from "@xyflow/react";
import { T, useGT } from "gt-react";
import { ArrowRightToLineIcon } from "lucide-react";
import { memo } from "react";

import { Button } from "~/components/ui/button";

import { useCanvas, type FlowCanvasNode } from "../canvasContext";
import { wholeCard } from "../canvasGraph";
import { CanvasCard } from "./CanvasCard";
import { CanvasMarkdown } from "./CanvasMarkdown";
import { TuckedPromptChips } from "./TuckedPromptChips";

export const ResponseNode = memo(function ResponseNode({
  data: { card },
  selected,
  height,
}: NodeProps<FlowCanvasNode>) {
  const gt = useGT();
  const canvas = useCanvas();
  const hasHeight = height !== undefined;
  const running = card.runStatus === "running";
  const hasSelection = canvas.selectedSlices.some(({ nodeId }) => nodeId === card.id);

  return (
    <CanvasCard
      label={card.title ?? <T>Response</T>}
      nodeId={card.id}
      kind="response"
      selected={selected || hasSelection}
      explicitHeight={hasHeight}
      input
      contextSource
      changesInput
      actions={
        <>
          {running && (
            <span
              className="size-2 rounded-full bg-primary"
              role="status"
              aria-label={gt`Streaming response`}
            />
          )}
          {canvas.canEdit && (
            <Button
              size="xs"
              variant="ghost-muted"
              onClick={() =>
                void canvas.pullSlices([
                  { nodeId: card.id, selector: wholeCard, label: card.title ?? gt`Whole card` },
                ])
              }
            >
              <ArrowRightToLineIcon />
              <T>Pull card</T>
            </Button>
          )}
        </>
      }
    >
      <CanvasMarkdown card={card} hasHeight={hasHeight} />
      <TuckedPromptChips nodeId={card.id} />
    </CanvasCard>
  );
});
