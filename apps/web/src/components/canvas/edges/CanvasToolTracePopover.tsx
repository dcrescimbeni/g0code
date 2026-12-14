import { resolveWorkEntryToolPresentation } from "@t3tools/client-runtime/work-log/presentation";
import { buildThreadFeed } from "@t3tools/client-runtime/work-log/thread-feed";
import type { CanvasArrowToolSummary, CanvasNodeId } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { PinIcon, SquareIcon, ZapIcon } from "lucide-react";
import { useEffect, useEffectEvent, useState, type ReactNode } from "react";

import { ToolActivityIconView } from "~/components/chat/TimelineToolActivityIcon";
import { Button } from "~/components/ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "~/components/ui/popover";
import { threadEnvironment, useEnvironmentThread } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";

import { useCanvas } from "../canvasContext";

const TOOL_KINDS = new Set([
  "command_execution",
  "file_change",
  "file_search",
  "web_search",
  "dynamic_tool",
  "subagent",
]);

const TOOL_ICONS = {
  command_execution: "terminal",
  file_change: "square-pen",
  file_search: "search",
  web_search: "globe",
  dynamic_tool: "wrench",
  subagent: "bot",
} as const;

export function CanvasToolSummary({ summary }: { summary: CanvasArrowToolSummary }) {
  return (
    <dl className="space-y-1 text-xs text-muted-foreground">
      {[
        { label: <T>Files read</T>, key: "read", entries: summary.filesRead },
        { label: <T>Files edited</T>, key: "edited", entries: summary.filesEdited },
        { label: <T>Commands</T>, key: "commands", entries: summary.commandsRun },
      ]
        .filter(({ entries }) => entries.length > 0)
        .map(({ label, key, entries }) => (
          <div key={key} className="flex items-baseline gap-2">
            <dt className="shrink-0 font-medium">{label}</dt>
            <dd className="min-w-0 max-h-16 overflow-auto wrap-anywhere">{entries.join(", ")}</dd>
          </div>
        ))}
    </dl>
  );
}

function ToolTrace({
  summary,
  targetNodeId,
}: {
  summary: CanvasArrowToolSummary;
  targetNodeId: CanvasNodeId;
}) {
  const m = useMessages();
  const canvas = useCanvas();
  const thread = useEnvironmentThread(canvas.environmentId, summary.threadId);
  const [pinned, setPinned] = useState<ReadonlySet<string>>(() => new Set());
  const [pinning, setPinning] = useState<string | null>(null);
  const projection = thread.data._tag === "Some" ? thread.data.value : undefined;
  const loadHistory = useAtomCommand(threadEnvironment.loadEarlierHistory, {
    reportFailure: false,
  });
  const [historyFailed, setHistoryFailed] = useState(false);
  const rows =
    projection?.visibleTurnItems.filter(({ item }) =>
      summary.runId
        ? item.runId === summary.runId
        : item.providerTurnId === summary.turnId || item.runId === summary.turnId,
    ) ?? [];
  const workAnchors = rows
    .filter(({ item }) => item.deferredWork)
    .map(({ sourceItemId }) => sourceItemId)
    .join("\n");
  const loadDeferredWork = useEffectEvent((anchors: string) => {
    void Promise.all(
      anchors.split("\n").map((workAnchorId) =>
        loadHistory({
          environmentId: canvas.environmentId,
          input: { threadId: summary.threadId, workAnchorId },
        }),
      ),
    ).then((results) =>
      setHistoryFailed(
        results.some((result) => result._tag === "Failure" || result.value._tag === "error"),
      ),
    );
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- retrieves tool entries deferred from the backing thread's bounded projection while the trace is open
  useEffect(() => {
    if (workAnchors) loadDeferredWork(workAnchors);
  }, [workAnchors]);
  const calls = buildThreadFeed(
    rows.filter(({ item }) => TOOL_KINDS.has(item.type)),
    {
      resolve: m,
      ...(projection ? { attempts: projection.attempts, nodes: projection.nodes } : {}),
    },
  ).flatMap((entry) => (entry.type === "activity-group" ? entry.activities : []));

  return (
    <div className="w-88 max-w-full space-y-3">
      <PopoverTitle>
        <T>Tool trace</T>
      </PopoverTitle>
      <CanvasToolSummary summary={summary} />
      {historyFailed && (
        <p className="text-xs text-destructive">
          <T>Could not load the full tool trace</T>
        </p>
      )}
      {calls.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {thread.status === "empty" ||
          thread.status === "synchronizing" ||
          (workAnchors && !historyFailed) ? (
            <T>Loading tool calls…</T>
          ) : (
            <T>No tool calls available</T>
          )}
        </p>
      ) : (
        <ol className="max-h-72 divide-y divide-border overflow-auto">
          {calls.map((call) => {
            const kind = call.projectedItem.item.type as keyof typeof TOOL_ICONS;
            const title =
              resolveWorkEntryToolPresentation(call.workEntry, undefined, m)?.displayName ??
              call.summary;
            return (
              <li key={call.id} className="flex items-start gap-2 py-2">
                <ToolActivityIconView
                  icon={undefined}
                  fallbackName={TOOL_ICONS[kind] ?? "wrench"}
                  className="mt-0.5 size-4 shrink-0"
                  muted
                />
                <div className="min-w-0 flex-1 text-xs">
                  <p className="font-medium wrap-anywhere">{title}</p>
                  {call.detail && (
                    <p className="line-clamp-2 text-muted-foreground wrap-anywhere">
                      {call.detail}
                    </p>
                  )}
                </div>
                {canvas.canEdit && (
                  <Button
                    size="xs"
                    variant="ghost-muted"
                    disabled={pinning !== null || pinned.has(call.id)}
                    onClick={async () => {
                      setPinning(call.id);
                      const detail = call.getCopyText();
                      const fence = "~".repeat(
                        Math.max(
                          2,
                          ...Array.from(detail.matchAll(/~+/g), ([match]) => match.length),
                        ) + 1,
                      );
                      const added = await canvas.pinTrace(
                        targetNodeId,
                        title,
                        `${fence}text\n${detail}\n${fence}`,
                      );
                      if (added) setPinned((current) => new Set([...current, call.id]));
                      setPinning(null);
                    }}
                  >
                    <PinIcon />
                    {pinned.has(call.id) ? <T>Pinned</T> : <T>Pin to canvas</T>}
                  </Button>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

export function CanvasToolTracePopover({
  summary,
  targetNodeId,
  triggerLabel,
}: {
  summary: CanvasArrowToolSummary;
  targetNodeId: CanvasNodeId;
  triggerLabel?: ReactNode;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const files = new Set([...summary.filesRead, ...summary.filesEdited]).size;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button size="xs" variant="outline" />}>
        {triggerLabel ??
          (summary.status === "running" ? (
            <>
              <span className="size-1.5 rounded-full bg-primary" aria-hidden />
              {gt`Running…`}
            </>
          ) : summary.status === "interrupted" ? (
            <>
              <SquareIcon className="size-2.5 fill-current" aria-hidden />
              {summary.totalCalls > 0
                ? gt`Stopped · ${{ steps: summary.totalCalls }} steps · ${{ files }} files`
                : gt`Stopped`}
            </>
          ) : (
            <>
              <ZapIcon aria-hidden />
              {gt`${{ steps: summary.totalCalls }} steps · ${{ files }} files`}
            </>
          ))}
      </PopoverTrigger>
      <PopoverPopup>
        {open && <ToolTrace summary={summary} targetNodeId={targetNodeId} />}
      </PopoverPopup>
    </Popover>
  );
}
