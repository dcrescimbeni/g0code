import type {
  CanvasBriefEntry,
  CanvasNode,
  CanvasNodeId,
  CanvasSaveGraphInput,
  CanvasSnapshot,
  EnvironmentId,
  ModelSelection,
} from "@t3tools/contracts";
import { briefSourceText, isCanvasNodeVisible } from "@t3tools/shared/canvasGraph";
import { parsePerforatedMarkdown } from "@t3tools/shared/canvasMarkdown";
import { useAtomValue } from "@effect/atom-react";
import { T, useGT } from "gt-react";
import {
  ArrowUpRightIcon,
  LockKeyholeIcon,
  TriangleAlertIcon,
  FileTextIcon,
  PencilIcon,
  PlusIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useState } from "react";
import { MessageCopyButton } from "~/components/chat/MessageCopyButton";
import { Switch } from "~/components/ui/switch";
import { Button } from "~/components/ui/button";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectPopup,
  SelectItem,
} from "~/components/ui/select";
import { Textarea } from "~/components/ui/textarea";
import { toastManager } from "~/components/ui/toast";
import { canvasEnvironment } from "~/state/canvas";
import { useAtomCommand } from "~/state/use-atom-command";
import type { CanvasSlice } from "./canvasGraph";

type Edit = NonNullable<CanvasSaveGraphInput["briefEdit"]>;
type Draft = Pick<CanvasBriefEntry, "text" | "section" | "sources"> & { id?: string };
export function briefSources(
  slices: readonly CanvasSlice[],
  nodes: ReadonlyMap<CanvasNodeId, CanvasNode>,
) {
  return slices.flatMap(({ nodeId, selector }) => {
    const node = nodes.get(nodeId);
    if (!node) return [];
    if (selector.kind === "markdown_blocks") {
      const blocks = node.parsedBlocks ?? parsePerforatedMarkdown(node.markdown ?? "");
      return blocks
        .filter((block) => selector.blockIds.includes(block.blockId))
        .map((block) => ({ nodeId, quote: block.markdown }));
    }
    const quote =
      selector.kind === "markdown_span"
        ? selector.selectedText
        : selector.kind === "diff_lines"
          ? selector.patchExcerpt
          : selector.kind === "diff_files"
            ? selector.filePaths.join(", ")
            : briefSourceText(node);
    return [{ nodeId, quote }];
  });
}

