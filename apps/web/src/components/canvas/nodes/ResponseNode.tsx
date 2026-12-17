import {
  liveThoughtLine,
  resolveWorkEntryToolPresentation,
} from "@t3tools/client-runtime/work-log/presentation";
import { buildThreadFeed } from "@t3tools/client-runtime/work-log/thread-feed";
import type { CanvasNode } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { formatWorkingTimerNow } from "~/components/chat/TimelineWorkGroupRows.logic";
import { ToolActivityIconView } from "~/components/chat/TimelineToolActivityIcon";
import { tickTextContent } from "~/lib/tickTextContent";
import { useEnvironmentThread } from "~/state/threads";
import { CanvasPanelButtons } from "../CanvasPanelButtons";
import type { NodeProps } from "@xyflow/react";
import { T, useGT, useMessages } from "gt-react";
import { PlusIcon, SquareIcon } from "lucide-react";
import { memo } from "react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";

import { useCanvas, type FlowCanvasNode } from "../canvasContext";
import { wholeCard } from "../canvasGraph";
import { CanvasCard } from "./CanvasCard";
import { CanvasMarkdown } from "./CanvasMarkdown";
import { TuckedPromptChips } from "./TuckedPromptChips";

const RUNNING_TOOL_ICONS = {
  command_execution: "terminal",
  file_change: "square-pen",
  file_search: "search",
  web_search: "globe",
  dynamic_tool: "wrench",
  subagent: "bot",
  reasoning: "brain",
} as const;

function RunningLabel({ card, stopping }: { card: CanvasNode; stopping: boolean }) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId } = useCanvas();
  const thread = useEnvironmentThread(environmentId, card.backingThreadId ?? null);
  const projection = thread.data._tag === "Some" ? thread.data.value : undefined;
  const runId = card.latestRunId;
  const startedAt = projection?.runs.find((run) => run.id === runId)?.startedAt;
  const start = startedAt ? DateTime.formatIso(startedAt) : card.createdAt;
  const activities =
    projection && runId
      ? buildThreadFeed(
          projection.visibleTurnItems.filter(
            ({ item }) => item.runId === runId && item.type !== "assistant_message",
          ),
          { resolve: m, attempts: projection.attempts, nodes: projection.nodes },
        ).flatMap((entry) => (entry.type === "activity-group" ? entry.activities : []))
      : [];
  const activity =
    activities.findLast((entry) => entry.lifecycleStatus === "inProgress") ?? activities.at(-1);
  const kind = activity?.projectedItem.item.type as keyof typeof RUNNING_TOOL_ICONS | undefined;
  const reasoning = activity?.workEntry.itemType === "reasoning";
  const presentation =
    activity && !reasoning
      ? resolveWorkEntryToolPresentation(activity.workEntry, undefined, m)
      : null;
  const title = activity
    ? reasoning
      ? liveThoughtLine(activity.workEntry.detail ?? "") || activity.summary
      : (presentation?.displayName ?? activity.summary)
    : undefined;
  const detail = !reasoning ? activity?.detail?.trim().split(/\r?\n/, 1)[0]?.trim() : undefined;
  const summary = title && detail && detail !== title ? `${title} · ${detail}` : title;
  return (
    <>
      <span className="flex min-w-0 items-center gap-2">
        <span className="truncate text-card-foreground/80">{card.title ?? <T>Response</T>}</span>
        <span
          role="status"
          aria-label={stopping ? gt`Stopping response` : gt`Streaming response`}
          className="inline-flex shrink-0 items-center gap-1.5 font-normal text-info-foreground/80"
        >
          <Spinner size="xs" aria-hidden="true" role="presentation" />
          {stopping ? <T>Stopping…</T> : <T>Running</T>}
          <span
            className="tabular-nums"
            ref={tickTextContent(() => formatWorkingTimerNow(start, environmentId, m), true)}
          />
        </span>
      </span>

      {summary && (
        <span className="flex items-center gap-1.5 text-xs font-normal text-muted-foreground">
          <ToolActivityIconView
            icon={undefined}
            fallbackName={(kind && RUNNING_TOOL_ICONS[kind]) ?? (reasoning ? "brain" : "wrench")}
            className="size-3 shrink-0"
            muted
          />
          <span className="truncate">{summary}</span>
        </span>
      )}
    </>
  );
}

export const ResponseNode = memo(function ResponseNode({
  data: { card, hasHeight },
  selected,
}: NodeProps<FlowCanvasNode>) {
  const gt = useGT();
  const canvas = useCanvas();
  const running = card.runStatus === "running";
  const interrupted = card.runStatus === "interrupted";
  const stopping = canvas.cancellingNodes.has(card.id);
  const slice = { nodeId: card.id, selector: wholeCard, label: card.title ?? gt`Whole card` };
  const showContinue =
    canvas.canEdit && card.runStatus === "completed" && !canvas.outgoingContextById.has(card.id);
  const hasSelection = canvas.selectedSlices.some(({ nodeId }) => nodeId === card.id);

  return (
    <CanvasCard
      copyText={card.markdown}
      label={
        running ? <RunningLabel card={card} stopping={stopping} /> : (card.title ?? <T>Response</T>)
      }
      nodeId={card.id}
      kind="response"
      selected={selected || hasSelection}
      running={running}
      explicitHeight={hasHeight}
      input
      contextSource
      changesInput
      onPull={!running && canvas.canEdit ? () => void canvas.pullSlices([slice]) : undefined}
      actions={
        running ? (
          canvas.canCancelRun && (
            <Button
              size="xs"
              variant="ghost-destructive"
              disabled={stopping}
              onClick={() => void canvas.cancelRun(card.id)}
            >
              {stopping ? <Spinner size="xs" /> : <SquareIcon className="size-2.5 fill-current" />}
              {stopping ? <T>Stopping…</T> : <T>Stop</T>}
            </Button>
          )
        ) : (
          <>
            <CanvasPanelButtons card={card} />
            {interrupted && (
              <Badge variant="secondary">
                <T>Stopped</T>
              </Badge>
            )}
          </>
        )
      }
    >
      <CanvasMarkdown card={card} hasHeight={hasHeight} />
      <TuckedPromptChips nodeId={card.id} />
      {showContinue && (
        <div
          // oxlint-disable-next-line shadcn/no-unknown-classes -- Keep React Flow gestures off the follow-up button.
          className="nodrag nopan absolute top-full left-1/2 flex -translate-x-1/2 flex-col items-center"
        >
          <span className="h-5 w-px bg-muted-foreground" />
          <Button variant="outline" onClick={() => void canvas.pullSlices([slice], "continue")}>
            <PlusIcon className="text-primary" />
            <T>Continue</T>
          </Button>
        </div>
      )}
    </CanvasCard>
  );
});
