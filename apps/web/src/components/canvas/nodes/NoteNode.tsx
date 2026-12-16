import type { NodeProps } from "@xyflow/react";
import { T, useGT } from "gt-react";
import { StickyNoteIcon } from "lucide-react";
import { memo, useState } from "react";

import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { cn } from "~/lib/utils";

import { useCanvas, type FlowCanvasNode } from "../canvasContext";
import { CanvasTitleInput } from "../CanvasTitleInput";
import { wholeCard } from "../canvasGraph";
import { CanvasCard } from "./CanvasCard";
import { CanvasMarkdown } from "./CanvasMarkdown";

export const NoteNode = memo(function NoteNode({
  data: { card, autoEdit, hasHeight },
  selected,
}: NodeProps<FlowCanvasNode>) {
  const gt = useGT();
  const canvas = useCanvas();
  const [localDraft, setDraft] = useState<string | null>();
  const markdown = card.markdown ?? "";
  const draft = localDraft === undefined && autoEdit && !markdown && !card.title ? "" : localDraft;
  const [saving, setSaving] = useState(false);
  const title = card.title || gt`Untitled note`;
  const editing = canvas.canEdit && draft != null;
  const hasSelection = canvas.selectedSlices.some(({ nodeId }) => nodeId === card.id);
  const hasSlices =
    hasSelection ||
    canvas.outgoingContextById
      .get(card.id)
      ?.some(({ selector }) => selector?.kind === "markdown_blocks");

  const save = async () => {
    if (draft == null || saving) return;
    if (draft === markdown) {
      setDraft(null);
      return;
    }
    setSaving(true);
    const saved = await canvas.saveNote(card.id, { markdown: draft });
    setSaving(false);
    if (saved) setDraft(null);
  };

  return (
    <CanvasCard
      copyText={[card.title, draft ?? markdown].filter(Boolean).join("\n\n")}
      label={
        <span className="flex items-center gap-1.5">
          <StickyNoteIcon className="size-3.5 shrink-0 text-muted-foreground" />
          {canvas.canEdit ? (
            <CanvasTitleInput
              title={card.title ?? ""}
              label={gt`Note title`}
              placeholder={gt`Untitled note`}
              onSave={(title) => canvas.saveNote(card.id, { title })}
            />
          ) : (
            <SharedTooltipTrigger render={<span className="truncate" />} label={title}>
              {title}
            </SharedTooltipTrigger>
          )}
        </span>
      }
      nodeId={card.id}
      kind="note"
      selected={selected || hasSelection}
      explicitHeight={hasHeight}
      contextSource
      onPull={
        !editing && canvas.canEdit
          ? () => void canvas.pullSlices([{ nodeId: card.id, selector: wholeCard, label: title }])
          : undefined
      }
    >
      {editing ? (
        <div
          className={cn(
            // oxlint-disable-next-line shadcn/no-unknown-classes -- React Flow leaves note editing to the card.
            "nodrag nopan flex flex-col overflow-auto py-3.5 pr-3.5 pl-9.5",
            hasHeight ? "min-h-0 flex-1" : "max-h-128",
          )}
        >
          <textarea
            autoFocus
            rows={1}
            className="field-sizing-content min-h-6 w-full grow resize-none bg-transparent text-sm outline-none"
            aria-label={gt`Note text`}
            placeholder={gt`Write or paste Markdown…`}
            value={draft}
            readOnly={saving}
            onChange={(event) => setDraft(event.currentTarget.value)}
            onBlur={() => void save()}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Escape") {
                event.stopPropagation();
                setDraft(null);
              } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                event.currentTarget.blur();
              }
            }}
          />
          {hasSlices && draft !== markdown && (
            <p role="status" className="text-xs text-muted-foreground">
              <T>
                Saving removes this note’s slices. Select them again after saving. Whole-note wires
                stay connected.
              </T>
            </p>
          )}
        </div>
      ) : (
        <CanvasMarkdown
          card={card}
          hasHeight={hasHeight}
          onEdit={canvas.canEdit ? () => setDraft(markdown) : undefined}
        />
      )}
    </CanvasCard>
  );
});
