import { useAssetUrls } from "~/assets/assetUrls";
import { canvasReviewComments } from "../canvasAnnotations";
import { previewAnnotationFromRecord } from "~/lib/composerContextRecords";
import {
  collectInlineContextIds,
  ensureInlineContextReferences,
  removeInlineContextReference,
  stripInlineContextReferences,
} from "~/lib/composerContextReferences";
import { CanvasPanelButtons } from "../CanvasPanelButtons";
import {
  resolveProviderSkillsForCwd,
  resolveProviderSlashCommandsForCwd,
} from "@t3tools/client-runtime/providerSkills";
import {
  CANVAS_IMAGE_ASPECT_RATIOS,
  type ModelSelection,
  type ServerProviderSkill,
  type ServerProviderSlashCommand,
} from "@t3tools/contracts";
import { briefMention } from "@t3tools/shared/canvasGraph";
import { createModelSelection } from "@t3tools/shared/model";
import type { NodeProps } from "@xyflow/react";
import { T, useGT, useMessages } from "gt-react";
import { ArrowUpIcon, PencilIcon, ImagePlusIcon, SquareIcon, XIcon } from "lucide-react";
import { memo, useState } from "react";

import { composerContextRecordsFromDraft } from "~/components/composerContextPresentation";
import { CollapsedComposerPromptPreview } from "~/components/chat/CollapsedComposerPromptPreview";
import {
  ComposerEffortColumn,
  ComposerTraitsFooter,
  describeComposerEffort,
} from "~/components/chat/ComposerModelEffort";
import { resolveModelPickerSelectedModel } from "~/components/chat/ModelPickerContent";
import { ProviderInstanceIcon } from "~/components/chat/ProviderInstanceIcon";
import { ProviderModelPicker } from "~/components/chat/ProviderModelPicker";
import { getTriggerDisplayModelName } from "~/components/chat/providerIconUtils";
import type { TraitsSelectionInput } from "~/components/chat/TraitsPicker";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import type { AppModelOption } from "~/modelSelection";
import { isProviderInstancePickerReady } from "~/providerInstances";
import { Spinner } from "~/components/ui/spinner";
import { useTheme } from "~/hooks/useTheme";
import { cn } from "~/lib/utils";
import { useEnvironmentThread } from "~/state/threads";

import { useCanvas, useCanvasSelectorLabel, type FlowCanvasNode } from "../canvasContext";
import { canResumeCanvasThread, hotResumeSource } from "@t3tools/shared/canvasGraph";
import { CanvasCard } from "./CanvasCard";
import { CanvasPromptComposer } from "./CanvasPromptComposer";

const EMPTY_SKILLS: ReadonlyArray<ServerProviderSkill> = [];
const EMPTY_SLASH_COMMANDS: ReadonlyArray<ServerProviderSlashCommand> = [];

function imagePicker(
  canvas: ReturnType<typeof useCanvas>,
  references: boolean,
  selected: ModelSelection | undefined,
) {
  const modelOptionsByInstance = new Map<ModelSelection["instanceId"], AppModelOption[]>();
  const instanceEntries = canvas.instanceEntries.filter((entry) => {
    if (!isProviderInstancePickerReady(entry)) return false;
    const compatible = new Set(
      entry.models
        .filter(
          (model) =>
            model.imageGeneration === "references" ||
            (!references && model.imageGeneration === "prompt"),
        )
        .map((model) => model.slug),
    );
    const options = canvas.modelOptionsByInstance
      .get(entry.instanceId)
      ?.filter((option) => compatible.has(option.slug) && !option.isUnavailable);
    if (!options?.length) return false;
    modelOptionsByInstance.set(entry.instanceId, options);
    return true;
  });
  const preferred = [selected, canvas.lastImageModel, canvas.defaultModelSelection].find(
    (candidate) =>
      candidate &&
      modelOptionsByInstance
        .get(candidate.instanceId)
        ?.some(({ slug }) => slug === candidate.model),
  );
  const first = instanceEntries[0];
  const models = first && modelOptionsByInstance.get(first.instanceId);
  const fallback = models?.find((option) => option.isDefault) ?? models?.[0];
  return {
    instanceEntries,
    modelOptionsByInstance,
    selection:
      preferred ??
      (first && fallback ? createModelSelection(first.instanceId, fallback.slug) : null),
  };
}

