import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import type {
  CanvasBoard,
  CanvasImportSessionResult,
  CanvasSessionSource,
  EnvironmentId,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { canvasEnvironment } from "~/state/canvas";
import { useAtomCommand } from "~/state/use-atom-command";
import { formatRelativeTimeLabel } from "~/timestampFormat";

export function ImportSessionDialog({
  board,
  environmentId,
  isScratch = false,
  onClose,
  onImported,
  flushLayout,
}: {
  board: CanvasBoard;
  environmentId: EnvironmentId;
  isScratch?: boolean;
  onClose: () => void;
  onImported: (result: CanvasImportSessionResult) => void;
  flushLayout: () => Promise<boolean>;
}) {
  const gt = useGT();
  const messages = useMessages();
  const query = canvasEnvironment.listSessions({
    environmentId,
    input: { projectId: board.projectId },
  });
  const result = useAtomValue(query);
  const retry = useAtomRefresh(query);
  const importSession = useAtomCommand(canvasEnvironment.importSession);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const filter = search.trim().toLowerCase();
  const sessions = AsyncResult.getOrElse(result, () => null)?.sessions.filter(
    ({ title, providerLabel, model }) =>
      [title, providerLabel, model].some((value) => value?.toLowerCase().includes(filter)),
  );

  async function choose(source: CanvasSessionSource) {
    setBusy(true);
    setFailed(false);
    if (await flushLayout()) {
      const imported = await importSession({
        environmentId,
        input: { canvasId: board.id, source },
      });
      if (imported._tag === "Success") {
        onImported(imported.value);
        return;
      }
      setFailed(true);
    }
    setBusy(false);
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{gt`Import session`}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-3">
            <Input
              type="search"
              aria-label={gt`Search sessions`}
              placeholder={gt`Search sessions`}
              value={search}
              onChange={(event) => setSearch(event.currentTarget.value)}
            />
            {failed && (
              <p
                role="alert"
                className="text-sm text-destructive"
              >{gt`Could not import session`}</p>
            )}
            {busy && <p role="status">{gt`Importing session…`}</p>}
            {AsyncResult.isFailure(result) ? (
              <div role="alert">
                <p>{gt`Could not load sessions`}</p>
                <Button variant="outline" onClick={() => retry()}>{gt`Retry`}</Button>
              </div>
            ) : !sessions ? (
              <p role="status">{gt`Loading sessions…`}</p>
            ) : sessions.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {filter
                  ? gt`No matching sessions`
                  : isScratch
                    ? gt`No sessions to import`
                    : gt`No sessions to import in this project`}
              </p>
            ) : (
              <ul className="max-h-[50vh] divide-y overflow-y-auto">
                {sessions.map(
                  ({ source, title, providerLabel, model, updatedAt, messageCount }) => (
                    <li key={JSON.stringify(source)}>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void choose(source)}
                        className="flex w-full flex-col gap-1.5 rounded-md px-2 py-3 text-left hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-60"
                      >
                        <span className="w-full truncate text-sm font-medium">{title}</span>
                        <span className="flex w-full items-center gap-2 text-xs text-muted-foreground">
                          <Badge variant="secondary">
                            {source.kind === "thread"
                              ? gt`g0 thread`
                              : source.kind === "localT3Thread"
                                ? gt`Local T3`
                                : gt`External`}
                          </Badge>
                          <span className="min-w-0 flex-1 truncate">
                            {[providerLabel, model].filter(Boolean).join(" · ")}
                          </span>
                          <span>
                            {gt`Messages`} {messageCount}
                          </span>
                          <time dateTime={updatedAt}>
                            {formatRelativeTimeLabel(updatedAt, undefined, messages)}
                          </time>
                        </span>
                      </button>
                    </li>
                  ),
                )}
              </ul>
            )}
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
