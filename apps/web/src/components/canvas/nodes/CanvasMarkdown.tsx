import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { DiffCommentAnnotation } from "~/components/diffs/DiffCommentAnnotation";
import { nextFileCommentId } from "~/components/files/fileCommentAnnotations";
import type { ReviewCommentContext } from "~/reviewCommentContext";
import type { CanvasAstBlockNode, CanvasNode, CanvasSliceSelector } from "@t3tools/contracts";
import { expandSectionBlockIds, parsePerforatedMarkdown } from "@t3tools/shared/canvasMarkdown";
import { T, useGT } from "gt-react";
import { ArrowRightToLineIcon, ListTreeIcon, PencilIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import ChatMarkdown from "~/components/ChatMarkdown";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

import { canvasSliceKey, useCanvas } from "../canvasContext";
import { CANVAS_SLICE_DRAG_TYPE, type CanvasSlice } from "../canvasGraph";

const GRIPS: Record<CanvasAstBlockNode["type"], string> = {
  heading: "¶",
  paragraph: "¶",
  code: "</>",
  image: "▧",
  list: "≡",
  blockquote: "❞",
};

export function CanvasMarkdown({ card, hasHeight }: { card: CanvasNode; hasHeight: boolean }) {
  const gt = useGT();
  const canvas = useCanvas();
  const [editing, setEditing] = useState<ReviewCommentContext>();
  const comments = canvas.commentsFor(card);
  const [hideUnpulled, setHideUnpulled] = useState(false);
  const [restoringCode, setRestoringCode] = useState(false);
  const [hovered, setHovered] = useState<readonly string[]>([]);
  const [activeSpan, setActiveSpan] = useState<{
    blockId: string;
    selectedText: string;
    body: string | undefined;
  } | null>(null);
  const running = card.kind === "response" && card.runStatus === "running";
  const blocks = card.parsedBlocks ?? parsePerforatedMarkdown(card.markdown ?? "");
  const slices = canvas.selectedSlices.filter(({ nodeId }) => nodeId === card.id);

  const outgoingContext = canvas.outgoingContextById.get(card.id) ?? [];
  const pulledIds = new Set(
    outgoingContext.flatMap(({ selector }) => {
      if (selector?.kind === "markdown_blocks") {
        return selector.blockIds.flatMap((id) => [id, ...expandSectionBlockIds(blocks, id)]);
      }
      return selector?.kind === "markdown_span" ? [selector.blockId] : [];
    }),
  );
  const unpulledCount =
    blocks.some(({ blockId }) => pulledIds.has(blockId)) &&
    !outgoingContext.some(({ selector }) => !selector || selector.kind === "whole_card")
      ? blocks.filter(({ blockId }) => !pulledIds.has(blockId)).length
      : 0;

  const captureSpan = (element: HTMLElement, blockId: string) => {
    const selection = element.ownerDocument.getSelection();
    const selectedText = selection?.toString().trim();
    if (
      !selection?.anchorNode ||
      !selection.focusNode ||
      !selectedText ||
      !element.contains(selection.anchorNode) ||
      !element.contains(selection.focusNode)
    ) {
      setActiveSpan(null);
      return;
    }
    setActiveSpan({ blockId, selectedText, body: card.markdown });
  };

  return (
    <>
      <div
        className={cn(
          // oxlint-disable-next-line shadcn/no-unknown-classes -- React Flow leaves text selection to the card.
          "nodrag nopan overflow-auto rounded-b-xl",
          hasHeight ? "min-h-0 flex-1" : "max-h-128",
          running && "opacity-75",
        )}
      >
        {card.kind === "response" && card.runError && (
          <p className="px-4 pt-3 text-sm text-destructive" role="alert">
            {card.runError === "image_generation_failed"
              ? gt`Could not add the generated image. Check the response or try another model.`
              : card.runError}
          </p>
        )}
        {blocks.length === 0 && !card.runError && (
          <p className="p-4 text-sm text-muted-foreground">
            {card.kind === "note"
              ? gt`Empty note`
              : running
                ? gt`Waiting for response…`
                : card.runStatus === "interrupted"
                  ? gt`Generation stopped`
                  : gt`No response text`}
          </p>
        )}
        {blocks.map((block, index) => {
          const sectionId = `passage:${card.id}:${block.blockId}`;
          const saved = comments.filter((c) => c.sectionId === sectionId);
          const unpulled = unpulledCount > 0 && !pulledIds.has(block.blockId);
          if (unpulled && hideUnpulled) return null;
          const locked = running && index === blocks.length - 1;
          const section = block.type === "heading" && (block.depth ?? 7) <= 3;
          const sectionIds = section ? expandSectionBlockIds(blocks, block.blockId) : [];
          const ids = section ? sectionIds : [block.blockId];
          const label = section
            ? block.markdown.replace(/^#+\s+/, "").trim()
            : gt`Block ${{ number: index + 1 }}`;
          const slice: CanvasSlice = {
            nodeId: card.id,
            selector: { kind: "markdown_blocks", blockIds: ids },
            label,
          };
          const covered = slices.some(
            ({ selector }) =>
              selector.kind === "whole_card" ||
              (selector.kind === "markdown_blocks" && selector.blockIds.includes(block.blockId)) ||
              (selector.kind === "markdown_span" && selector.blockId === block.blockId),
          );
          const span: CanvasSliceSelector | null =
            activeSpan?.blockId === block.blockId && activeSpan.body === card.markdown
              ? {
                  kind: "markdown_span",
                  blockId: block.blockId,
                  selectedText: activeSpan.selectedText,
                  headingTrail: block.headingTrail,
                }
              : null;
          const spanSlice = span && { nodeId: card.id, selector: span, label: gt`Span` };
          const sectionLocked = running && sectionIds.includes(blocks.at(-1)?.blockId ?? "");
          const canSelect = canvas.canEdit && !locked;
          const selectGrip = (
            entry: CanvasSlice,
            disabled: boolean,
            grip: string,
            ariaLabel: string,
          ) => (
            <button
              type="button"
              aria-label={ariaLabel}
              aria-pressed={slices.some((value) => canvasSliceKey(value) === canvasSliceKey(entry))}
              disabled={disabled}
              draggable={!disabled}
              onDragStart={(event) => {
                event.dataTransfer.setData(CANVAS_SLICE_DRAG_TYPE, canvasSliceKey(entry));
                event.dataTransfer.effectAllowed = "copy";
                if (!slices.some((value) => canvasSliceKey(value) === canvasSliceKey(entry))) {
                  canvas.selectSlice(entry, false);
                }
              }}
              onClick={() => canvas.selectSlice(entry, true)}
              className="min-w-5 cursor-pointer rounded-sm px-0.5 text-xs text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default disabled:opacity-30 aria-pressed:bg-accent aria-pressed:text-accent-foreground"
            >
              {grip}
            </button>
          );
          const blockSlice: CanvasSlice = {
            ...slice,
            label: gt`Block ${{ number: index + 1 }}`,
            // The server expands heading IDs to sections. A span keeps the heading grip scoped to its text.
            selector:
              block.type === "heading"
                ? {
                    kind: "markdown_span",
                    blockId: block.blockId,
                    selectedText: block.markdown,
                    headingTrail: block.headingTrail,
                  }
                : { kind: "markdown_blocks", blockIds: [block.blockId] },
          };

          return (
            <div
              key={block.blockId}
              data-brief-block={block.blockId}
              data-highlighted={
                saved.length > 0 || covered || hovered.includes(block.blockId) || undefined
              }
              className={cn(
                "group/canvas-block flex items-start gap-2 border-b border-border/60 py-2 pr-2 last:border-b-0 data-highlighted:bg-accent/70",
                unpulled && "opacity-60 hover:opacity-100 focus-within:opacity-100",
              )}
            >
              <div className="flex shrink-0 items-center pl-1">
                {section && (
                  <div
                    className="border-l-2 border-primary/45"
                    onMouseEnter={() => setHovered(sectionIds)}
                    onMouseLeave={() => setHovered([])}
                    onFocus={() => setHovered(sectionIds)}
                    onBlur={() => setHovered([])}
                  >
                    {selectGrip(
                      slice,
                      !canSelect || sectionLocked,
                      "§",
                      gt`Select section ${{ label }}`,
                    )}
                  </div>
                )}
                {selectGrip(
                  blockSlice,
                  !canSelect,
                  GRIPS[block.type],
                  gt`Select block ${{ number: index + 1 }}`,
                )}
              </div>
              <div className="min-w-0 flex-1">
                {card.kind === "response" && block.type === "code" && (
                  <div className="mb-1 flex flex-wrap items-center gap-1">
                    {block.codeVersions?.map(({ version }) => {
                      const active = version === block.activeCodeVersion;
                      return (
                        <Button
                          key={version}
                          size="xs"
                          variant={active ? "default" : "outline"}
                          aria-pressed={active}
                          aria-label={
                            active
                              ? gt`v${{ version }} is active`
                              : gt`Restore code v${{ version }}`
                          }
                          disabled={
                            !active &&
                            (!canvas.canRollback ||
                              restoringCode ||
                              canvas.runningNodes.has(card.id))
                          }
                          onClick={async () => {
                            if (active) return;
                            setRestoringCode(true);
                            await canvas.rollbackDiff({
                              nodeId: card.id,
                              version,
                              codeBlockId: block.blockId,
                            });
                            setRestoringCode(false);
                          }}
                        >
                          {gt`v${{ version }}`}
                        </Button>
                      );
                    })}
                    {canSelect && (
                      <Button
                        size="xs"
                        variant="ghost-muted"
                        disabled={restoringCode || canvas.runningNodes.has(card.id)}
                        onClick={() => void canvas.pullSlices([blockSlice])}
                      >
                        <PencilIcon />
                        <T>Refine code</T>
                      </Button>
                    )}
                  </div>
                )}
                <div
                  className="select-text text-sm"
                  onMouseUp={(event) => captureSpan(event.currentTarget, block.blockId)}
                  onKeyUp={(event) => captureSpan(event.currentTarget, block.blockId)}
                >
                  <ChatMarkdown
                    text={block.markdown}
                    cwd={canvas.cwd}
                    threadRef={
                      card.backingThreadId
                        ? scopeThreadRef(canvas.environmentId, card.backingThreadId)
                        : undefined
                    }
                    environmentId={canvas.environmentId}
                    isStreaming={locked}
                    streamingId={`${card.id}:${block.blockId}`}
                  />
                </div>
                {saved.map(
                  (c) =>
                    c.id !== editing?.id && (
                      <div
                        key={c.id}
                        className="mt-1 flex items-start gap-1 border-l-2 border-primary pl-2"
                      >
                        <button
                          type="button"
                          disabled={!canSelect}
                          className="min-w-0 flex-1 cursor-pointer text-left text-xs wrap-anywhere"
                          onClick={() => setEditing(c)}
                        >
                          <mark className="bg-primary/15 text-foreground">{c.diff}</mark>
                          <span className="mt-1 block">{c.text}</span>
                        </button>
                        {canSelect && (
                          <Button
                            size="xs"
                            variant="ghost-muted"
                            onClick={() => canvas.removeComment(card, c.id)}
                          >
                            <T>Delete</T>
                          </Button>
                        )}
                      </div>
                    ),
                )}
                {editing?.sectionId === sectionId && canSelect && (
                  <div className="mt-2 rounded-md border border-border">
                    <blockquote className="px-3 pt-2 text-xs text-muted-foreground">
                      {editing.diff}
                    </blockquote>
                    <DiffCommentAnnotation
                      kind="draft"
                      environmentId={canvas.environmentId}
                      projectId={canvas.projectId}
                      ownerKey={editing.id}
                      rangeLabel={editing.rangeLabel}
                      text={editing.text}
                      onTextChange={(text) => setEditing({ ...editing, text })}
                      onCancel={() => setEditing(undefined)}
                      onComment={async (text) => {
                        if (await canvas.comment(card, { ...editing, text })) setEditing(undefined);
                      }}
                    />
                  </div>
                )}
                {spanSlice && canSelect && (
                  <div className="mt-1 flex flex-wrap items-center gap-1">
                    <Button
                      size="xs"
                      variant="ghost-muted"
                      onClick={() => {
                        setEditing({
                          id: nextFileCommentId(),
                          sectionId,
                          // oxlint-disable-next-line t3code/no-untranslated-copy -- Source identification in the provider context.
                          sectionTitle: `Canvas ${card.kind} ${card.id}`,
                          filePath:
                            card.title?.trim() || (card.kind === "note" ? "Note" : "Response"),
                          rangeLabel: `§ ${index + 1}`,
                          startIndex: index,
                          endIndex: index,
                          text: "",
                          diff: spanSlice.selector.selectedText,
                          fenceLanguage: "markdown",
                        });
                        setActiveSpan(null);
                      }}
                    >
                      <T>Comment</T>
                    </Button>
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => {
                        canvas.selectSlice(spanSlice, true);
                        setActiveSpan(null);
                      }}
                    >
                      <PlusIcon />
                      <T>Add span</T>
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost-muted"
                      onClick={() => {
                        void canvas.pullSlices([spanSlice]);
                        setActiveSpan(null);
                      }}
                    >
                      <ArrowRightToLineIcon />
                      <T>Pull span</T>
                    </Button>
                  </div>
                )}
              </div>
              {canSelect && (
                <div className="flex shrink-0 items-center opacity-0 focus-within:opacity-100 group-hover/canvas-block:opacity-100">
                  <Button
                    size="icon-xs"
                    variant="ghost-muted"
                    aria-label={gt`Pull block`}
                    onClick={() => void canvas.pullSlices([blockSlice])}
                  >
                    <ArrowRightToLineIcon />
                  </Button>
                  {section && !sectionLocked && (
                    <Button
                      size="icon-xs"
                      variant="ghost-muted"
                      aria-label={gt`Pull section`}
                      onClick={() => void canvas.pullSlices([slice])}
                    >
                      <ListTreeIcon />
                    </Button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {unpulledCount > 0 && (
        <div className="border-t border-border px-3 py-1">
          <Button
            size="xs"
            variant="ghost-muted"
            aria-expanded={!hideUnpulled}
            onClick={() => setHideUnpulled(!hideUnpulled)}
          >
            {hideUnpulled
              ? unpulledCount === 1
                ? gt`+1 unpulled section`
                : gt`+${{ count: unpulledCount }} unpulled sections`
              : unpulledCount === 1
                ? gt`Hide 1 unpulled block`
                : gt`Hide ${{ count: unpulledCount }} unpulled blocks`}
          </Button>
        </div>
      )}
    </>
  );
}
