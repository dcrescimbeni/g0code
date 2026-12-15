import type { CanvasAnnotation, CanvasNode } from "@t3tools/contracts";
import { reviewCommentContextRecord, reviewCommentFromRecord } from "~/lib/composerContextRecords";
import type { ReviewCommentContext } from "~/reviewCommentContext";

export function canvasReviewComments(card?: CanvasNode) {
  return (card?.annotations ?? []).flatMap(({ record, selection }) =>
    record.kind === "review-comment" ? [{ ...reviewCommentFromRecord(record), selection }] : [],
  );
}

export function canvasReviewAnnotation(comment: ReviewCommentContext): CanvasAnnotation {
  return {
    record: reviewCommentContextRecord(comment),
    ...(comment.selection && { selection: comment.selection }),
  };
}
