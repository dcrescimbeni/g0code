import type { CanvasDiffVersionCheckpoint, CanvasNode } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { FolderTreeIcon, GlobeIcon, GitCompareIcon } from "lucide-react";
import { Button } from "~/components/ui/button";
import { useCanvas } from "./canvasContext";

export function CanvasPanelButtons({
  card,
  version,
  showFiles = false,
}: {
  card?: CanvasNode;
  version?: CanvasDiffVersionCheckpoint | undefined;
  showFiles?: boolean;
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
      {canvas.showDiff && (
        <Button
          size={card ? "icon-xs" : "icon-sm"}
          variant="ghost-muted"
          title={diff}
          aria-label={diff}
          onClick={() => canvas.openPanel("diff", card, version)}
        >
          <GitCompareIcon />
        </Button>
      )}
      {showFiles && canvas.showFiles && (
        <Button
          size="icon-sm"
          variant={canvas.filesPanelOpen ? "secondary" : "ghost-muted"}
          aria-pressed={canvas.filesPanelOpen}
          title={gt`Files`}
          aria-label={gt`Files`}
          disabled={!canvas.cwd}
          onClick={canvas.toggleFilesPanel}
        >
          <FolderTreeIcon />
        </Button>
      )}
    </>
  );
}
