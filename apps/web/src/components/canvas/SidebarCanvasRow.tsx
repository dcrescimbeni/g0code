import { CanvasBoardIndicator } from "./CanvasActivity";
import type { CanvasBoard, EnvironmentId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { EllipsisIcon, PencilIcon, Trash2Icon } from "lucide-react";
import { memo, useState } from "react";

import type { ProjectFaviconProject } from "~/components/ProjectFavicon";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";

import { CanvasProjectIcon } from "./CanvasProjectIcon";
import { useCanvasBoardActions } from "./useCanvasBoardActions";

export const SidebarCanvasRow = memo(function SidebarCanvasRow({
  environmentId,
  board,
  project = null,
  projectIconFallbacks,
  isScratch = false,
  deferIcon = false,
  onOpen,
}: {
  environmentId: EnvironmentId;
  board: CanvasBoard;
  project?: ProjectFaviconProject | null | undefined;
  projectIconFallbacks?: ReadonlyArray<ProjectFaviconProject> | undefined;
  isScratch?: boolean | undefined;
  deferIcon?: boolean | undefined;
  onOpen?: (() => void) | undefined;
}) {
  const gt = useGT();
  const actions = useCanvasBoardActions(environmentId, board);
  const [draft, setDraft] = useState<string>();
  const [saving, setSaving] = useState(false);

  return (
    <li className="group/canvas-row relative flex min-h-8 list-none items-center rounded-lg hover:bg-sidebar-row-hover">
      {draft === undefined ? (
        <Link
          to="/canvas/$environmentId/$canvasId"
          params={{ environmentId, canvasId: board.id }}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-[status=active]:bg-sidebar-row-active data-[status=active]:font-medium"
          onClick={onOpen}
        >
          <CanvasProjectIcon
            project={project}
            fallbackProjects={projectIconFallbacks}
            isScratch={isScratch}
            className="size-4 shrink-0"
            fallbackClassName="text-sidebar-muted-foreground"
            defer={deferIcon}
          />
          <span className="min-w-0 flex-1 truncate">{board.title}</span>
          <CanvasBoardIndicator environmentId={environmentId} board={board} />
          <span
            className="shrink-0 rounded-sm bg-sidebar-row-active px-1.5 text-xs text-sidebar-muted-foreground tabular-nums pointer-fine:group-hover/canvas-row:opacity-0 pointer-fine:group-focus-within/canvas-row:opacity-0"
            aria-label={gt`${{ count: board.nodeCount }} cards`}
          >
            {board.nodeCount}
          </span>
        </Link>
      ) : (
        <form
          className="min-w-0 flex-1 px-1"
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
        <div className="shrink-0 pr-1 pointer-fine:absolute pointer-fine:right-1 pointer-fine:pr-0 pointer-fine:opacity-0 pointer-fine:focus-within:opacity-100 pointer-fine:group-hover/canvas-row:opacity-100">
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
