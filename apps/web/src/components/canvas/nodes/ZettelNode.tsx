import { splitFilePathPosition } from "@t3tools/shared/fileLinks";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { NodeProps } from "@xyflow/react";
import { Plural, T, Var, useGT } from "gt-react";
import { GripVerticalIcon, Maximize2Icon } from "lucide-react";
import { memo, useState, type MouseEvent } from "react";

import ChatMarkdown from "~/components/ChatMarkdown";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { cn } from "~/lib/utils";

import { useCanvas, type FlowCanvasNode } from "../canvasContext";
import { wholeCard } from "../canvasGraph";
import { CanvasCard } from "./CanvasCard";

export const ZettelNode = memo(function ZettelNode({
  data: { card, hasHeight },
  selected,
}: NodeProps<FlowCanvasNode>) {
  const canvas = useCanvas();
  const gt = useGT();
  const [draft, setDraft] = useState<string>();
  const [expanding, setExpanding] = useState(false);
  const count = card.zettelChildNodeIds?.length ?? 0;
  const title = card.title ?? gt`Zettel`;

  const expand = async () => {
    if (expanding || !canvas.canExpandZettel) return;
    setExpanding(true);
    await canvas.expandZettel(card.id);
    setExpanding(false);
  };

  const expandOnDoubleClick = (event: MouseEvent) => {
    if (
      event.target instanceof Element &&
      event.target.closest("input, button, a, .react-flow__resize-control")
    )
      return;
    void expand();
  };

  return (
    <div className={cn(hasHeight && "h-full")} onDoubleClick={expandOnDoubleClick}>
      <CanvasCard
        copyText={[draft ?? title, card.zettelSummary, card.zettelReferencedFiles?.join("\n")]
          .filter(Boolean)
          .join("\n\n")}
        label={
          canvas.canEdit ? (
            <div className="flex items-center gap-1">
              <GripVerticalIcon
                aria-hidden
                className="size-4 shrink-0 cursor-grab text-muted-foreground"
              />
              <div
                // oxlint-disable-next-line shadcn/no-unknown-classes -- React Flow leaves pointer gestures on the title field to the editor.
                className="nodrag nopan min-w-0 flex-1"
              >
                <Input
                  size="compact"
                  aria-label={gt`Zettel title`}
                  value={draft ?? title}
                  onChange={(event) => setDraft(event.currentTarget.value)}
                  onBlur={() => {
                    if (!draft?.trim() || draft.trim() === title) {
                      setDraft(undefined);
                      return;
                    }
                    void canvas.renameZettel(card.id, draft).then((saved) => {
                      if (saved) setDraft((current) => (current === draft ? undefined : current));
                    });
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.nativeEvent.isComposing)
                      event.currentTarget.blur();
                    if (event.key === "Escape") setDraft(undefined);
                  }}
                />
              </div>
            </div>
          ) : (
            title
          )
        }
        nodeId={card.id}
        kind="zettel"
        selected={selected}
        explicitHeight={hasHeight}
        contextSource
        onPull={
          canvas.canEdit
            ? () => void canvas.pullSlices([{ nodeId: card.id, selector: wholeCard, label: title }])
            : undefined
        }
        actions={
          <>
            <Badge variant="secondary">
              <T>
                <Plural
                  n={count}
                  one={
                    <>
                      <Var>{count}</Var> card
                    </>
                  }
                >
                  <Var>{count}</Var> cards
                </Plural>
              </T>
            </Badge>
            {canvas.canExpandZettel && (
              <Button
                size="xs"
                variant="ghost-muted"
                disabled={expanding}
                onClick={() => void expand()}
              >
                <Maximize2Icon />
                <T>Expand</T>
              </Button>
            )}
          </>
        }
      >
        <div
          className={cn(
            // oxlint-disable-next-line shadcn/no-unknown-classes -- React Flow leaves text selection to the card.
            "nodrag nopan space-y-3 overflow-auto p-3",
            hasHeight ? "min-h-0 flex-1" : "max-h-96",
          )}
        >
          {card.zettelSummary && (
            <div className="text-sm">
              <ChatMarkdown
                onOpenFile={canvas.openWorkspaceFile}
                text={card.zettelSummary}
                cwd={canvas.cwd}
                threadRef={
                  card.backingThreadId
                    ? scopeThreadRef(canvas.environmentId, card.backingThreadId)
                    : undefined
                }
                environmentId={canvas.environmentId}
              />
            </div>
          )}
          {!!card.zettelReferencedFiles?.length && (
            <ul className="flex flex-wrap gap-1">
              {card.zettelReferencedFiles.map((path) => (
                <li key={path} className="max-w-full">
                  <Button
                    size="xs"
                    variant="secondary"
                    className="max-w-full"
                    onClick={() => canvas.openWorkspaceFile(splitFilePathPosition(path))}
                  >
                    <span className="truncate font-mono">{path}</span>
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </CanvasCard>
    </div>
  );
});
