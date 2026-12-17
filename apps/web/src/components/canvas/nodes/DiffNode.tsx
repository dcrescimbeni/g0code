import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { DiffCommentAnnotation } from "~/components/diffs/DiffCommentAnnotation";
import { nextFileCommentId } from "~/components/files/fileCommentAnnotations";
import { buildDiffReviewComment, type ReviewCommentContext } from "~/reviewCommentContext";
import { CanvasPanelButtons } from "../CanvasPanelButtons";
import { canvasDiffRange, diffThreadId } from "@t3tools/shared/canvasGraph";
import type { CanvasDiffVersionCheckpoint, CanvasNode } from "@t3tools/contracts";
import { diffChangeMarker } from "@t3tools/shared/diffExcerpt";
import type { NodeProps } from "@xyflow/react";
import { T, useGT } from "gt-react";
import {
  ArrowRightToLineIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  FileTextIcon,
  GripVerticalIcon,
  PlusIcon,
} from "lucide-react";
import { memo, useState } from "react";

import {
  rewindFileRestore,
  turnDiffSections,
} from "@t3tools/client-runtime/state/thread-repositories";
import { useEnvironmentThread } from "~/state/threads";
import { requestConfirmDialog } from "~/confirmDialog";
import ChatMarkdown from "~/components/ChatMarkdown";
import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { cn } from "~/lib/utils";
import { readCheckpointDiff, useCheckpointDiff } from "~/state/queries";

import {
  canvasSliceKey,
  useCanvas,
  useCanvasSelectorLabel,
  type FlowCanvasNode,
} from "../canvasContext";
import { canvasDiffLineSelector, parseCanvasDiff } from "../canvasDiff";
import { CANVAS_SLICE_DRAG_TYPE, wholeCard, type CanvasSlice } from "../canvasGraph";
import { CanvasCard } from "./CanvasCard";
import { TuckedPromptChips } from "./TuckedPromptChips";

type FilePatch = NonNullable<ReturnType<ReturnType<typeof parseCanvasDiff>["get"]>>;

