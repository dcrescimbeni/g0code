import type { NodeProps } from "@xyflow/react";
import { T, useGT } from "gt-react";
import { ArrowRightToLineIcon, PencilIcon, StickyNoteIcon } from "lucide-react";
import { memo, useState } from "react";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Textarea } from "~/components/ui/textarea";
import { cn } from "~/lib/utils";

import { useCanvas, type FlowCanvasNode } from "../canvasContext";
import { wholeCard } from "../canvasGraph";
import { CanvasCard } from "./CanvasCard";
import { CanvasMarkdown } from "./CanvasMarkdown";

export const NoteNode = memo(function NoteNode({
  data: { card, autoEdit, hasHeight },
  selected,
}: NodeProps<FlowCanvasNode>) {
  const gt = useGT();
  const canvas = useCanvas();
  const [localDraft, setDraft] = useState<{ title?: string; markdown?: string } | null>();
  const draft =
    localDraft === undefined && autoEdit && !card.markdown && !card.title ? {} : localDraft;
  const [saving, setSaving] = useState(false);
  const title = card.title || gt`Untitled note`;
  const editing = canvas.canEdit && draft != null;
  const hasSelection = canvas.selectedSlices.some(({ nodeId }) => nodeId === card.id);
  const hasSlices =
    hasSelection ||
    canvas.outgoingContextById
      .get(card.id)
      ?.some(
        ({ selector }) =>
          selector?.kind === "markdown_blocks" || selector?.kind === "markdown_span",
      );

  const save = async () => {
    if (!draft || saving) return;
    setSaving(true);
    const saved = await canvas.saveNote(card.id, draft);
    setSaving(false);
    if (saved) setDraft(null);
  };

  return (
    <CanvasCard
      copyText={[draft?.title ?? card.title, draft?.markdown ?? card.markdown]
        .filter(Boolean)
        .join("\n\n")}
      label={
        <span className="flex items-center gap-1.5">
          <StickyNoteIcon className="size-3.5 shrink-0 text-muted-foreground" />
          <SharedTooltipTrigger render={<span className="truncate" />} label={title}>
            {title}
          </SharedTooltipTrigger>
        </span>
      }
      nodeId={card.id}
      kind="note"
      selected={selected || hasSelection}
      explicitHeight={hasHeight}
      contextSource
      actions={
        editing ? (
          <>
            <Button
              size="xs"
              variant="ghost-muted"
              disabled={saving}
              onClick={() => setDraft(null)}
            >
              <T>Cancel</T>
            </Button>
            <Button size="xs" disabled={saving} onClick={() => void save()}>
              <T>Save</T>
            </Button>
          </>
        ) : (
          canvas.canEdit && (
            <>
              <SharedTooltipTrigger
                label={gt`Edit note`}
                render={
                  <Button
                    size="icon-xs"
                    variant="ghost-muted"
                    aria-label={gt`Edit note`}
                    onClick={() => setDraft({})}
                  />
                }
              >
                <PencilIcon />
              </SharedTooltipTrigger>
              <Button
                size="xs"
                variant="ghost-muted"
                onClick={() =>
                  void canvas.pullSlices([{ nodeId: card.id, selector: wholeCard, label: title }])
                }
              >
                <ArrowRightToLineIcon />
                <T>Pull into Prompt</T>
              </Button>
            </>
          )
        )
      }
    >
      {editing ? (
        <div
          className={cn(
            // oxlint-disable-next-line shadcn/no-unknown-classes -- React Flow leaves editing and scrolling to the note.
            "nodrag nopan nowheel space-y-2 overflow-auto p-3",
            hasHeight && "min-h-0 flex-1",
          )}
        >
          <Input
            size="compact"
            aria-label={gt`Note title`}
            placeholder={gt`Untitled note`}
            value={draft.title ?? card.title ?? ""}
            disabled={saving}
            onChange={(event) => setDraft({ ...draft, title: event.currentTarget.value })}
          />
          <Textarea
            autoFocus
            rows={6}
            aria-label={gt`Note text`}
            placeholder={gt`Write or paste Markdown…`}
            value={draft.markdown ?? card.markdown ?? ""}
            disabled={saving}
            onChange={(event) => setDraft({ ...draft, markdown: event.currentTarget.value })}
          />
          {hasSlices && draft.markdown !== undefined && draft.markdown !== card.markdown && (
            <p role="status" className="text-xs text-muted-foreground">
              <T>
                Saving removes this note’s slices. Select them again after saving. Whole-note wires
                stay connected.
              </T>
            </p>
          )}
        </div>
      ) : (
        <CanvasMarkdown card={card} hasHeight={hasHeight} />
      )}
    </CanvasCard>
  );
});
