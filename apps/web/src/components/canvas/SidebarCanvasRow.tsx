import { CanvasBoardIndicator } from "./CanvasActivity";
import type { CanvasBoard, EnvironmentId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { EllipsisIcon, LayoutGridIcon, PencilIcon, Trash2Icon } from "lucide-react";
import { memo, useState } from "react";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { cn } from "~/lib/utils";

import { useCanvasBoardActions } from "./useCanvasBoardActions";

export const SidebarCanvasRow = memo(function SidebarCanvasRow({
  environmentId,
  board,
  nested,
  onOpen,
}: {
  environmentId: EnvironmentId;
  board: CanvasBoard;
  nested?: boolean;
  onOpen?: () => void;
}) {
  const gt = useGT();
  const actions = useCanvasBoardActions(environmentId, board);
  const [draft, setDraft] = useState<string>();
  const [saving, setSaving] = useState(false);

  return (
    <li
      className={cn(
        "group/canvas-row flex min-h-8 list-none items-center gap-1 rounded-md pr-1 hover:bg-sidebar-row-hover",
        nested && "ml-5",
      )}
    >
      {draft === undefined ? (
        <Link
          to="/canvas/$environmentId/$canvasId"
          params={{ environmentId, canvasId: board.id }}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-sm text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-[status=active]:bg-sidebar-row-active data-[status=active]:font-medium"
          onClick={onOpen}
        >
          <LayoutGridIcon className="size-4 shrink-0 text-sidebar-muted-foreground" aria-hidden />
          <span className="min-w-0 flex-1 truncate">{board.title}</span>
          <CanvasBoardIndicator environmentId={environmentId} board={board} />
          <span
            className="shrink-0 rounded-sm bg-sidebar-row-active px-1 text-xs text-sidebar-muted-foreground tabular-nums"
            aria-label={gt`${{ count: board.nodeCount }} cards`}
          >
            {board.nodeCount}
          </span>
        </Link>
      ) : (
        <form
          className="min-w-0 flex-1"
          onSubmit={async (event) => {
            event.preventDefault();
            if (!draft.trim() || saving) return;
            setSaving(true);
            if (await actions.rename(draft)) setDraft(undefined);
            setSaving(false);
          }}
        >
          <Input
            size="compact"
            autoFocus
            aria-label={gt`Canvas title`}
            value={draft}
            disabled={saving}
            onChange={(event) => setDraft(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.stopPropagation();
                setDraft(undefined);
              }
            }}
          />
        </form>
      )}
      {(actions.canRename || actions.canRemove) && draft === undefined && (
        <div className="shrink-0 opacity-0 focus-within:opacity-100 group-hover/canvas-row:opacity-100 pointer-coarse:opacity-100">
          <Menu>
            <MenuTrigger
              render={
                <Button size="icon-xs" variant="ghost-muted" aria-label={gt`Canvas actions`} />
              }
            >
              <EllipsisIcon />
            </MenuTrigger>
            <MenuPopup align="end">
              {actions.canRename && (
                <MenuItem onClick={() => setDraft(board.title)}>
                  <PencilIcon />
                  <T>Rename canvas</T>
                </MenuItem>
              )}
              {actions.canRemove && (
                <MenuItem variant="destructive" onClick={() => void actions.remove()}>
                  <Trash2Icon />
                  <T>Delete canvas</T>
                </MenuItem>
              )}
            </MenuPopup>
          </Menu>
        </div>
      )}
    </li>
  );
});
