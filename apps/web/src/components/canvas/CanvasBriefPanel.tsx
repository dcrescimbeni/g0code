import type {
  CanvasBriefEntry,
  CanvasNode,
  CanvasSnapshot,
  EnvironmentId,
  ModelSelection,
} from "@t3tools/contracts";
import { isBriefSource, isCanvasNodeVisible } from "@t3tools/shared/canvasGraph";
import { useAtomValue } from "@effect/atom-react";
import { T, useGT } from "gt-react";
import {
  ArrowUpRightIcon,
  FileTextIcon,
  StickyNoteIcon,
  TriangleAlertIcon,
  RefreshCwIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";
import { MessageCopyButton } from "~/components/chat/MessageCopyButton";
import { Button } from "~/components/ui/button";
import { toastManager } from "~/components/ui/toast";
import { canvasEnvironment } from "~/state/canvas";
import { useAtomCommand } from "~/state/use-atom-command";

export function CanvasBriefPanel({
  open,
  embedded = false,
  snapshot,
  environmentId,
  model,
  canEdit,
  modelLabel,
  onRemove,
  onCreateNote,
  onClose,
  onJump,
}: {
  open: boolean;
  embedded?: boolean;
  snapshot: CanvasSnapshot;
  environmentId: EnvironmentId;
  model: ModelSelection | null;
  canEdit: boolean;
  modelLabel: string | null;
  onRemove: (entryId: string) => Promise<boolean>;
  onCreateNote: (markdown: string, title?: string) => void;
  onClose: () => void;
  onJump: (node: CanvasNode, quote: string) => void;
}) {
  const gt = useGT();
  const [updating, setUpdating] = useState(false);
  const canUpdate = useAtomValue(canvasEnvironment.updateBrief.permissionAtom(environmentId));
  const update = useAtomCommand(canvasEnvironment.updateBrief);
  if (!open) return null;
  const entries = snapshot.brief?.entries ?? [];
  const nodes = new Map(snapshot.nodes.map((node) => [node.id, node]));
  const hasSources = snapshot.nodes.some(isBriefSource);
  const sections = {
    conflicts: gt`Conflicting decisions`,
    decisions: gt`Decisions`,
    open: gt`Open questions`,
  };
  const order = ["conflicts", "decisions", "open"] as const;
  const groups = order
    .map((section) => ({
      section,
      entries: entries.filter((entry) => entry.section === section),
    }))
    .filter((group) => group.entries.length);
  const markdown = [
    "# " + snapshot.board.title,
    ...groups.map((group) =>
      [
        "## " + sections[group.section],
        ...group.entries.map((entry) =>
          [
            "- " + entry.text.replaceAll("\n", "\n  "),
            ...entry.sources.map((source) => "  > " + source.quote.replaceAll("\n", "\n  > ")),
          ].join("\n\n"),
        ),
      ].join("\n"),
    ),
  ].join("\n\n");
  const refresh = async () => {
    if (!model) return;
    setUpdating(true);
    const result = await update({
      environmentId,
      input: { canvasId: snapshot.board.id, modelSelection: model },
    });
    setUpdating(false);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt`Could not update brief`,
        description: gt`Check the canvas model and try again. Your brief is unchanged.`,
      });
    }
  };
  const refreshButton = (
    <Button
      size="sm"
      variant={entries.length ? "outline" : "default"}
      disabled={!model || !canUpdate || updating || !hasSources}
      onClick={() => void refresh()}
    >
      <RefreshCwIcon />
      {updating ? gt`Updating…` : entries.length ? gt`Update brief` : gt`Generate brief`}
    </Button>
  );
  const renderEntry = (entry: CanvasBriefEntry) => (
    <li key={entry.id} className="group/entry py-1.5">
      <div className="flex items-start gap-2">
        <span className="mt-2 ml-0.5 size-1.5 shrink-0 rounded-full bg-muted-foreground" />
        <div className="min-w-0 flex-1 text-sm leading-6 whitespace-pre-wrap wrap-anywhere">
          {entry.text}
        </div>
        {canEdit && (
          <div className="[@media(hover:hover)]:opacity-0 group-hover/entry:opacity-100 focus-within:opacity-100">
            <Button
              size="icon-xs"
              variant="ghost-muted"
              disabled={updating}
              aria-label={gt`Remove`}
              title={gt`Remove`}
              onClick={() => void onRemove(entry.id)}
            >
              <XIcon />
            </Button>
          </div>
        )}
      </div>
      {entry.sources.length > 0 && (
        <details className="ml-5 text-xs text-muted-foreground">
          <summary className="w-fit cursor-pointer py-0.5 hover:text-foreground">
            {entry.sources.length === 1
              ? gt`1 source`
              : gt`${{ count: entry.sources.length }} sources`}
          </summary>
          {entry.sources.map(({ nodeId, quote }) => {
            const node = nodes.get(nodeId);
            return (
              <div key={JSON.stringify([nodeId, quote])} className="my-2 border-l-2 pl-2">
                <blockquote className="max-h-44 overflow-y-auto leading-relaxed whitespace-pre-wrap wrap-anywhere">
                  {quote}
                </blockquote>
                {!node ? (
                  <T>Source deleted</T>
                ) : node.settledAt ? (
                  <T>Source settled</T>
                ) : !isCanvasNodeVisible(node) ? (
                  <T>Source collapsed</T>
                ) : (
                  <Button size="xs" variant="ghost-muted" onClick={() => onJump(node, quote)}>
                    <ArrowUpRightIcon />
                    <T>Go to source</T>
                  </Button>
                )}
              </div>
            );
          })}
        </details>
      )}
    </li>
  );
  return (
    <aside
      aria-label={gt`Canvas brief`}
      className={
        embedded
          ? "flex min-h-0 flex-1 flex-col"
          : "flex h-full w-[min(23rem,100%)] shrink-0 flex-col border-l bg-background max-md:absolute max-md:inset-y-0 max-md:right-0 max-md:z-30 max-md:shadow-lg"
      }
    >
      <header
        className={
          embedded
            ? "flex items-center gap-1.5 px-3 pt-2.5 pb-2"
            : "flex items-center gap-2 px-4 pt-4 pb-2"
        }
      >
        {!embedded && <FileTextIcon className="size-4 text-muted-foreground" />}
        <h2 className={embedded ? "flex-1 text-xs font-semibold" : "flex-1 text-sm font-semibold"}>
          <T>Brief</T>
        </h2>
        {entries.length > 0 && (
          <MessageCopyButton
            label={gt`Copy brief`}
            text={markdown}
            size="icon-xs"
            variant="ghost"
          />
        )}
        {canEdit && entries.length > 0 && (
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt`Create note`}
            title={gt`Create note`}
            onClick={() => onCreateNote(markdown, gt`Brief`)}
          >
            <StickyNoteIcon />
          </Button>
        )}
        {!embedded && (
          <Button
            size="icon-sm"
            variant="ghost-muted"
            aria-label={gt`Close brief`}
            onClick={onClose}
          >
            <XIcon />
          </Button>
        )}
      </header>
      <div
        className={
          embedded
            ? "flex items-center justify-between gap-2 border-b px-3 pb-2.5 text-xs text-muted-foreground"
            : "flex items-center justify-between gap-2 border-b px-4 pb-3 text-xs text-muted-foreground"
        }
      >
        <span className="min-w-0 truncate">{modelLabel ?? gt`No model selected`}</span>
        {entries.length > 0 && refreshButton}
      </div>
      <div
        className={
          embedded
            ? "min-h-0 flex-1 overflow-y-auto px-3 py-2.5"
            : "min-h-0 flex-1 overflow-y-auto px-4 py-3"
        }
      >
        {!entries.length && (
          <div className="my-8 space-y-3 px-3 text-center text-sm text-muted-foreground">
            {hasSources ? (
              <>
                <p>
                  <T>Summarize decisions, conflicts and open questions from this canvas.</T>
                </p>
                {refreshButton}
              </>
            ) : (
              <p>
                <T>Add a note or prompt to generate a brief.</T>
              </p>
            )}
          </div>
        )}
        {groups.map(({ section, entries }) => (
          <section key={section} className="mb-5">
            <h3 className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
              {section === "conflicts" && (
                <TriangleAlertIcon className="size-3.5 text-warning-foreground" />
              )}
              {sections[section]}
            </h3>
            <ul>{entries.map(renderEntry)}</ul>
          </section>
        ))}
      </div>
      <footer className="space-y-2 border-t px-4 py-3 text-xs text-muted-foreground">
        <p>
          <T>Use @brief in a prompt to include this brief.</T>
        </p>
      </footer>
    </aside>
  );
}
