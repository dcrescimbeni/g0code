import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { DiffCommentAnnotation } from "~/components/diffs/DiffCommentAnnotation";
import { nextFileCommentId } from "~/components/files/fileCommentAnnotations";
import type { ReviewCommentContext } from "~/reviewCommentContext";
import type { CanvasNode } from "@t3tools/contracts";
import { expandSectionBlockIds, parsePerforatedMarkdown } from "@t3tools/shared/canvasMarkdown";
import { T, useGT } from "gt-react";
import { ArrowRightToLineIcon, CheckIcon, GripVerticalIcon } from "lucide-react";
import { useState } from "react";

import ChatMarkdown from "~/components/ChatMarkdown";
import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { cn } from "~/lib/utils";

import { canvasSliceKey, useCanvas } from "../canvasContext";
import { CANVAS_SLICE_DRAG_TYPE, type CanvasSlice } from "../canvasGraph";

export function CanvasMarkdown({ card, hasHeight }: { card: CanvasNode; hasHeight: boolean }) {
  const gt = useGT();
  const canvas = useCanvas();
  const [editing, setEditing] = useState<ReviewCommentContext>();
  const comments = canvas.commentsFor(card);
  const [restoringCode, setRestoringCode] = useState(false);
  const [hovered, setHovered] = useState<readonly string[]>([]);
  const [activeSelection, setActiveSelection] = useState<{
    blockId: string;
    selectedText: string;
    body: string | undefined;
  } | null>(null);
  const running = card.kind === "response" && card.runStatus === "running";
  const blocks = card.parsedBlocks ?? parsePerforatedMarkdown(card.markdown ?? "");
  const slices = canvas.selectedSlices.filter(({ nodeId }) => nodeId === card.id);
  const selectedBlockIds = new Set(
    slices.flatMap(({ selector }) =>
      selector.kind === "whole_card"
        ? blocks.map(({ blockId }) => blockId)
        : selector.kind === "markdown_blocks"
          ? selector.blockIds.flatMap((id) => {
              const expanded = expandSectionBlockIds(blocks, id);
              return expanded.length ? expanded : [id];
            })
          : [],
    ),
  );

  const captureSelection = (element: HTMLElement, blockId: string) => {
    const selection = element.ownerDocument.getSelection();
    const selectedText = selection?.toString().trim();
    if (
      !selection?.anchorNode ||
      !selection.focusNode ||
      !selectedText ||
      !element.contains(selection.anchorNode) ||
      !element.contains(selection.focusNode)
    ) {
      setActiveSelection(null);
      return;
    }
    setActiveSelection({ blockId, selectedText, body: card.markdown });
  };

  return (
    <div
      className={cn(
        // oxlint-disable-next-line shadcn/no-unknown-classes -- React Flow leaves text selection to the card.
        "nodrag nopan overflow-auto rounded-b-xl px-2 py-2.5",
        hasHeight ? "min-h-0 flex-1" : "max-h-128",
        running && "opacity-75",
      )}
    >
      {card.kind === "response" && card.runError && (
        <p className="px-2 pb-2 text-sm text-destructive" role="alert">
          {card.runError === "image_generation_failed"
            ? gt`Could not add the generated image. Check the response or try another model.`
            : card.runError}
        </p>
      )}
      {blocks.length === 0 && !card.runError && (
        <p className="p-2 text-sm text-muted-foreground">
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
        const locked = running && index === blocks.length - 1;
        const section = block.type === "heading";
        const sectionIds = section ? expandSectionBlockIds(blocks, block.blockId) : [];
        const label = section
          ? block.markdown.replace(/^#+\s+/, "").trim()
          : gt`Block ${{ number: index + 1 }}`;
        const slice: CanvasSlice = {
          nodeId: card.id,
          selector: { kind: "markdown_blocks", blockIds: [block.blockId] },
          label,
        };
        const pressed = slices.some((value) => canvasSliceKey(value) === canvasSliceKey(slice));
        const covered = selectedBlockIds.has(block.blockId);
        const selectedText =
          activeSelection?.blockId === block.blockId && activeSelection.body === card.markdown
            ? activeSelection.selectedText
            : null;
        const sectionLocked = running && sectionIds.includes(blocks.at(-1)?.blockId ?? "");
        const canSelect = canvas.canEdit && !locked;
        const canSelectSlice = canSelect && !sectionLocked;
        const selectLabel = section
          ? gt`Select section ${{ label }}`
          : gt`Select block ${{ number: index + 1 }}`;
        const pullLabel = section ? gt`Pull section` : gt`Pull block`;
        const sectionHighlight = section
          ? {
              onMouseEnter: () => setHovered(sectionIds),
              onMouseLeave: () => setHovered([]),
              onFocus: () => setHovered(sectionIds),
              onBlur: () => setHovered([]),
            }
          : undefined;

        return (
          <div
            key={block.blockId}
            data-brief-block={block.blockId}
            data-highlighted={
              saved.length > 0 || covered || hovered.includes(block.blockId) || undefined
            }
            className={cn(
              "group/canvas-block flex items-start gap-1.5 rounded-lg py-1 pr-1.5 pl-1 transition-colors hover:bg-accent/35 data-highlighted:bg-accent/65",
              section && index > 0 && "mt-2",
            )}
          >
            <div className="mt-0.5 flex shrink-0 items-center" {...sectionHighlight}>
              <SharedTooltipTrigger
                label={selectLabel}
                render={
                  <button
                    type="button"
                    aria-label={selectLabel}
                    aria-pressed={pressed}
                    disabled={!canSelectSlice}
                    draggable={canSelectSlice}
                    onDragStart={(event) => {
                      event.dataTransfer.setData(CANVAS_SLICE_DRAG_TYPE, canvasSliceKey(slice));
                      event.dataTransfer.effectAllowed = "copy";
                      if (!pressed) {
                        canvas.selectSlice(slice, false);
                      }
                    }}
                    onClick={() => canvas.selectSlice(slice, true)}
                    className="flex size-5 cursor-pointer items-center justify-center rounded-sm text-muted-foreground opacity-0 transition-opacity group-hover/canvas-block:opacity-100 hover:bg-accent hover:text-accent-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default disabled:opacity-0 aria-pressed:bg-primary/15 aria-pressed:text-primary aria-pressed:opacity-100"
                  />
                }
              >
                {pressed ? (
                  <CheckIcon className="size-3.5" />
                ) : (
                  <GripVerticalIcon className="size-3.5" />
                )}
              </SharedTooltipTrigger>
            </div>
            <div className="min-w-0 flex-1">
              {card.kind === "response" &&
                block.type === "code" &&
                !!block.codeVersions?.length && (
                  <div className="mb-1 flex flex-wrap items-center gap-1">
                    {block.codeVersions.map(({ version }) => {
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
                  </div>
                )}
              <div
                className="select-text text-sm"
                onMouseUp={(event) => captureSelection(event.currentTarget, block.blockId)}
                onKeyUp={(event) => captureSelection(event.currentTarget, block.blockId)}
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
              {selectedText && canSelect && (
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
                        diff: selectedText,
                        fenceLanguage: "markdown",
                      });
                      setActiveSelection(null);
                    }}
                  >
                    <T>Comment</T>
                  </Button>
                </div>
              )}
            </div>
            {canSelectSlice && (
              <div
                className="flex shrink-0 items-center opacity-0 transition-opacity focus-within:opacity-100 group-hover/canvas-block:opacity-100"
                {...sectionHighlight}
              >
                <SharedTooltipTrigger
                  label={pullLabel}
                  render={
                    <Button
                      size="icon-xs"
                      variant="ghost-muted"
                      aria-label={pullLabel}
                      onClick={() => void canvas.pullSlices([slice])}
                    />
                  }
                >
                  <ArrowRightToLineIcon />
                </SharedTooltipTrigger>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