function DiffPatch({
  card,
  sectionId,
  filePath,
  patch,
  canPull,
}: {
  card: CanvasNode;
  sectionId: string;
  filePath: string;
  patch: FilePatch;
  canPull: boolean;
}) {
  const canvas = useCanvas();
  const label = useCanvasSelectorLabel();
  const [range, setRange] = useState<{ anchor: number; end: number }>();
  const [draft, setDraft] = useState<ReviewCommentContext>();
  const comments = canvas
    .commentsFor(card)
    .filter((c) => c.sectionId === sectionId && c.filePath === filePath);
  const commentsByLine = new Map<number, ReviewCommentContext[]>();
  for (const comment of draft ? [...comments, draft] : comments) {
    const selection = comment.selection;
    const row = selection
      ? patch.lines.findIndex(
          (line) =>
            (selection.endSide === "deletions" ? line.oldLineNumber : line.newLineNumber) ===
            selection.end,
        )
      : comment.endIndex;
    const entries = commentsByLine.get(row) ?? [];
    entries.push(comment);
    commentsByLine.set(row, entries);
  }
  const first = range ? Math.min(range.anchor, range.end) : -1;
  const last = range ? Math.max(range.anchor, range.end) : -1;
  const makeSlice = (start: number, end: number): CanvasSlice | null => {
    const selector = canvasDiffLineSelector(filePath, patch.lines.slice(start, end + 1));
    return selector ? { nodeId: card.id, selector, label: label(selector, card) } : null;
  };
  const slice = range && makeSlice(first, last);
  const beginComment = () => {
    const start = patch.lines[first];
    const end = patch.lines[last];
    if (!start || !end) return;
    const value = buildDiffReviewComment({
      id: nextFileCommentId(),
      sectionId,
      // oxlint-disable-next-line t3code/no-untranslated-copy -- Section title sent to the provider.
      sectionTitle: card.title ?? "Canvas diff",
      filePath,
      fileDiff: patch.file,
      text: "",
      range: {
        start: start.newLineNumber ?? start.oldLineNumber!,
        side: start.change === "delete" ? "deletions" : "additions",
        end: end.newLineNumber ?? end.oldLineNumber!,
        endSide: end.change === "delete" ? "deletions" : "additions",
      },
    });
    if (value) setDraft(value);
  };
  return (
    <div className="border-t border-border">
      <div className="overflow-x-auto">
        <div className="min-w-max font-mono text-xs">
          {patch.hunks.map((hunk) => (
            <div key={hunk.start}>
              <button
                type="button"
                disabled={!canPull}
                aria-pressed={first === hunk.start && last === hunk.end}
                onClick={(event) => {
                  setRange({ anchor: hunk.start, end: hunk.end });
                  const hunkSlice = makeSlice(hunk.start, hunk.end);
                  if (hunkSlice) canvas.selectSlice(hunkSlice, event.metaKey || event.ctrlKey);
                }}
                className="block w-full bg-muted/60 px-2 py-1 text-left text-muted-foreground enabled:cursor-pointer enabled:hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-pressed:bg-primary/15"
              >
                {hunk.header}
              </button>
              {patch.lines.slice(hunk.start, hunk.end + 1).map((line, index) => {
                const row = hunk.start + index;
                return (
                  <div key={row}>
                    <button
                      type="button"
                      disabled={!canPull}
                      aria-pressed={row >= first && row <= last}
                      onClick={(event) =>
                        setRange({
                          anchor: event.shiftKey ? (range?.anchor ?? row) : row,
                          end: row,
                        })
                      }
                      className={cn(
                        "flex w-full gap-2 px-2 py-0.5 text-left enabled:cursor-pointer enabled:hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-pressed:bg-primary/15",
                        line.change === "add" && "bg-accent/50 text-primary",
                        line.change === "delete" && "bg-destructive/10 text-destructive",
                      )}
                    >
                      <span className="w-8 shrink-0 text-right text-muted-foreground">
                        {line.oldLineNumber}
                      </span>
                      <span className="w-8 shrink-0 text-right text-muted-foreground">
                        {line.newLineNumber}
                      </span>
                      <span className="whitespace-pre">
                        {diffChangeMarker(line.change)}
                        {line.content}
                      </span>
                    </button>
                    {commentsByLine.get(row)?.map((c) => (
                      <div key={c.id} className="sticky left-0 max-w-80 whitespace-normal">
                        <DiffCommentAnnotation
                          environmentId={canvas.environmentId}
                          projectId={canvas.projectId}
                          ownerKey={c.id}
                          kind={c === draft ? "draft" : "comment"}
                          rangeLabel={c.rangeLabel}
                          text={c.text}
                          onCancel={() => setDraft(undefined)}
                          onComment={async (text) => {
                            if (await canvas.comment(card, { ...c, text })) {
                              setDraft(undefined);
                              setRange(undefined);
                            }
                          }}
                          {...(canvas.canEdit && {
                            onDelete: () => canvas.removeComment(card, c.id),
                          })}
                        />
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
      {canPull && slice && (
        <div className="flex flex-wrap items-center gap-1 border-t border-border px-2 py-1">
          <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">
            {slice.label}
          </span>
          <Button size="xs" variant="ghost-muted" onClick={beginComment}>
            <T>Comment</T>
          </Button>
          <Button
            size="xs"
            variant="outline"
            onClick={() => {
              if (
                !canvas.selectedSlices.some(
                  (entry) => canvasSliceKey(entry) === canvasSliceKey(slice),
                )
              ) {
                canvas.selectSlice(slice, true);
              }
            }}
          >
            <PlusIcon />
            <T>Add lines</T>
          </Button>
          <Button size="xs" variant="ghost-muted" onClick={() => void canvas.pullSlices([slice])}>
            <ArrowRightToLineIcon />
            <T>Pull lines</T>
          </Button>
        </div>
      )}
    </div>
  );
}

function DiffVersion({
  card,
  version,
  canPull,
}: {
  card: CanvasNode;
  version: CanvasDiffVersionCheckpoint;
  canPull: boolean;
}) {
  const canvas = useCanvas();
  const gt = useGT();
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [showSummary, setShowSummary] = useState(false);
  const threadId = diffThreadId(canvas.artifactEdgesById.get(card.id) ?? [], card, version);
  const checkpoint = useCheckpointDiff(
    {
      environmentId: canvas.environmentId,
      threadId: threadId ?? null,
      ...canvasDiffRange(version),
      cacheScope: `turn:${version.runId}`,
    },
    { enabled: expanded.size > 0 },
  );
  const data = checkpoint.data;
  const patchByPath = data
    ? new Map([
        ...parseCanvasDiff(data.diff),
        ...(data.repositories ?? []).flatMap(({ relativePath, diff }) => [
          ...parseCanvasDiff(diff, relativePath ? relativePath + "/" : ""),
        ]),
      ])
    : undefined;

  return (
    <>
      {version.summaryMarkdown && (
        <div className="border-b border-border px-3 py-1">
          <Button
            size="xs"
            variant="ghost-muted"
            aria-expanded={showSummary}
            onClick={() => setShowSummary(!showSummary)}
          >
            {showSummary ? <ChevronDownIcon /> : <ChevronRightIcon />}
            <T>Change summary</T>
          </Button>
          {showSummary && (
            <div className="pb-2 text-sm">
              <ChatMarkdown
                onOpenFile={canvas.openWorkspaceFile}
                text={version.summaryMarkdown}
                cwd={canvas.cwd}
                threadRef={threadId ? scopeThreadRef(canvas.environmentId, threadId) : undefined}
                environmentId={canvas.environmentId}
              />
            </div>
          )}
        </div>
      )}
      <ul className="divide-y divide-border">
        {version.filesChanged.map(({ path, additions, deletions }) => {
          const slice: CanvasSlice = {
            nodeId: card.id,
            selector: { kind: "diff_files", filePaths: [path] },
            label: path,
          };
          const key = canvasSliceKey(slice);
          const picked =
            canPull && canvas.selectedSlices.some((entry) => canvasSliceKey(entry) === key);
          const open = expanded.has(path);
          const patch = patchByPath?.get(path);
          return (
            <li key={path}>
              <div
                className="group/diff-file flex items-center gap-1 px-2 py-1 data-picked:bg-accent"
                data-picked={picked || undefined}
              >
                <button
                  type="button"
                  aria-label={gt`Select file ${{ path }}`}
                  aria-pressed={picked}
                  disabled={!canPull}
                  draggable={canPull}
                  onDragStart={(event) => {
                    event.dataTransfer.setData(CANVAS_SLICE_DRAG_TYPE, key);
                    event.dataTransfer.effectAllowed = "copy";
                    if (!picked) canvas.selectSlice(slice, false);
                  }}
                  onClick={() => canvas.selectSlice(slice, true)}
                  className="rounded-sm p-0.5 text-muted-foreground enabled:cursor-grab enabled:hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-40"
                >
                  <GripVerticalIcon className="size-4" />
                </button>
                <button
                  type="button"
                  aria-expanded={open}
                  aria-label={gt`Toggle patch for ${{ path }}`}
                  onClick={() =>
                    setExpanded((current) => {
                      const next = new Set(current);
                      if (next.has(path)) next.delete(path);
                      else next.add(path);
                      return next;
                    })
                  }
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-1 rounded-sm py-1 text-left text-xs hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  {open ? (
                    <ChevronDownIcon className="size-4 shrink-0" />
                  ) : (
                    <ChevronRightIcon className="size-4 shrink-0" />
                  )}
                  <span className="min-w-0 flex-1 truncate font-mono">{path}</span>
                  <span className="text-primary">+{additions}</span>
                  <span className="text-destructive">-{deletions}</span>
                </button>
                <SharedTooltipTrigger
                  label={gt`Open file`}
                  render={
                    <Button
                      size="icon-xs"
                      variant="ghost-muted"
                      aria-label={gt`Open file`}
                      onClick={() => canvas.openWorkspaceFile({ path })}
                    />
                  }
                >
                  <FileTextIcon />
                </SharedTooltipTrigger>
                {canPull && (
                  <div className="opacity-0 focus-within:opacity-100 group-hover/diff-file:opacity-100">
                    <SharedTooltipTrigger
                      label={gt`Pull file`}
                      render={
                        <Button
                          size="icon-xs"
                          variant="ghost-muted"
                          aria-label={gt`Pull file`}
                          onClick={() => void canvas.pullSlices([slice])}
                        />
                      }
                    >
                      <ArrowRightToLineIcon />
                    </SharedTooltipTrigger>
                  </div>
                )}
              </div>
              {open &&
                (patch?.lines.length ? (
                  <DiffPatch
                    sectionId={`turn:${version.runId}`}
                    card={card}
                    filePath={path}
                    patch={patch}
                    canPull={canPull}
                  />
                ) : (
                  <p className="px-3 py-2 text-xs text-muted-foreground" role="status">
                    {checkpoint.isPending && threadId ? (
                      <T>Loading patch…</T>
                    ) : checkpoint.error ? (
                      <T>Could not load patch</T>
                    ) : (
                      <T>No line changes available</T>
                    )}
                  </p>
                ))}
            </li>
          );
        })}
      </ul>
    </>
  );
}

export const DiffNode = memo(function DiffNode({
  data: { card, hasHeight },
  selected,
}: NodeProps<FlowCanvasNode>) {
  const canvas = useCanvas();
  const gt = useGT();
  const [inspected, setInspected] = useState<number>();
  const [restoring, setRestoring] = useState(false);
  const versions = card.diffVersions ?? [];
  const active = card.activeDiffVersion ?? versions.at(-1)?.version;
  const version = versions.find((entry) => entry.version === (inspected ?? active));
  const historical = version !== undefined && version.version !== active;
  const owner = version
    ? diffThreadId(canvas.artifactEdgesById.get(card.id) ?? [], card, version)
    : undefined;
  const backing = useEnvironmentThread(
    canvas.environmentId,
    historical && canvas.canRollback ? (owner ?? null) : null,
  );
  const projection = backing.data._tag === "Some" ? backing.data.value : undefined;
  const canRestore =
    projection?.thread.worktreePath &&
    projection.runs.some((run) => run.id === version?.runId && run.status !== "rolled_back") &&
    rewindFileRestore({
      projection,
      checkpoint: projection.checkpoints.find((entry) => entry.id === version?.checkpointId),
      taskFolder: undefined,
    }) === "files";
  const canPull = canvas.canEdit && !historical && !restoring && !canvas.runningNodes.has(card.id);
  return (
    <CanvasCard
      label={card.title ?? <T>Diff</T>}
      nodeId={card.id}
      kind="diff"
      copyText={
        version && owner
          ? async () => {
              const data = await readCheckpointDiff({
                environmentId: canvas.environmentId,
                threadId: owner,
                ...canvasDiffRange(version),
              });
              return turnDiffSections(data, "")
                .map((section) => section.diff)
                .join("\n");
            }
          : undefined
      }
      selected={selected || canvas.selectedSlices.some(({ nodeId }) => nodeId === card.id)}
      explicitHeight={hasHeight}
      input
      contextSource={canPull}
      changesInput
      onPull={
        canvas.canEdit
          ? () =>
              void canvas.pullSlices([
                { nodeId: card.id, selector: wholeCard, label: card.title ?? gt`Diff` },
              ])
          : undefined
      }
      pullDisabled={!canPull}
      actions={<CanvasPanelButtons card={card} version={version} />}
    >
      <div
        className={cn(
          // oxlint-disable-next-line shadcn/no-unknown-classes -- React Flow leaves patch selection to the card.
          "nodrag nopan overflow-auto",
          hasHeight ? "min-h-0 flex-1" : "max-h-128",
        )}
      >
        <div className="flex flex-wrap items-center gap-1 border-b border-border px-3 py-2">
          {versions.map(({ version: number }) => (
            <Button
              key={number}
              size="xs"
              variant={number === active ? "default" : "outline"}
              aria-label={
                number === active ? gt`v${{ number }} is active` : gt`Inspect v${{ number }}`
              }
              aria-pressed={number === version?.version}
              data-pressed={(number === version?.version && number !== active) || undefined}
              onClick={() => setInspected(number === active ? undefined : number)}
            >
              {gt`v${{ number }}`}
            </Button>
          ))}
          {historical && canRestore && (
            <Button
              size="xs"
              variant="ghost-muted"
              disabled={restoring || canvas.runningNodes.has(card.id)}
              onClick={async () => {
                if (
                  !(await requestConfirmDialog(
                    gt`Restore this version? This also rewinds the thread and undoes your own file edits.`,
                    { variant: "destructive", initialFocus: "cancel" },
                  ))
                )
                  return;
                setRestoring(true);
                const restored = await canvas.rollbackDiff({
                  nodeId: card.id,
                  version: version.version,
                });
                if (restored) setInspected(undefined);
                setRestoring(false);
              }}
            >
              {restoring ? gt`Restoring…` : gt`Restore v${{ number: version.version }}`}
            </Button>
          )}
        </div>
        {version && (
          <DiffVersion key={version.version} card={card} version={version} canPull={canPull} />
        )}
      </div>
      <TuckedPromptChips nodeId={card.id} />
    </CanvasCard>
  );
});
