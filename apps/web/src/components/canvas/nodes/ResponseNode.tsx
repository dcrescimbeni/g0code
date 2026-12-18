import { useAtomValue } from "@effect/atom-react";
import { derivePendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import { derivePendingApprovals, derivePendingUserInputs } from "~/session-logic";
import {
  liveThoughtLine,
  resolveWorkEntryToolPresentation,
} from "@t3tools/client-runtime/work-log/presentation";
import { buildThreadFeed } from "@t3tools/client-runtime/work-log/thread-feed";
import { threadCanSteer } from "@t3tools/client-runtime/state/thread-workflows";
import type { CanvasNode, OrchestrationV2ThreadProjection } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { formatWorkingTimerNow } from "~/components/chat/TimelineWorkGroupRows.logic";
import { ToolActivityIconView } from "~/components/chat/TimelineToolActivityIcon";
import { tickTextContent } from "~/lib/tickTextContent";
import { childThreadApprovalsAtom, useEnvironmentThread } from "~/state/threads";
import { CanvasPanelButtons } from "../CanvasPanelButtons";
import type { NodeProps } from "@xyflow/react";
import { T, useGT, useMessages } from "gt-react";
import { ArrowUpIcon, CornerDownRightIcon, PlusIcon, SquareIcon } from "lucide-react";
import { memo, useState } from "react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Spinner } from "~/components/ui/spinner";

import { useCanvas, type FlowCanvasNode } from "../canvasContext";
import { wholeCard } from "../canvasGraph";
import { CanvasCard } from "./CanvasCard";
import { CanvasMarkdown } from "./CanvasMarkdown";
import { CanvasPendingRequests } from "./CanvasPendingRequests";
import type { CanvasAttention } from "../canvasThreads";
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

type RunningResponseProps = {
  card: CanvasNode;
  stopping: boolean;
  projection: OrchestrationV2ThreadProjection | undefined;
};

function RunningLabel({
  card,
  stopping,
  projection,
  attention,
}: RunningResponseProps & {
  attention: CanvasAttention | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId } = useCanvas();
  if (attention && !stopping) {
    return (
      <span className="flex min-w-0 items-center gap-2">
        <span className="truncate">{card.title ?? <T>Response</T>}</span>
        <span role="status" className="shrink-0 text-warning-foreground">
          {attention === "approval" ? gt`Approval needed` : gt`Input needed`}
        </span>
      </span>
    );
  }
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

function SteerRun({
  card,
  stopping,
  projection,
  blocked,
}: RunningResponseProps & { blocked: boolean }) {
  const gt = useGT();
  const canvas = useCanvas();
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  if (blocked) return null;
  const run = projection?.runs.find((candidate) => candidate.id === card.latestRunId);
  const items =
    projection?.visibleTurnItems.filter(({ item }) => item.runId === card.latestRunId) ?? [];
  const steers = items.flatMap(({ item }) =>
    item.type === "user_message" &&
    (item.inputIntent === "steer" || item.inputIntent === "promoted_queued_to_steer")
      ? [item]
      : [],
  );
  const canSteerNow =
    !stopping &&
    projection &&
    run?.status === "running" &&
    run.activeAttemptId !== null &&
    projection.providerTurns.some(
      (turn) => turn.runAttemptId === run.activeAttemptId && turn.status === "running",
    ) &&
    threadCanSteer(projection, {
      activeRunId: run.id,
      compactCommandIsActive: items.some(
        ({ item }) =>
          item.type === "user_message" &&
          item.messageId === run.userMessageId &&
          item.attachments.length === 0 &&
          /^\/compact(?:\s|$)/i.test(item.text.trim()),
      ),
      compactionRunning: items.some(
        ({ item }) => item.type === "compaction" && item.status === "running",
      ),
    });
  const placeholder = stopping
    ? gt`Stopping…`
    : canSteerNow
      ? gt`Steer this run…`
      : !run || run.status === "preparing" || run.status === "starting"
        ? gt`Starting…`
        : gt`Steering unavailable`;
  const submit = async () => {
    const text = draft.trim();
    if (!canSteerNow || sending || !text) return;
    setSending(true);
    const steered = await canvas.steerRun(card.id, text);
    if (steered) setDraft("");
    setSending(false);
  };
  return (
    <div
      // oxlint-disable-next-line shadcn/no-unknown-classes -- React Flow leaves steering input to the card.
      className="nodrag nopan shrink-0 space-y-1.5 border-t px-3 py-2"
    >
      {steers.length > 0 && (
        <div className="max-h-16 space-y-1 overflow-auto text-xs text-muted-foreground">
          {steers.toReversed().map((item) => (
            <div key={item.id} className="flex items-start gap-1.5">
              <CornerDownRightIcon className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
              <span className="wrap-anywhere">{item.text}</span>
            </div>
          ))}
        </div>
      )}
      <div className="flex items-center gap-1.5">
        <Input
          size="compact"
          aria-label={gt`Steer message`}
          placeholder={placeholder}
          value={draft}
          disabled={!canSteerNow}
          readOnly={sending}
          onChange={(event) => setDraft(event.currentTarget.value)}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void submit();
            }
          }}
        />
        <Button
          size="icon-sm"
          aria-label={gt`Steer`}
          disabled={!canSteerNow || sending || !draft.trim()}
          onClick={() => void submit()}
        >
          {sending ? <Spinner size="xs" /> : <ArrowUpIcon />}
        </Button>
      </div>
    </div>
  );
}

export const ResponseNode = memo(function ResponseNode({
  data: { card, hasHeight },
  selected,
}: NodeProps<FlowCanvasNode>) {
  const gt = useGT();
  const canvas = useCanvas();
  const running = card.runStatus === "running";
  const threadRef =
    running && card.backingThreadId
      ? { environmentId: canvas.environmentId, threadId: card.backingThreadId }
      : null;
  const thread = useEnvironmentThread(canvas.environmentId, threadRef?.threadId ?? null);
  const projection = thread.data._tag === "Some" ? thread.data.value : undefined;
  const childApprovals = useAtomValue(childThreadApprovalsAtom(threadRef));
  const pending =
    projection && projection.thread.id === threadRef?.threadId
      ? derivePendingThreadRequests(projection)
      : null;
  const approvals = pending ? derivePendingApprovals(pending.approvals) : [];
  const prompt = pending ? derivePendingUserInputs(pending.userInputs)[0] : undefined;
  const attention =
    approvals.length || childApprovals.length ? "approval" : prompt ? "user_input" : null;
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
        running ? (
          <RunningLabel
            attention={attention}
            card={card}
            stopping={stopping}
            projection={projection}
          />
        ) : (
          (card.title ?? <T>Response</T>)
        )
      }
      nodeId={card.id}
      kind="response"
      selected={selected || hasSelection}
      running={running}
      attention={!!attention && !stopping}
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
      {threadRef && attention && !stopping && (
        <CanvasPendingRequests threadRef={threadRef} approvals={approvals} prompt={prompt} />
      )}
      {running && canvas.canSteerRun && (
        <SteerRun blocked={!!attention} card={card} stopping={stopping} projection={projection} />
      )}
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
