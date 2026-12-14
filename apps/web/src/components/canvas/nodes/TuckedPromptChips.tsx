import type { CanvasNodeId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { Undo2Icon } from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "~/components/ui/popover";

import { useCanvas } from "../canvasContext";
import { CanvasToolSummary, CanvasToolTracePopover } from "../edges/CanvasToolTracePopover";

export function TuckedPromptChips({ nodeId }: { nodeId: CanvasNodeId }) {
  const canvas = useCanvas();
  const gt = useGT();
  const [untucking, setUntucking] = useState<CanvasNodeId>();
  const prompts = canvas.tuckedPromptsById.get(nodeId);
  if (!prompts?.length) return null;
  const untuck = async (promptId: CanvasNodeId) => {
    setUntucking(promptId);
    await canvas.untuckPrompt(promptId);
    setUntucking(undefined);
  };
  return (
    <footer
      // oxlint-disable-next-line shadcn/no-unknown-classes -- Keep React Flow gestures off tucked prompt controls.
      className="nodrag nopan flex shrink-0 flex-wrap items-center gap-1.5 border-t border-border px-3 py-1.5"
    >
      {prompts.map((prompt) => {
        const edge = canvas.outputsBySource
          .get(prompt.id)
          ?.findLast(
            (entry) => entry.targetNodeId === nodeId && entry.toolSummary?.status === "completed",
          );
        const version = edge?.producedDiffVersion ?? edge?.producedCodeVersion;
        const summary = edge?.toolSummary;
        return (
          <div key={prompt.id} className="inline-flex items-center gap-0.5">
            <Popover>
              <PopoverTrigger
                aria-label={
                  version === undefined ? undefined : gt`Inspect tucked prompt for v${{ version }}`
                }
                render={<Button size="xs" variant="outline" />}
              >
                {version === undefined ? <T>Prompt</T> : gt`v${{ version }}`}
              </PopoverTrigger>
              <PopoverPopup width="md">
                <div className="space-y-3">
                  <PopoverTitle>
                    {prompt.imageAspectRatio ? <T>Image prompt</T> : <T>Refinement prompt</T>}
                  </PopoverTitle>
                  <p className="max-h-48 overflow-auto text-sm whitespace-pre-wrap wrap-anywhere">
                    {prompt.promptText}
                  </p>
                  {prompt.imageAspectRatio && (
                    <p className="text-xs text-muted-foreground">
                      {prompt.modelSelection?.model}
                      {prompt.imageAspectRatio !== "auto" && " · " + prompt.imageAspectRatio}
                    </p>
                  )}
                  {summary && <CanvasToolSummary summary={summary} />}
                  <div className="flex flex-wrap gap-1">
                    {summary && (
                      <CanvasToolTracePopover
                        summary={summary}
                        targetNodeId={nodeId}
                        triggerLabel={<T>Open full tool trace</T>}
                      />
                    )}
                    {canvas.canEdit && (
                      <Button
                        size="xs"
                        variant="ghost-muted"
                        disabled={untucking === prompt.id}
                        onClick={() => void untuck(prompt.id)}
                      >
                        <T>Untuck to canvas</T>
                      </Button>
                    )}
                  </div>
                </div>
              </PopoverPopup>
            </Popover>
            {canvas.canEdit && (
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`Untuck to canvas`}
                title={gt`Untuck to canvas`}
                disabled={untucking === prompt.id}
                onClick={() => void untuck(prompt.id)}
              >
                <Undo2Icon />
              </Button>
            )}
          </div>
        );
      })}
    </footer>
  );
}
