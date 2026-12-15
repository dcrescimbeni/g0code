import type { CanvasDiffVersionCheckpoint, CanvasNode } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { GlobeIcon, GitCompareIcon } from "lucide-react";
import { Button } from "~/components/ui/button";
import { useCanvas } from "./canvasContext";

export function CanvasPanelButtons({
  card,
  version,
}: {
  card?: CanvasNode;
  version?: CanvasDiffVersionCheckpoint | undefined;
}) {
  const gt = useGT();
  const canvas = useCanvas();
  const diff = card?.kind === "diff" ? gt`Review in Diff panel` : gt`Diff`;
  return (
    <>
      <Button
        size={card ? "icon-xs" : "icon-sm"}
        variant="ghost-muted"
        title={gt`Browser`}
        aria-label={gt`Browser`}
        onClick={() => canvas.openPanel("browser", card)}
      >
        <GlobeIcon />
      </Button>
      <Button
        size={card ? "icon-xs" : "icon-sm"}
        variant="ghost-muted"
        title={diff}
        aria-label={diff}
        onClick={() => canvas.openPanel("diff", card, version)}
      >
        <GitCompareIcon />
      </Button>
    </>
  );
}
