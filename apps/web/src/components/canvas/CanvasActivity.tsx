import { useAtomValue } from "@effect/atom-react";
import type { CanvasBoard } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { Spinner } from "~/components/ui/spinner";
import { cn } from "~/lib/utils";
import { canvasBoardsByEnvironment } from "~/state/canvas";
import { useConnectedEnvironmentIds } from "~/state/environments";
import { useUiStateStore } from "~/uiStateStore";
import {
  canvasBoardKey,
  canvasBoardTone,
  summarizeCanvasActivity,
  type CanvasTone,
} from "./canvasUnread";

export function useCanvasActivity(label: string, excludeBoardKey?: string) {
  const gt = useGT();
  const ids = useConnectedEnvironmentIds();
  const entries = useAtomValue(canvasBoardsByEnvironment(JSON.stringify(ids)));
  const seen = useUiStateStore((state) => state.canvasBoardSeenAtByKey);
  const {
    tone,
    attentionCount: waiting,
    runningRuns: running,
    unreadBoards: unread,
  } = summarizeCanvasActivity(entries, seen, excludeBoardKey ? { excludeBoardKey } : undefined);
  const tooltip =
    running && unread
      ? gt`${{ label }} · ${{ running }} running, ${{ unread }} unread`
      : running
        ? gt`${{ label }} · ${{ running }} running`
        : unread
          ? gt`${{ label }} · ${{ unread }} unread`
          : label;
  return { tone, tooltip: waiting ? gt`${{ tooltip }} · ${{ waiting }} waiting on you` : tooltip };
}

export function CanvasActivityDot({ tone, className }: { tone: CanvasTone; className?: string }) {
  if (!tone) return null;
  return (
    <span
      aria-hidden
      className={cn(
        "size-2 shrink-0 rounded-full",
        tone === "warning"
          ? "bg-warning"
          : tone === "info"
            ? "bg-info"
            : tone === "destructive"
              ? "bg-destructive"
              : "bg-success",
        className,
      )}
    />
  );
}

export function CanvasBoardIndicator({
  environmentId,
  board,
}: {
  environmentId: string;
  board: CanvasBoard;
}) {
  const gt = useGT();
  const key = canvasBoardKey(environmentId, board.id);
  const seenAt = useUiStateStore((state) => state.canvasBoardSeenAtByKey[key]);
  const tone = canvasBoardTone(board, seenAt);
  if (!tone) return null;
  return tone === "info" ? (
    <Spinner size="xs" aria-label={gt`Running`} />
  ) : (
    <span
      className="inline-flex"
      role="img"
      aria-label={
        tone === "warning" ? gt`Needs attention` : tone === "destructive" ? gt`Failed` : gt`Done`
      }
    >
      <CanvasActivityDot tone={tone} />
    </span>
  );
}
