import type { NodeProps } from "@xyflow/react";
import { T, useGT } from "gt-react";
import { ArrowRightToLineIcon } from "lucide-react";
import { memo } from "react";

import { useAssetUrlState } from "~/assets/assetUrls";
import { AttachmentImage } from "~/components/media/AttachmentImage";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

import { useCanvas, type FlowCanvasNode } from "../canvasContext";
import { wholeCard } from "../canvasGraph";
import { CanvasCard } from "./CanvasCard";

export const ImageNode = memo(function ImageNode({
  data: { card },
  selected,
  height,
}: NodeProps<FlowCanvasNode>) {
  const gt = useGT();
  const canvas = useCanvas();
  const hasHeight = height !== undefined;
  const asset = useAssetUrlState(
    canvas.environmentId,
    card.imageAttachmentId ? { _tag: "attachment", attachmentId: card.imageAttachmentId } : null,
  );
  const name = card.imageName ?? gt`Image`;
  const slice = { nodeId: card.id, selector: wholeCard, label: name };

  return (
    <CanvasCard
      label={<T>Image</T>}
      nodeId={card.id}
      kind="image"
      selected={selected || canvas.selectedSlices.some((entry) => entry.nodeId === card.id)}
      explicitHeight={hasHeight}
      contextSource
      actions={
        canvas.canEdit && (
          <Button size="xs" variant="ghost-muted" onClick={() => void canvas.pullSlices([slice])}>
            <ArrowRightToLineIcon />
            <T>Pull into Prompt</T>
          </Button>
        )
      }
    >
      <figure
        className={cn("overflow-hidden rounded-b-xl", hasHeight && "flex min-h-0 flex-1 flex-col")}
      >
        <button
          type="button"
          className={cn(
            "grid w-full place-items-center bg-muted/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            hasHeight && "min-h-0 flex-1 overflow-hidden",
          )}
          aria-label={gt`Select image ${{ name }}`}
          aria-pressed={canvas.selectedSlices.some((entry) => entry.nodeId === card.id)}
          disabled={!canvas.canEdit}
          onClick={() => canvas.selectSlice(slice, true)}
        >
          {asset._tag === "Success" ? (
            <AttachmentImage
              src={asset.url}
              name={name}
              mimeType={card.imageMimeType}
              alt={name}
              draggable={false}
              className={cn("w-full object-contain", hasHeight ? "h-full" : "max-h-80")}
            />
          ) : (
            <span className="p-4 text-sm text-muted-foreground">
              {asset.waiting ? gt`Loading image…` : gt`Image unavailable`}
            </span>
          )}
        </button>
        <figcaption className="shrink-0 truncate px-3 py-2 text-xs text-muted-foreground">
          {name}
        </figcaption>
      </figure>
    </CanvasCard>
  );
});
