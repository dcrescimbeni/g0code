import type { ModelSelection } from "@t3tools/contracts";
import { createModelSelection } from "@t3tools/shared/model";
import type { NodeProps } from "@xyflow/react";
import { T, useGT } from "gt-react";
import { PlayIcon, XIcon } from "lucide-react";
import { memo, useState } from "react";

import { ProviderModelPicker } from "~/components/chat/ProviderModelPicker";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Textarea } from "~/components/ui/textarea";
import { cn } from "~/lib/utils";
import { useEnvironmentThread } from "~/state/threads";

import { useCanvas, useCanvasSelectorLabel, type FlowCanvasNode } from "../canvasContext";
import { canResumeCanvasThread, hotResumeSource } from "../canvasGraph";
import { CanvasCard } from "./CanvasCard";

export const PromptNode = memo(function PromptNode({
  data: { card },
  selected,
  height,
}: NodeProps<FlowCanvasNode>) {
  const gt = useGT();
  const canvas = useCanvas();
  const selectorLabel = useCanvasSelectorLabel();
  const [draft, setDraft] = useState<string>();
  const [model, setModel] = useState<ModelSelection>();
  const [dispatching, setDispatching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const prompt = draft ?? card.promptText ?? "";
  const selection = model ?? card.modelSelection ?? canvas.defaultModelSelection;
  const hasHeight = height !== undefined;
  const incoming = canvas.incomingById.get(card.id) ?? [];
  const source = hotResumeSource(incoming, canvas.nodesById);
  const backing = useEnvironmentThread(canvas.environmentId, source?.backingThreadId ?? null);
  const resume = canResumeCanvasThread(
    source,
    backing.data._tag === "Some" ? backing.data.value : undefined,
    canvas.projectId,
  );
  const running = dispatching || canvas.runningNodes.has(card.id);
  const change = canvas.changesBySource
    .get(card.id)
    ?.findLast(
      (edge) =>
        edge.toolSummary?.status === "completed" &&
        !canvas.nodesById.get(edge.targetNodeId)?.collapsed,
    );
  const ready = !running && canvas.canRun && !!selection && !!prompt.trim();

  const commitModel = (next: ModelSelection) => {
    setModel(next);
    void canvas.savePrompt(card.id, { modelSelection: next, promptText: prompt }).then((saved) => {
      if (saved) setModel((current) => (current === next ? undefined : current));
    });
  };

  const run = async () => {
    if (!ready || !selection) return;
    setDispatching(true);
    setError(null);
    setError(await canvas.runPrompt(card.id, prompt, selection));
    setDispatching(false);
  };

  return (
    <CanvasCard
      label={
        <Badge variant="outline">
          <T>Prompt</T>
        </Badge>
      }
      actions={
        <Badge variant={resume ? "default" : "secondary"}>
          {source &&
          (backing.status === "empty" ||
            backing.status === "cached" ||
            backing.status === "synchronizing")
            ? gt`Checking context…`
            : resume
              ? gt`Resume Hot`
              : gt`Fresh Scoped`}
        </Badge>
      }
      nodeId={card.id}
      kind="prompt"
      selected={selected}
      explicitHeight={hasHeight}
      input
      changesOutput
    >
      <div
        className={cn(
          // oxlint-disable-next-line shadcn/no-unknown-classes -- React Flow uses these classes to keep editing gestures inside the card.
          "nodrag nopan space-y-3 p-3",
          hasHeight && "flex min-h-0 flex-1 flex-col",
        )}
      >
        {incoming.length > 0 && (
          <ul className="flex shrink-0 flex-wrap gap-1">
            {incoming.map((edge) => (
              <li
                key={edge.id}
                className="flex max-w-full items-center gap-1 rounded-md bg-muted px-2 text-xs"
              >
                <span className="truncate">
                  {selectorLabel(edge.selector, canvas.nodesById.get(edge.sourceNodeId))}
                </span>
                {canvas.canEdit && (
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
            ))}
          </ul>
        )}
        <div
          // oxlint-disable-next-line shadcn/no-unknown-classes -- React Flow keeps wheel events in the prompt editor.
          className={cn("nowheel", hasHeight && "min-h-0 flex-1 overflow-auto")}
        >
          <Textarea
            size="sm"
            rows={2}
            aria-label={gt`Prompt text`}
            placeholder={gt`What should the agent do?`}
            value={prompt}
            readOnly={!canvas.canEdit}
            disabled={running}
            onChange={(event) => setDraft(event.currentTarget.value)}
            onBlur={() => {
              if (!running && draft !== undefined && draft !== (card.promptText ?? "")) {
                canvas.savePrompt(card.id, { promptText: draft });
              }
            }}
            onKeyDown={(event) => {
              if (
                event.key !== "Enter" ||
                !(event.metaKey || event.ctrlKey) ||
                event.nativeEvent.isComposing
              )
                return;
              event.preventDefault();
              void run();
            }}
          />
        </div>
        <footer className="flex shrink-0 items-center justify-between gap-2">
          {selection ? (
            <ProviderModelPicker
              environmentId={canvas.environmentId}
              workspaceCwd={canvas.cwd ?? null}
              activeInstanceId={selection.instanceId}
              model={selection.model}
              lockedProvider={null}
              instanceEntries={canvas.instanceEntries}
              modelOptionsByInstance={canvas.modelOptionsByInstance}
              disabled={running || !canvas.canEdit}
              compact
              onInstanceModelChange={(instanceId, selectedModel) => {
                const next =
                  selection.instanceId === instanceId && selection.model === selectedModel
                    ? selection
                    : createModelSelection(
                        instanceId,
                        selectedModel,
                        canvas.getRememberedModelOptions(instanceId, selectedModel),
                      );
                commitModel(next);
              }}
            />
          ) : (
            <span className="text-xs text-muted-foreground">
              <T>No model available</T>
            </span>
          )}
          <div className="flex items-center gap-1">
            {canvas.canEdit && !running && change && (
              <Button
                size="xs"
                variant="ghost-muted"
                onClick={() => void canvas.tuckPrompt(change)}
              >
                <T>Tuck</T>
              </Button>
            )}
            <Button size="sm" disabled={!ready} onClick={() => void run()}>
              <PlayIcon />
              {running ? gt`Running…` : gt`Run`}
            </Button>
          </div>
        </footer>
        {error || card.runError ? (
          <p role="alert" className="shrink-0 text-xs text-destructive">
            {error ?? card.runError}
          </p>
        ) : null}
      </div>
    </CanvasCard>
  );
});
