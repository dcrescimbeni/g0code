import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import { filePreviewKind, type FilePreviewKind } from "@t3tools/shared/filePreview";
import type { NodeProps } from "@xyflow/react";
import { T, useGT, useMessages } from "gt-react";
import { DownloadIcon, PanelRightOpenIcon, UploadIcon } from "lucide-react";
import { memo, useRef, useState } from "react";

import { useAssetUrlRefresh, useAssetUrlState } from "~/assets/assetUrls";
import { HtmlRenderFrame } from "~/components/chat/HtmlRenderFrame";
import { AttachmentFilePreview } from "~/components/files/AttachmentFilePreview";
import { downloadMedia } from "~/components/media/mediaContent";
import { MediaVideoPlayer } from "~/components/media/MediaVideoPlayer";
import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { toastManager } from "~/components/ui/toast";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { observeIntersection } from "~/lib/observeIntersection";
import { cn } from "~/lib/utils";

import { useCanvas, type FlowCanvasNode } from "../canvasContext";
import { wholeCard } from "../canvasGraph";
import { CanvasCard } from "./CanvasCard";
import { TuckedPromptChips } from "./TuckedPromptChips";

function defaultPreviewHeightClass(kind: FilePreviewKind): string {
  switch (kind) {
    case "audio":
      return "h-28";
    case "unsupported":
      return "h-44";
    case "image":
      return "h-80";
    default:
      return "h-104";
  }
}

function cardLabelForKind(kind: FilePreviewKind) {
  switch (kind) {
    case "video":
      return <T>Video</T>;
    case "audio":
      return <T>Audio</T>;
    default:
      return <T>File</T>;
  }
}

