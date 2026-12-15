import type { NodeProps } from "@xyflow/react";
import { T, useGT, Plural, Var } from "gt-react";
import {
  ArrowRightToLineIcon,
  CameraIcon,
  PencilIcon,
  MessageCircleIcon,
  DownloadIcon,
  ImagesIcon,
  UploadIcon,
} from "lucide-react";
import { memo, useRef, useState } from "react";

import { useAssetUrlState } from "~/assets/assetUrls";
import { AttachmentImage } from "~/components/media/AttachmentImage";
import { downloadMedia } from "~/components/media/mediaContent";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { toastManager } from "~/components/ui/toast";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

import { useCanvas, type FlowCanvasNode } from "../canvasContext";
import { wholeCard } from "../canvasGraph";
import { pinRadius } from "../imageSketch";
import { CanvasCard } from "./CanvasCard";
import { TuckedPromptChips } from "./TuckedPromptChips";

export const ImageNode = memo(function ImageNode({
  data: { card, hasHeight },
  selected,
}: NodeProps<FlowCanvasNode>) {
  const gt = useGT();
  const canvas = useCanvas();
  const [size, setSize] = useState<{ width: number; height: number }>();
  const canAnnotate = canvas.canEdit && canvas.canUpload;
  const blank = card.imageSketch?.blankCanvas;
  const comments = card.imageSketch?.comments;
  const fileInput = useRef<HTMLInputElement>(null);
  const asset = useAssetUrlState(
    canvas.environmentId,
    card.imageAttachmentId ? { _tag: "attachment", attachmentId: card.imageAttachmentId } : null,
  );
  if (!card.imageAttachmentId) {
    return (
      <CanvasCard
        label={<T>Image</T>}
        nodeId={card.id}
        kind="image"
        selected={selected}
        explicitHeight={hasHeight}
        output={false}
      >
        <div className="flex min-h-28 flex-1 flex-wrap items-center justify-center gap-2 p-3">
          <Button
            size="sm"
            variant="outline"
            disabled={!canvas.canEdit || !canvas.canUpload}
            onClick={() => fileInput.current?.click()}
          >
            <UploadIcon />
            <T>Upload</T>
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!canvas.canEdit || !canvas.canUpload}
            onClick={() => canvas.capturePhoto(card)}
          >
            <CameraIcon />
            <T>Camera</T>
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!canAnnotate}
            onClick={() => canvas.annotateImage(card)}
          >
            <PencilIcon />
            <T>Sketch</T>
          </Button>
          <input
            ref={fileInput}
            type="file"
            accept="image/*,.heic,.heif"
            multiple
            hidden
            onChange={(event) => {
              const files = [...(event.currentTarget.files ?? [])];
              event.currentTarget.value = "";
              void canvas.uploadImages(files, card.position, card);
            }}
          />
          <Button
            size="sm"
            disabled={!canvas.canEdit || !canvas.canRun}
            onClick={() => void canvas.generateImage(card)}
          >
            <ImagesIcon />
            <T>Generate</T>
          </Button>
        </div>
      </CanvasCard>
    );
  }
  const producer = canvas.artifactEdgesById.get(card.id)?.[0];
  const name = card.imageName ?? gt`Image`;
  const slice = { nodeId: card.id, selector: wholeCard, label: name };

  return (
    <CanvasCard
      label={blank ? <T>Sketch</T> : <T>Image</T>}
      nodeId={card.id}
      kind="image"
      selected={selected || canvas.selectedSlices.some((entry) => entry.nodeId === card.id)}
      explicitHeight={hasHeight}
      input={!!producer}
      contextSource
      actions={
        <>
          {canAnnotate && (
            <Button size="xs" variant="ghost-muted" onClick={() => canvas.annotateImage(card)}>
              <PencilIcon />
              {blank ? gt`Edit sketch` : gt`Annotate`}
            </Button>
          )}
          {asset._tag === "Success" && (
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={gt`Download image`}
              title={gt`Download image`}
              onClick={() =>
                void downloadMedia(asset.url, name).catch(() =>
                  toastManager.add({ type: "error", title: gt`Could not save file` }),
                )
              }
            >
              <DownloadIcon />
            </Button>
          )}
          {canvas.canEdit && (
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={gt`Pull into Prompt`}
              title={gt`Pull into Prompt`}
              onClick={() => void canvas.pullSlices([slice])}
            >
              <ArrowRightToLineIcon />
            </Button>
          )}
        </>
      }
    >
      <figure
        className={cn("overflow-hidden rounded-b-xl", hasHeight && "flex min-h-0 flex-1 flex-col")}
      >
        <div className={cn("relative", hasHeight && "flex min-h-0 flex-1")}>
          <button
            type="button"
            className={cn(
              "grid w-full grid-rows-[minmax(0,1fr)] place-items-center bg-muted/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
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
                onLoad={
                  comments?.length
                    ? (e) =>
                        setSize({
                          width: e.currentTarget.naturalWidth,
                          height: e.currentTarget.naturalHeight,
                        })
                    : undefined
                }
                className={cn("w-full object-contain", hasHeight ? "h-full" : "max-h-80")}
              />
            ) : (
              <span className="p-4 text-sm text-muted-foreground">
                {asset.waiting ? gt`Loading image…` : gt`Image unavailable`}
              </span>
            )}
          </button>
          {size && !!comments?.length && (
            <svg
              className="pointer-events-none absolute inset-0 size-full"
              viewBox={`0 0 ${size.width} ${size.height}`}
            >
              {comments.map((pin) => {
                const r = pinRadius(size, !!blank);
                return (
                  <foreignObject
                    key={pin.id}
                    x={pin.x - r}
                    y={pin.y - r}
                    width={r * 2}
                    height={r * 2}
                    className="pointer-events-auto"
                  >
                    <SharedTooltipTrigger
                      label={pin.text}
                      render={
                        <button
                          type="button"
                          aria-label={pin.text}
                          className="size-full cursor-pointer rounded-full rounded-bl-sm bg-transparent transition-shadow hover:ring-2 hover:ring-white/90 hover:ring-inset focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-inset"
                          onClick={() =>
                            canAnnotate
                              ? canvas.annotateImage(card, pin.id)
                              : canvas.selectSlice(slice, true)
                          }
                        />
                      }
                    />
                  </foreignObject>
                );
              })}
            </svg>
          )}
        </div>
        <figcaption className="@container flex shrink-0 items-center justify-between gap-2 px-3 py-1.5 text-xs text-muted-foreground">
          <SharedTooltipTrigger render={<span className="truncate" />} label={name}>
            {name}
          </SharedTooltipTrigger>
          {!!comments?.length && (
            <Button
              size="xs-pill"
              variant="secondary"
              disabled={!canAnnotate}
              onClick={() => canvas.annotateImage(card, comments[0]?.id)}
            >
              <MessageCircleIcon />
              <T>
                <Plural
                  n={comments.length}
                  one={
                    <>
                      <Var>{comments.length}</Var> comment
                    </>
                  }
                >
                  <Var>{comments.length}</Var> comments
                </Plural>
              </T>
            </Button>
          )}
          {canvas.canEdit && canvas.canRun && (
            <Button
              size="xs"
              variant="ghost-muted"
              aria-label={gt`Generate variation`}
              title={gt`Generate variation`}
              onClick={() => void canvas.pullSlices([slice], "image")}
            >
              <ImagesIcon />
              <span className="hidden @[290px]:inline">{gt`Generate variation`}</span>
            </Button>
          )}
        </figcaption>
      </figure>
      <TuckedPromptChips nodeId={card.id} />
    </CanvasCard>
  );
});