export function CanvasBriefPanel({
  open,
  unseen,
  snapshot,
  environmentId,
  model,
  canEdit,
  onSave,
  onClose,
  onJump,
  selection,
  clearSelection,
}: {
  open: boolean;
  unseen: ReadonlySet<string>;
  snapshot: CanvasSnapshot;
  environmentId: EnvironmentId;
  model: ModelSelection | null;
  canEdit: boolean;
  onSave: (edit: Edit) => Promise<boolean>;
  onClose: () => void;
  onJump: (node: CanvasNode, quote: string) => void;
  selection: CanvasBriefEntry["sources"];
  clearSelection: () => void;
}) {
  const gt = useGT();
  const [draft, setDraft] = useState<Draft>();
  const [updating, setUpdating] = useState(false);
  const [saving, setSaving] = useState(false);
  const canUpdate = useAtomValue(canvasEnvironment.updateBrief.permissionAtom(environmentId));
  const update = useAtomCommand(canvasEnvironment.updateBrief);
  if (!open) return null;
  const brief = snapshot.brief;
  const entries = brief?.entries ?? [];
  const visible = entries.filter((entry) => !entry.dismissed);
  const dismissed = entries.filter((entry) => entry.dismissed);
  const nodes = new Map(snapshot.nodes.map((node) => [node.id, node]));
  const sources = snapshot.nodes.filter(
    (node) => node.runStatus !== "running" && briefSourceText(node).trim(),
  );
  const newCount = sources.filter(
    (node) => !brief?.updatedAt || node.createdAt > brief.updatedAt,
  ).length;
  const sections = {
    conflicts: gt`Conflicting decisions`,
    ideas: gt`Core ideas`,
    facts: gt`Facts`,
    questions: gt`Open questions`,
    constraints: gt`Constraints`,
    later: gt`Later`,
  };
  const order = Object.keys(sections) as CanvasBriefEntry["section"][];
  const groups = order
    .map((section) => ({
      section,
      entries: visible.filter((entry) => entry.section === section),
    }))
    .filter((group) => group.entries.length);
  const copyBrief = [
    "# " + snapshot.board.title,
    ...groups.map((group) =>
      [
        "## " + sections[group.section],
        ...group.entries.map((entry) =>
          [
            "- " + entry.text.replaceAll("\n", "\n  "),
            ...entry.sources.map((source) => "  > " + source.quote.replaceAll("\n", "\n  > ")),
          ].join("\n"),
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
  const save = async () => {
    if (!draft?.text.trim() || saving) return;
    setSaving(true);
    const { text, section, id } = draft;
    const ok = await onSave(
      id
        ? { type: "edit", id, text: text.trim(), section }
        : { type: "add", text: text.trim(), section, sources: draft.sources },
    );
    setSaving(false);
    if (ok) {
      setDraft(undefined);
      if (!id && draft.sources.length) clearSelection();
    }
  };
  const renderEntry = (entry: CanvasBriefEntry) => {
    const suggested = entry.status === "suggested";
    return (
      <li key={entry.id} className="group/entry py-1.5">
        <div className="flex items-start gap-2">
          {entry.section === "conflicts" ? (
            <TriangleAlertIcon className="mt-1.5 size-3 shrink-0 text-warning-foreground" />
          ) : (
            <span className="mt-2 ml-0.5 size-1.5 shrink-0 rounded-full bg-muted-foreground" />
          )}
          <div className="min-w-0 flex-1 text-sm leading-6 whitespace-pre-wrap wrap-anywhere">
            {entry.text}
            {unseen.has(entry.id) && (
              <span className="ml-2 rounded bg-primary/10 px-1 py-0.5 text-xs font-medium text-primary">
                <T>New</T>
              </span>
            )}
          </div>
          {canEdit && (
            <div className="flex items-center [@media(hover:hover)]:opacity-0 group-hover/entry:opacity-100 focus-within:opacity-100">
              {suggested && (
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={gt`Keep across updates`}
                  title={gt`Keep across updates`}
                  onClick={() => void onSave({ type: "adopt", id: entry.id })}
                >
                  <LockKeyholeIcon />
                </Button>
              )}
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`Edit entry`}
                disabled={!!draft || (updating && suggested)}
                onClick={() => setDraft(entry)}
              >
                <PencilIcon />
              </Button>
              <Button
                size="icon-xs"
                variant="ghost-muted"
                disabled={draft?.id === entry.id}
                aria-label={suggested ? gt`Dismiss suggestion` : gt`Remove entry`}
                onClick={() => void onSave({ type: "dismiss", id: entry.id })}
              >
                {suggested ? <XIcon /> : <Trash2Icon />}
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
  };
  return (
    <aside
      aria-label={gt`Canvas brief`}
      className="flex h-full w-[min(23rem,100%)] shrink-0 flex-col border-l bg-background max-md:absolute max-md:inset-y-0 max-md:right-0 max-md:z-30 max-md:shadow-lg"
    >
      <header className="flex items-center gap-2 px-4 pt-4 pb-2">
        <FileTextIcon className="size-4 text-muted-foreground" />
        <h2 className="flex-1 text-sm font-semibold">
          <T>Brief</T>
        </h2>
        {visible.length > 0 && (
          <MessageCopyButton
            label={gt`Copy brief`}
            text={copyBrief}
            size="icon-xs"
            variant="ghost"
          />
        )}
        {canEdit && (
          <Button
            size="icon-sm"
            variant="ghost-muted"
            aria-label={gt`Add entry`}
            disabled={!!draft}
            onClick={() => setDraft({ text: "", section: "ideas", sources: [] })}
          >
            <PlusIcon />
          </Button>
        )}
        <Button size="icon-sm" variant="ghost-muted" aria-label={gt`Close brief`} onClick={onClose}>
          <XIcon />
        </Button>
      </header>
      <div className="flex items-center justify-between gap-2 border-b px-4 pb-3 text-xs text-muted-foreground">
        <div className="min-w-0 truncate">
          {model?.model}
          {newCount > 0 && <div>{gt`New cards: ${{ count: newCount }}`}</div>}
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={!model || !canUpdate || updating || !sources.length || !!draft}
          onClick={() => void refresh()}
        >
          <RefreshCwIcon />
          {updating ? gt`Updating…` : gt`Update brief`}
        </Button>
      </div>
      <label className="flex items-center justify-between gap-2 border-b px-4 py-2 text-xs text-muted-foreground">
        <T>Auto-update after responses</T>
        <Switch
          size="sm"
          checked={brief?.autoUpdate ?? true}
          disabled={!canEdit || !canUpdate}
          onCheckedChange={(enabled) => void onSave({ type: "autoUpdate", enabled })}
        />
      </label>
      {canEdit && !draft && selection.length > 0 && (
        <div className="border-b p-3">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setDraft({ text: "", section: "ideas", sources: selection })}
          >
            <PlusIcon />
            <T>Add selection to brief</T>
          </Button>
        </div>
      )}
      {draft && (
        <div className="space-y-2 border-b bg-muted/25 p-3">
          <Select
            value={draft.section}
            onValueChange={(section) => {
              if (section) setDraft({ ...draft, section });
            }}
          >
            <SelectTrigger size="compact" variant="ghost" aria-label={gt`Section`}>
              <SelectValue>{sections[draft.section]}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {order.map((key) => (
                <SelectItem key={key} value={key}>
                  {sections[key]}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
          <Textarea
            autoFocus
            size="sm"
            aria-label={gt`Brief entry`}
            placeholder={gt`Capture the idea in a few words…`}
            disabled={saving}
            value={draft.text}
            onChange={(event) => setDraft({ ...draft, text: event.currentTarget.value })}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Escape") setDraft(undefined);
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void save();
              }
            }}
          />
          <div className="flex items-center justify-end gap-2 text-xs text-muted-foreground">
            {draft.sources.length > 0 && (
              <span className="mr-auto">
                <T>Sources</T> · {draft.sources.length}
              </span>
            )}
            <Button size="sm" variant="ghost" disabled={saving} onClick={() => setDraft(undefined)}>
              <T>Cancel</T>
            </Button>
            <Button size="sm" disabled={saving || !draft.text.trim()} onClick={() => void save()}>
              <T>Save</T>
            </Button>
          </div>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {!visible.length && !draft && (
          <div className="my-8 space-y-3 px-3 text-center text-sm text-muted-foreground">
            <p>
              <T>Keep the ideas, facts and questions that matter here.</T>
            </p>
            {canEdit && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setDraft({ text: "", section: "ideas", sources: [] })}
              >
                <PlusIcon />
                <T>Write an entry</T>
              </Button>
            )}
            <p className="text-xs">
              <T>
                The canvas model updates the brief. Entries you write, edit or lock stay as written.
              </T>
            </p>
          </div>
        )}
        {groups.map(({ section, entries }) => (
          <section key={section} className="mb-5">
            <h3 className="mb-1 text-xs font-semibold text-muted-foreground">
              {sections[section]}
            </h3>
            <ul>{entries.map(renderEntry)}</ul>
          </section>
        ))}
        {dismissed.length > 0 && (
          <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer">
              <T>Removed</T> · {dismissed.length}
            </summary>
            {dismissed.map((entry) => (
              <div key={entry.id} className="flex items-center gap-2 py-1">
                <span className="min-w-0 flex-1 wrap-anywhere">{entry.text}</span>
                {canEdit && (
                  <Button
                    size="icon-xs"
                    variant="ghost-muted"
                    aria-label={gt`Restore entry`}
                    onClick={() => void onSave({ type: "restore", id: entry.id })}
                  >
                    <RotateCcwIcon />
                  </Button>
                )}
              </div>
            ))}
          </details>
        )}
      </div>
      <footer className="space-y-2 border-t px-4 py-3 text-xs text-muted-foreground">
        <p>
          <T>Use @brief in a prompt to include all entries and their quotes.</T>
        </p>
      </footer>
    </aside>
  );
}
