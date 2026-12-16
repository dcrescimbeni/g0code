import type { CanvasNodeId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { PinIcon } from "lucide-react";
import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { cn } from "~/lib/utils";

export type TogglePin = (nodeId: CanvasNodeId, pinned: boolean) => Promise<boolean>;

export function CanvasPinButton({
  nodeId,
  pinned,
  onTogglePin,
}: {
  nodeId: CanvasNodeId;
  pinned: boolean;
  onTogglePin: TogglePin;
}) {
  const gt = useGT();
  const label = pinned ? gt`Unpin card` : gt`Pin card`;
  return (
    <span
      className={cn(
        "shrink-0",
        !pinned &&
          "opacity-0 group-hover/canvas-card:opacity-100 group-focus-within/canvas-card:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100",
      )}
    >
      <SharedTooltipTrigger
        label={label}
        render={
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-pressed={pinned}
            aria-label={label}
            onClick={() => void onTogglePin(nodeId, !pinned)}
          />
        }
      >
        <PinIcon className={pinned ? "fill-current text-primary" : undefined} />
      </SharedTooltipTrigger>
    </span>
  );
}
