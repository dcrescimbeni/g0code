import type { CanvasEdge } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { XIcon } from "lucide-react";
import ChatMarkdown from "~/components/ChatMarkdown";
import { Button } from "~/components/ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "~/components/ui/popover";
import {
  blockHighlightHandlers,
  resolveCanvasBlocks,
  useCanvas,
  useCanvasSelectorLabel,
} from "../canvasContext";

export function CanvasSelectorPreview({ edge }: { edge: CanvasEdge }) {
  const canvas = useCanvas();
  const gt = useGT();
  const selectorLabel = useCanvasSelectorLabel();
  const source = canvas.nodesById.get(edge.sourceNodeId);
  const selector = edge.selector;
  const resolved =
    selector?.kind === "markdown_blocks" ? resolveCanvasBlocks(selector, source) : undefined;
  const patch = selector?.kind === "diff_lines" ? selector.patchExcerpt : undefined;
  const label = selectorLabel(selector, source, resolved);
  if (!resolved?.markdown && !patch) return <span className="truncate">{label}</span>;
  const title =
    source?.title ||
    (resolved
      ? resolved.section
        ? label
        : resolved.index >= 0
          ? gt`Block ${{ number: resolved.index + 1 }}`
          : label
      : label);
  return (
    <Popover>
      <PopoverTrigger
        {...blockHighlightHandlers(
          canvas.setHighlightedBlocks,
          resolved ? { nodeId: edge.sourceNodeId, blockIds: resolved.blockIds } : null,
        )}
        onClick={(event) => event.stopPropagation()}
        className="block min-w-0 max-w-full"
      >
        <span className="block cursor-pointer truncate text-left hover:underline">{label}</span>
      </PopoverTrigger>
      <PopoverPopup
        width="lg"
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        <PopoverTitle>{title}</PopoverTitle>
        <div className="mt-2 max-h-72 overflow-auto text-sm">
          {patch ? (
            <pre className="text-xs">{patch}</pre>
          ) : (
            <ChatMarkdown
              text={resolved?.markdown ?? ""}
              cwd={canvas.cwd}
              environmentId={canvas.environmentId}
              onOpenFile={canvas.openWorkspaceFile}
            />
          )}
        </div>
      </PopoverPopup>
    </Popover>
  );
}

export function CanvasContextPills({
  edges,
  editable = false,
}: {
  edges: readonly CanvasEdge[];
  editable?: boolean;
}) {
  const canvas = useCanvas();
  const gt = useGT();
  if (!edges.length) return null;
  return (
    <ul className="flex shrink-0 flex-wrap gap-1">
      {edges.map((edge) => {
        const source = canvas.nodesById.get(edge.sourceNodeId);
        return (
          <li
            key={edge.id}
            className="flex max-w-full items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-xs"
          >
            <CanvasSelectorPreview edge={edge} />
            {source?.kind === "note" && edge.selector?.kind === "markdown_blocks" && (
              <span className="max-w-1/2 truncate border-l border-border pl-1 text-muted-foreground">
                {source.title || gt`Untitled note`}
              </span>
            )}
            {canvas.canEdit && editable && (
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`Remove context wire`}
                onClick={() => canvas.deleteEdge(edge)}
              >
                <XIcon />
              </Button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
