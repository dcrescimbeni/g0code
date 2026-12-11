import type { CanvasNodeId } from "@t3tools/contracts";
import { Handle, Position } from "@xyflow/react";
import { useGT } from "gt-react";
import { XIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "~/components/ui/button";

import { useCanvas } from "../canvasContext";

export function CanvasCard({
  children,
  label,
  actions,
  nodeId,
  selected,
  input = false,
  contextSource = false,
  output = true,
  changesInput = false,
  changesOutput = false,
}: {
  children: ReactNode;
  label: ReactNode;
  actions?: ReactNode;
  nodeId: CanvasNodeId;
  selected: boolean;
  input?: boolean;
  contextSource?: boolean;
  output?: boolean;
  changesInput?: boolean;
  changesOutput?: boolean;
}) {
  const gt = useGT();
  const { canEdit, deleteNode, nodesById, runningNodes, tuckedPromptsById } = useCanvas();
  const hasHiddenCards =
    nodesById.get(nodeId)?.zettelChildNodeIds?.length || tuckedPromptsById.has(nodeId);
  return (
    <article
      data-selected={selected || undefined}
      className="rounded-xl border border-border bg-card text-card-foreground shadow-md data-selected:border-primary data-selected:ring-1 data-selected:ring-inset data-selected:ring-primary"
    >
      {input && (
        <Handle
          type="target"
          position={Position.Left}
          isConnectable={canEdit}
          style={{ top: 68 }}
        />
      )}
      {output && (
        <Handle
          type="source"
          position={Position.Right}
          isConnectable={canEdit && contextSource}
          style={{ top: 68 }}
        />
      )}
      {changesInput && (
        <Handle id="changes-in" type="target" position={Position.Bottom} isConnectable={false} />
      )}
      {changesOutput && (
        <Handle id="changes-out" type="source" position={Position.Bottom} isConnectable={false} />
      )}
      <header
        data-canvas-card-header
        className="flex min-h-10 items-center justify-between gap-2 rounded-t-xl border-b border-border bg-muted/35 px-3 py-1"
      >
        <div className="min-w-0 flex-1 truncate text-xs font-semibold">{label}</div>
        <div
          // oxlint-disable-next-line shadcn/no-unknown-classes -- React Flow must ignore pointer gestures on header actions.
          className="nodrag flex shrink-0 items-center gap-1"
        >
          {actions}
          {canEdit && !hasHiddenCards && !runningNodes.has(nodeId) && (
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={gt`Delete card`}
              onClick={() => deleteNode(nodeId)}
            >
              <XIcon />
            </Button>
          )}
        </div>
      </header>
      {children}
    </article>
  );
}
