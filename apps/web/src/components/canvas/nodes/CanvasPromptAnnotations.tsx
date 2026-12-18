import { useAssetUrls } from "~/assets/assetUrls";

import {
  previewAnnotationContextRecord,
  previewAnnotationFromRecord,
  reviewCommentFromRecord,
} from "~/lib/composerContextRecords";
import {
  CanvasNodeId,
  type CanvasAnnotation,
  COMPOSER_CONTEXT_PREVIEW_COMMENT_MAX_CHARS,
  COMPOSER_CONTEXT_REVIEW_TEXT_MAX_CHARS,
} from "@t3tools/contracts";
import {
  composerContextRecordsFromDraft,
  ComposerReviewCommentDetails,
  ComposerPreviewAnnotationDetails,
  type ComposerDraftContextRecords,
} from "~/components/composerContextPresentation";
import { blockHighlightHandlers, useCanvas } from "../canvasContext";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "~/components/ui/popover";
import { Button } from "~/components/ui/button";
import { Textarea } from "~/components/ui/textarea";
import { T, useGT } from "gt-react";
import { useState } from "react";

export function useAnnotationRecords(annotations: readonly CanvasAnnotation[]) {
  const canvas = useCanvas();
  const screenshots = annotations.flatMap(({ record, screenshot }) =>
    record.kind === "preview-annotation" && screenshot
      ? [{ id: record.annotationId, attachmentId: screenshot.id }]
      : [],
  );
  const urls = useAssetUrls(
    canvas.environmentId,
    screenshots.map(({ attachmentId }) => ({ _tag: "attachment", attachmentId })),
  );
  return composerContextRecordsFromDraft({
    screenshotUrls: new Map(screenshots.flatMap(({ id }, i) => (urls[i] ? [[id, urls[i]]] : []))),
    terminalContexts: [],
    reviewComments: annotations.flatMap(({ record, selection }) =>
      record.kind === "review-comment" ? [{ ...reviewCommentFromRecord(record), selection }] : [],
    ),
    previewAnnotations: annotations.flatMap(({ record }) =>
      record.kind === "preview-annotation" ? [previewAnnotationFromRecord(record)] : [],
    ),
  });
}

export function annotationText({ record }: CanvasAnnotation) {
  return record.kind === "review-comment"
    ? [record.filePath, record.rangeLabel, record.diff, record.text].filter(Boolean).join("\n")
    : [record.pageTitle, record.pageUrl, record.comment || record.label].filter(Boolean).join("\n");
}

export function AnnotationEditor({
  annotations,
  nodeId,
}: {
  annotations: readonly CanvasAnnotation[];
  nodeId: CanvasNodeId;
}) {
  const canvas = useCanvas();
  const gt = useGT();
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={<Button variant="ghost-muted" size="xs" />}
      >{gt`Edit comment`}</PopoverTrigger>
      <PopoverPopup width="lg">
        <PopoverTitle>{gt`Edit comment`}</PopoverTitle>
        <form
          className="mt-2 space-y-2"
          onSubmit={async (event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const next = annotations.map((entry) => {
              const record = entry.record;
              const value = String(data.get(record.contextId) ?? "");
              return {
                ...entry,
                record:
                  record.kind === "review-comment"
                    ? { ...record, text: value }
                    : {
                        ...record,
                        comment: value,
                        label: previewAnnotationContextRecord({
                          ...previewAnnotationFromRecord(record),
                          comment: value,
                        }).label,
                      },
              };
            });
            if (await canvas.savePrompt(nodeId, { annotations: next })) setOpen(false);
          }}
        >
          {annotations.map(({ record }) => (
            <label key={record.contextId} className="block text-xs">
              {record.label}
              <Textarea
                name={record.contextId}
                maxLength={
                  record.kind === "review-comment"
                    ? COMPOSER_CONTEXT_REVIEW_TEXT_MAX_CHARS
                    : COMPOSER_CONTEXT_PREVIEW_COMMENT_MAX_CHARS
                }
                defaultValue={record.kind === "review-comment" ? record.text : record.comment}
              />
            </label>
          ))}
          <Button type="submit" size="xs">
            <T>Save</T>
          </Button>
        </form>
      </PopoverPopup>
    </Popover>
  );
}

export function CanvasPromptAnnotations({ records }: { records: ComposerDraftContextRecords }) {
  const canvas = useCanvas();
  return (
    <div className="space-y-2 whitespace-normal">
      {[...records].map(([id, entry]) => {
        if (entry.kind !== "review-comment" && entry.kind !== "preview-annotation") return null;
        const review = entry.kind === "review-comment" ? entry.record : undefined;
        const preview = entry.kind === "preview-annotation" ? entry.record : undefined;
        const url = entry.kind === "preview-annotation" ? entry.screenshot?.previewUrl : undefined;
        const location = review
          ? [review.filePath, review.rangeLabel].filter(Boolean).join(" · ")
          : preview?.pageTitle || preview?.pageUrl;
        const passage = review?.sectionId.match(/^passage:(.+):([^:]+)$/);
        let target = null;
        if (review && passage?.[1] && passage[2]) {
          const nodeId = CanvasNodeId.make(passage[1]);
          const blocks = canvas.nodesById
            .get(nodeId)
            ?.parsedBlocks?.slice(review.startIndex, review.endIndex + 1);
          target = {
            nodeId,
            blockIds: new Set(blocks?.length ? blocks.map((block) => block.blockId) : [passage[2]]),
          };
        }
        return (
          <Popover key={id}>
            <PopoverTrigger
              {...blockHighlightHandlers(canvas.setHighlightedBlocks, target)}
              onClick={(event) => event.stopPropagation()}
              className="block w-full"
            >
              <span className="block cursor-pointer space-y-1 rounded-md border border-border p-2 text-left text-sm wrap-anywhere hover:bg-muted/50">
                <span className="block truncate text-xs text-muted-foreground">{location}</span>
                {review?.diff && (
                  <span className="line-clamp-3 border-l-2 border-border pl-2 font-mono text-xs whitespace-pre-wrap text-muted-foreground">
                    {review.diff}
                  </span>
                )}
                {url && <img src={url} alt="" className="max-h-20 rounded object-contain" />}
                <span className="block whitespace-pre-wrap">
                  {review?.text ?? preview?.comment}
                </span>
              </span>
            </PopoverTrigger>
            <PopoverPopup
              width="lg"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => event.stopPropagation()}
            >
              <PopoverTitle className="sr-only">{location}</PopoverTitle>
              <div className="max-h-96 overflow-auto">
                {entry.kind === "review-comment" ? (
                  <ComposerReviewCommentDetails comment={entry.record} />
                ) : (
                  <ComposerPreviewAnnotationDetails
                    annotation={entry.record}
                    screenshot={entry.screenshot}
                  />
                )}
              </div>
            </PopoverPopup>
          </Popover>
        );
      })}
    </div>
  );
}