export const FileNode = memo(function FileNode({
  data: { card, hasHeight },
  selected,
  dragging,
}: NodeProps<FlowCanvasNode>) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useFormattingLocale();
  const canvas = useCanvas();
  const fileInput = useRef<HTMLInputElement>(null);
  const [actionsSlot, setActionsSlot] = useState<HTMLSpanElement | null>(null);
  const [mountedPreview, setMountedPreview] = useState(
    () => typeof IntersectionObserver === "undefined",
  );

  const name = card.fileName ?? gt`File`;
  const mimeType = card.fileMimeType ?? "application/octet-stream";
  const sizeBytes = card.fileSizeBytes ?? 0;
  const previewKind = filePreviewKind({ name, mimeType });
  const isVideo = previewKind === "video";
  const videoResource =
    card.fileAttachmentId && isVideo
      ? {
          _tag: "attachment" as const,
          attachmentId: card.fileAttachmentId,
          fileName: name,
          mimeType,
        }
      : null;
  const videoAsset = useAssetUrlState(canvas.environmentId, videoResource);
  const refreshVideoUrl = useAssetUrlRefresh(canvas.environmentId, videoResource);

  const observePreviewMount = (element: HTMLDivElement | null) => {
    if (!element || mountedPreview) return;
    return observeIntersection(
      element,
      (entry) => {
        if (entry.isIntersecting) setMountedPreview(true);
      },
      { rootMargin: "200px" },
    );
  };

  if (!card.fileAttachmentId) {
    return (
      <CanvasCard
        label={<T>File</T>}
        nodeId={card.id}
        kind="file"
        selected={selected}
        explicitHeight={hasHeight}
        output={false}
      >
        <div className="flex min-h-28 flex-1 flex-wrap items-center justify-center gap-2 p-3">
          <Button
            size="sm"
            variant="outline"
            disabled={!canvas.canEdit || !canvas.canUploadFiles}
            onClick={() => fileInput.current?.click()}
          >
            <UploadIcon />
            <T>Upload</T>
          </Button>
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            onChange={(event) => {
              const files = [...(event.currentTarget.files ?? [])];
              event.currentTarget.value = "";
              void canvas.uploadFiles(files, card.position, card);
            }}
          />
        </div>
      </CanvasCard>
    );
  }

  const producer = canvas.artifactEdgesById.get(card.id)?.[0];
  const slice = { nodeId: card.id, selector: wholeCard, label: name };
  const sliceSelected = canvas.selectedSlices.some((entry) => entry.nodeId === card.id);
  const formattedSize = sizeBytes > 0 ? formatAttachmentSize(sizeBytes, messages, locale) : null;
  const openPanelLabel = gt`Open in side panel`;

  return (
    <CanvasCard
      label={card.htmlRenderHeight ? card.title : cardLabelForKind(previewKind)}
      nodeId={card.id}
      kind="file"
      selected={selected || sliceSelected}
      explicitHeight={hasHeight}
      input={!!producer}
      contextSource
      onPull={canvas.canEdit ? () => void canvas.pullSlices([slice]) : undefined}
      actions={
        <>
          {!isVideo && <span ref={setActionsSlot} className="contents" />}
          {isVideo && videoAsset._tag === "Success" && (
            <SharedTooltipTrigger
              label={gt`Download video`}
              render={
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={gt`Download video`}
                  onClick={() =>
                    void downloadMedia(videoAsset.url, name).catch(() =>
                      toastManager.add({ type: "error", title: gt`Could not save file` }),
                    )
                  }
                />
              }
            >
              <DownloadIcon />
            </SharedTooltipTrigger>
          )}
          <SharedTooltipTrigger
            label={openPanelLabel}
            render={
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={openPanelLabel}
                onClick={() => canvas.openPanel("file", card)}
              />
            }
          >
            <PanelRightOpenIcon />
          </SharedTooltipTrigger>
        </>
      }
    >
      <figure
        className={cn("overflow-hidden rounded-b-xl", hasHeight && "flex min-h-0 flex-1 flex-col")}
      >
        {isVideo ? (
          <div
            className={cn(
              // oxlint-disable-next-line shadcn/no-unknown-classes -- React Flow must leave video controls interactive.
              "nodrag nopan relative flex w-full items-center justify-center bg-black",
              hasHeight && "min-h-0 flex-1 overflow-hidden",
              dragging && "pointer-events-none",
            )}
          >
            <MediaVideoPlayer
              src={videoAsset._tag === "Success" ? videoAsset.url : null}
              sourceFailed={videoAsset._tag === "Failure"}
              label={name}
              revision={card.fileAttachmentId}
              preload="visible"
              onRetry={refreshVideoUrl}
              className={cn("block w-full", hasHeight && "flex h-full items-center justify-center")}
              videoClassName={cn("w-full", hasHeight ? "h-full" : "max-h-96")}
            />
          </div>
        ) : (
          <div
            ref={observePreviewMount}
            className={cn(
              // oxlint-disable-next-line shadcn/no-unknown-classes -- React Flow must leave embedded viewers scrollable and selectable.
              "nodrag nopan flex min-h-0 w-full flex-col overflow-hidden",
              hasHeight ? "flex-1" : defaultPreviewHeightClass(previewKind),
              dragging && "pointer-events-none",
            )}
          >
            {!mountedPreview ? (
              <div className="flex flex-1 items-center justify-center bg-muted/30 p-4 text-sm text-muted-foreground">
                <T>Loading preview…</T>
              </div>
            ) : card.htmlRenderHeight ? (
              <HtmlRenderFrame
                actionsTarget={actionsSlot}
                environmentId={canvas.environmentId}
                threadRef={
                  card.backingThreadId
                    ? { environmentId: canvas.environmentId, threadId: card.backingThreadId }
                    : undefined
                }
                htmlRender={{
                  attachmentId: card.fileAttachmentId,
                  title: card.title ?? name,
                  height: card.htmlRenderHeight,
                }}
              />
            ) : (
              <AttachmentFilePreview
                name={name}
                mimeType={mimeType}
                sizeBytes={sizeBytes}
                asset={{
                  environmentId: canvas.environmentId,
                  attachmentId: card.fileAttachmentId,
                }}
                actionsTarget={actionsSlot}
              />
            )}
          </div>
        )}
        <figcaption className="flex shrink-0 items-center justify-between gap-2 border-t border-border/60 px-3 py-1.5 text-xs text-muted-foreground">
          <button
            type="button"
            disabled={!canvas.canEdit}
            aria-label={gt`Select file ${{ name }}`}
            aria-pressed={sliceSelected}
            onClick={() => canvas.selectSlice(slice, true)}
            className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-default"
          >
            <SharedTooltipTrigger render={<span className="truncate font-medium" />} label={name}>
              {name}
            </SharedTooltipTrigger>
            {formattedSize && <span className="shrink-0 opacity-75">{formattedSize}</span>}
          </button>
        </figcaption>
      </figure>
      <TuckedPromptChips nodeId={card.id} />
    </CanvasCard>
  );
});