export const PromptNode = memo(function PromptNode({
  data: { card, autoEdit, hasHeight },
  selected,
}: NodeProps<FlowCanvasNode>) {
  const gt = useGT();
  const messages = useMessages();
  const { resolvedTheme } = useTheme();
  const canvas = useCanvas();
  const selectorLabel = useCanvasSelectorLabel();
  const [draft, setDraft] = useState<string>();
  const [model, setModel] = useState<ModelSelection>();
  const [editing, setEditing] = useState(false);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [dispatching, setDispatching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [removed, setRemoved] = useState<ReadonlySet<string>>(() => new Set());
  const annotations = (card.annotations ?? []).filter((a) => !removed.has(a.record.contextId));
  const screenshots = annotations.flatMap(({ record, screenshot }) =>
    record.kind === "preview-annotation" && screenshot
      ? [{ id: record.annotationId, attachmentId: screenshot.id }]
      : [],
  );
  const urls = useAssetUrls(
    canvas.environmentId,
    screenshots.map(({ attachmentId }) => ({ _tag: "attachment", attachmentId })),
  );
  const contextRecords = composerContextRecordsFromDraft({
    screenshotUrls: new Map(screenshots.flatMap(({ id }, i) => (urls[i] ? [[id, urls[i]]] : []))),
    terminalContexts: [],
    reviewComments: canvasReviewComments({ ...card, annotations }),
    previewAnnotations: annotations.flatMap(({ record }) =>
      record.kind === "preview-annotation" ? [previewAnnotationFromRecord(record)] : [],
    ),
  });
  const raw = draft ?? card.promptText ?? "";
  const current = collectInlineContextIds(raw).reduce(
    (text, id) => (contextRecords.has(id) ? text : removeInlineContextReference(text, id).prompt),
    raw,
  );
  const prompt = ensureInlineContextReferences(
    current,
    annotations.map(({ record }) => record),
  );
  const plainText = (text: string) =>
    collectInlineContextIds(text).length > 0 ? stripInlineContextReferences(text).trimEnd() : text;
  const incoming = canvas.incomingById.get(card.id) ?? [];
  const imagePrompt = card.imageAspectRatio !== undefined;
  const references = incoming.some(
    (edge) => canvas.nodesById.get(edge.sourceNodeId)?.kind === "image",
  );
  const { selection, instanceEntries, modelOptionsByInstance } = imagePrompt
    ? imagePicker(canvas, references, model ?? card.modelSelection)
    : {
        selection: model ?? card.modelSelection ?? canvas.defaultModelSelection,
        instanceEntries: canvas.instanceEntries,
        modelOptionsByInstance: canvas.modelOptionsByInstance,
      };
  const activeEntry = selection
    ? (instanceEntries.find((entry) => entry.instanceId === selection.instanceId) ?? null)
    : null;
  const skills = activeEntry?.snapshot
    ? resolveProviderSkillsForCwd(activeEntry.snapshot, canvas.cwd ?? null)
    : EMPTY_SKILLS;
  const slashCommands = activeEntry?.snapshot
    ? resolveProviderSlashCommandsForCwd(activeEntry.snapshot, canvas.cwd ?? null)
    : EMPTY_SLASH_COMMANDS;
  const source = imagePrompt
    ? undefined
    : hotResumeSource(
        incoming.map((edge) => ({ edge, source: canvas.nodesById.get(edge.sourceNodeId) })),
      );
  const backing = useEnvironmentThread(canvas.environmentId, source?.backingThreadId ?? null);
  const resume = canResumeCanvasThread(
    source,
    backing.data._tag === "Some" ? backing.data.value : undefined,
    canvas.projectId,
  );
  const isRunActive = canvas.runningNodes.has(card.id);
  const running = dispatching || isRunActive;
  const stopping = canvas.cancellingNodes.has(card.id);
  const canStop = isRunActive && canvas.canCancelRun;
  const outputs = canvas.outputsBySource.get(card.id) ?? [];
  const lastOutputStatus = outputs.at(-1)?.toolSummary?.status;
  const lastOutputIncomplete = lastOutputStatus === "failed" || lastOutputStatus === "interrupted";
  const isSent = outputs.length > 0 && !card.runError && !error && !lastOutputIncomplete;
  const showEditor = !isSent || editing;
  const change = canvas.changesBySource
    .get(card.id)
    ?.findLast(
      (edge) =>
        edge.toolSummary?.status === "completed" &&
        !canvas.nodesById.get(edge.targetNodeId)?.collapsed,
    );
  const ready = !running && canvas.canRun && !!selection && !!prompt.trim();

  const commitModel = (next: ModelSelection) => {
    setModel(next);
    void canvas.savePrompt(card.id, { modelSelection: next }).then((saved) => {
      if (saved) setModel((current) => (current === next ? undefined : current));
    });
  };

  const traitsInput: TraitsSelectionInput | null =
    selection && activeEntry
      ? {
          provider: activeEntry.driverKind,
          instanceId: selection.instanceId,
          models: activeEntry.models,
          model: selection.model,
          modelOptions: selection.options ?? [],
          allowPromptInjectedEffort: false,
          onModelOptionsChange: (options) => {
            if (running || !canvas.canEdit) return;
            commitModel(createModelSelection(selection.instanceId, selection.model, options));
          },
        }
      : null;
  const effort = describeComposerEffort(traitsInput, canvas.effortDisplay, "sm", messages);
  const resolvedModelOption =
    selection && activeEntry
      ? resolveModelPickerSelectedModel({
          driverKind: activeEntry.driverKind,
          model: selection.model,
          options: modelOptionsByInstance.get(selection.instanceId) ?? [],
        })
      : undefined;
  const modelLabel = resolvedModelOption
    ? getTriggerDisplayModelName(resolvedModelOption, activeEntry?.driverKind)
    : selection?.model;

  const run = async () => {
    if (!ready || !selection) return;
    setDispatching(true);
    setError(null);
    const runError = await canvas.runPrompt(card.id, plainText(prompt), selection);
    setError(runError);
    setDispatching(false);
    if (runError === null) {
      setDraft(undefined);
      setEditing(false);
    }
  };

  const cancelEdit = () => {
    setDraft(undefined);
    setEditing(false);
  };

  const stop = async () => {
    if (!canStop || stopping) return;
    const stopped = await canvas.cancelRun(card.id);
    if (stopped && outputs.length > 1) setEditing(true);
  };

  const isPanelTarget = !isSent && canvas.panelTargetId === card.id;
  return (
    <CanvasCard
      copyText={plainText(prompt)}
      label={
        <Badge variant={isPanelTarget ? "default" : "outline"}>
          {imagePrompt ? <T>Image prompt</T> : <T>Prompt</T>}
        </Badge>
      }
      actions={
        <>
          {!isSent && <CanvasPanelButtons card={card} />}
          {card.imageAspectRatio ? (
            <Select
              value={card.imageAspectRatio}
              disabled={!canvas.canEdit || !showEditor || running}
              onValueChange={(value) => {
                if (value) void canvas.savePrompt(card.id, { imageAspectRatio: value });
              }}
            >
              <SelectTrigger size="compact" variant="ghost" aria-label={gt`Aspect ratio`}>
                <SelectValue>
                  {card.imageAspectRatio === "auto" ? gt`Auto` : card.imageAspectRatio}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {CANVAS_IMAGE_ASPECT_RATIOS.map((ratio) => (
                  <SelectItem key={ratio} value={ratio}>
                    {ratio === "auto" ? gt`Auto` : ratio}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          ) : (
            <Badge variant={resume ? "default" : "secondary"}>
              {source &&
              (backing.status === "empty" ||
                backing.status === "cached" ||
                backing.status === "synchronizing")
                ? gt`Checking context…`
                : resume
                  ? gt`Resume Hot`
                  : gt`Fresh Scoped`}
            </Badge>
          )}
        </>
      }
      nodeId={card.id}
      kind="prompt"
      selected={selected}
      explicitHeight={hasHeight}
      input
      changesOutput
    >
      <div
        className={cn(
          // oxlint-disable-next-line shadcn/no-unknown-classes -- React Flow uses these classes to keep editing gestures inside the card.
          "nodrag nopan space-y-3 p-3",
          hasHeight && "flex min-h-0 flex-1 flex-col",
        )}
      >
        {incoming.length > 0 && (
          <ul className="flex shrink-0 flex-wrap gap-1">
            {incoming.map((edge) => {
              const source = canvas.nodesById.get(edge.sourceNodeId);
              const slicedNote =
                source?.kind === "note" &&
                (edge.selector?.kind === "markdown_blocks" ||
                  edge.selector?.kind === "markdown_span");
              return (
                <li
                  key={edge.id}
                  className="flex max-w-full items-center gap-1 rounded-md bg-muted px-2 text-xs"
                >
                  <span className="truncate">{selectorLabel(edge.selector, source)}</span>
                  {slicedNote && (
                    <span className="max-w-1/2 truncate border-l border-border pl-1 text-muted-foreground">
                      {source.title || gt`Untitled note`}
                    </span>
                  )}
                  {canvas.canEdit && (
                    <Button
                      size="icon-xs"
                      variant="ghost-muted"
                      aria-label={gt`Remove context wire`}
                      onClick={() => canvas.deleteEdge(edge)}
                    >
                      <XIcon />
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {showEditor ? (
          <CanvasPromptComposer
            briefCount={canvas.briefCount}
            nodeId={card.id}
            environmentId={canvas.environmentId}
            cwd={canvas.cwd}
            provider={activeEntry?.driverKind ?? null}
            skills={skills}
            slashCommands={slashCommands}
            value={prompt}
            disabled={running}
            readOnly={!canvas.canEdit}
            explicitHeight={hasHeight}
            imagePrompt={imagePrompt}
            autoFocus={editing || !!autoEdit}
            sendShortcut={canvas.sendShortcut}
            richTextEnabled={canvas.richTextEnabled}
            showSkillsInSlashMenu={canvas.showSkillsInSlashMenu}
            resolvedTheme={resolvedTheme}
            contextRecords={contextRecords}
            onChange={(nextValue) => {
              setDraft(nextValue);
              if (!annotations.length) return;
              const ids = new Set(collectInlineContextIds(nextValue));
              const remaining = annotations.filter((a) => ids.has(a.record.contextId));
              if (remaining.length === annotations.length) return;
              const deleted: string[] = annotations
                .filter((a) => !ids.has(a.record.contextId))
                .map((a) => a.record.contextId);
              setRemoved(new Set([...removed, ...deleted]));
              void canvas.savePrompt(card.id, { annotations: remaining }).then(() => {
                setRemoved(
                  (current) => new Set([...current].filter((id) => !deleted.includes(id))),
                );
              });
            }}
            onBlurSave={(currentValue) => {
              if (running || draft === undefined) return;
              if (plainText(currentValue) === (card.promptText ?? "")) {
                setDraft(undefined);
                return;
              }
              void canvas
                .savePrompt(card.id, { promptText: plainText(currentValue) })
                .then((saved) => {
                  if (saved)
                    setDraft((current) => (current === currentValue ? undefined : current));
                });
            }}
            onSubmit={() => void run()}
            {...(isSent ? { onCancel: cancelEdit } : {})}
            onOpenModelPicker={() => setModelPickerOpen(true)}
          />
        ) : (
          <div
            className={cn(
              // oxlint-disable-next-line shadcn/no-unknown-classes -- React Flow leaves text selection and wheel scrolling to the card.
              "nowheel select-text overflow-y-auto whitespace-pre-wrap wrap-anywhere text-sm leading-relaxed text-foreground",
              hasHeight ? "min-h-0 flex-1" : "max-h-64",
            )}
          >
            <CollapsedComposerPromptPreview
              canvas
              prompt={prompt}
              skills={skills}
              contextRecords={contextRecords}
              theme={resolvedTheme}
            />
          </div>
        )}
        {showEditor && briefMention.test(prompt) && (
          <div className="text-xs text-muted-foreground">
            {canvas.briefCount ? gt`@brief · All entries and quotes` : gt`@brief is empty`}
          </div>
        )}
        <footer className="flex shrink-0 items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            {showEditor ? (
              selection ? (
                <ProviderModelPicker
                  environmentId={canvas.environmentId}
                  workspaceCwd={canvas.cwd ?? null}
                  activeInstanceId={selection.instanceId}
                  model={selection.model}
                  lockedProvider={null}
                  instanceEntries={instanceEntries}
                  modelOptionsByInstance={modelOptionsByInstance}
                  disabled={running || !canvas.canEdit}
                  open={modelPickerOpen}
                  onOpenChange={setModelPickerOpen}
                  triggerClassName="group/model-trigger max-w-full"
                  triggerSuffix={effort.suffix}
                  triggerDetail={effort.detail}
                  effortColumn={<ComposerEffortColumn traits={traitsInput} />}
                  footer={<ComposerTraitsFooter traits={traitsInput} />}
                  onInstanceModelChange={(instanceId, selectedModel) => {
                    const next =
                      selection.instanceId === instanceId && selection.model === selectedModel
                        ? selection
                        : createModelSelection(
                            instanceId,
                            selectedModel,
                            canvas.getRememberedModelOptions(instanceId, selectedModel),
                          );
                    commitModel(next);
                  }}
                />
              ) : (
                <span className="text-xs text-muted-foreground">
                  {imagePrompt
                    ? references
                      ? gt`No generator supports reference images`
                      : gt`No image generator available`
                    : gt`No model available`}
                </span>
              )
            ) : (
              <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                {activeEntry && (
                  <ProviderInstanceIcon
                    driverKind={activeEntry.driverKind}
                    displayName={activeEntry.displayName}
                    accentColor={activeEntry.accentColor}
                    acpRegistryAgentId={activeEntry.acpRegistryAgentId}
                    acpRegistryIconUrl={activeEntry.acpRegistryIconUrl}
                    className="size-3.5 shrink-0"
                    iconClassName="size-3.5"
                  />
                )}
                <span className="min-w-0 truncate">{modelLabel ?? gt`No model available`}</span>
                {effort.suffix}
              </div>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {canvas.canEdit && !running && change && (
              <Button
                size="xs"
                variant="ghost-muted"
                onClick={() => void canvas.tuckPrompt(change)}
              >
                <T>Tuck</T>
              </Button>
            )}
            {showEditor ? (
              <>
                {isSent && !running && (
                  <Button size="xs" variant="ghost-muted" onClick={cancelEdit}>
                    <T>Cancel</T>
                  </Button>
                )}
                {canStop ? (
                  <Button
                    size="icon-sm-pill"
                    variant="destructive"
                    disabled={stopping}
                    aria-label={stopping ? gt`Stopping…` : gt`Stop generation`}
                    title={stopping ? gt`Stopping…` : gt`Stop generation`}
                    onClick={() => void stop()}
                  >
                    {stopping ? (
                      <Spinner size="xs" />
                    ) : (
                      <SquareIcon className="size-3 fill-current" />
                    )}
                  </Button>
                ) : (
                  <Button
                    size="icon-sm-pill"
                    disabled={!ready}
                    aria-label={
                      running ? gt`Running…` : imagePrompt ? gt`Generate image` : gt`Send prompt`
                    }
                    onClick={() => void run()}
                  >
                    {running ? (
                      <Spinner size="xs" />
                    ) : imagePrompt ? (
                      <ImagePlusIcon />
                    ) : (
                      <ArrowUpIcon />
                    )}
                  </Button>
                )}
              </>
            ) : (
              <>
                {running && (
                  <span className="text-xs text-muted-foreground">
                    {stopping ? (
                      <T>Stopping…</T>
                    ) : imagePrompt ? (
                      <T>Generating…</T>
                    ) : (
                      <T>Running…</T>
                    )}
                  </span>
                )}
                {canStop ? (
                  <Button
                    size="icon-sm-pill"
                    variant="destructive"
                    disabled={stopping}
                    aria-label={stopping ? gt`Stopping…` : gt`Stop generation`}
                    title={stopping ? gt`Stopping…` : gt`Stop generation`}
                    onClick={() => void stop()}
                  >
                    {stopping ? (
                      <Spinner size="xs" />
                    ) : (
                      <SquareIcon className="size-3 fill-current" />
                    )}
                  </Button>
                ) : (
                  running && <Spinner size="xs" aria-label={gt`Running…`} />
                )}
                {imagePrompt && !running && canvas.canEdit && (
                  <Button
                    size="xs"
                    variant="ghost-muted"
                    disabled={!ready}
                    onClick={() => void run()}
                  >
                    <T>Regenerate</T>
                  </Button>
                )}
                {canvas.canEdit && !running && (
                  <Button
                    size="xs"
                    variant="ghost-muted"
                    onClick={() => {
                      setEditing(true);
                    }}
                  >
                    <PencilIcon />
                    <T>Edit</T>
                  </Button>
                )}
              </>
            )}
          </div>
        </footer>
        {error || card.runError ? (
          <p role="alert" className="shrink-0 text-xs text-destructive">
            {error ?? card.runError}
          </p>
        ) : null}
      </div>
    </CanvasCard>
  );
});
