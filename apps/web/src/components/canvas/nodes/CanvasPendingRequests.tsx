import {
  buildPendingUserInputAnswers,
  isPendingUserInputOptionSelected,
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
  type PendingUserInputDraftAnswer,
} from "@t3tools/client-runtime/state/pending-user-input";
import { seedUserInputDraftAnswers } from "@t3tools/client-runtime/state/thread-requests";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope, type ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { CircleIcon, CircleDotIcon } from "lucide-react";
import { useState } from "react";
import { ChildThreadApprovals, ThreadApproval } from "~/components/chat/ChildThreadApprovals";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { CheckboxMark } from "~/components/ui/checkbox";
import { Input } from "~/components/ui/input";
import { derivePendingUserInputProgress } from "~/pendingUserInput";
import type { PendingApproval, PendingUserInput } from "~/session-logic";
import { useEnvironmentScope } from "~/state/session";
import { threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";

function CanvasQuestion({
  threadRef,
  prompt,
}: {
  threadRef: ScopedThreadRef;
  prompt: PendingUserInput;
}) {
  const gt = useGT();
  const { environmentId, threadId } = threadRef;
  const allowed = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const respond = useOrchestrationCommand(threadEnvironment.respondToUserInput, {
    reportFailure: false,
  });
  const dismiss = useAtomCommand(threadEnvironment.dismissUserInput, { reportFailure: false });
  const [index, setIndex] = useState(0);
  const [drafts, setDrafts] = useState<Record<string, PendingUserInputDraftAnswer>>(() =>
    seedUserInputDraftAnswers(prompt.questions, {}),
  );
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const progress = derivePendingUserInputProgress(prompt.questions, drafts, index);
  const question = progress.activeQuestion;
  if (!question) return null;
  const stale = prompt.responseCapability === "not_resumable";
  const disabled = sending || !allowed || stale;
  const update = (draft: PendingUserInputDraftAnswer) => {
    setDrafts({ ...drafts, [question.id]: draft });
    setError(null);
  };
  const submit = async (action: "answer" | "dismiss") => {
    if (sending || !allowed) return;
    const answers =
      action === "answer" ? buildPendingUserInputAnswers(prompt.questions, drafts) : undefined;
    if (answers === null || (action === "answer" && stale)) return;
    const input = { threadId, requestId: prompt.requestId };
    setSending(true);
    setError(null);
    const result =
      answers === undefined
        ? await dismiss({ environmentId, input })
        : await respond({ environmentId, input: { ...input, answers } });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      setError(
        failure instanceof Error
          ? failure.message
          : action === "dismiss"
            ? gt`Failed to dismiss the question.`
            : gt`Failed to submit answers.`,
      );
    }
    setSending(false);
  };

  return (
    <section className="space-y-2 text-xs wrap-anywhere">
      <div className="flex items-center justify-between gap-2 font-medium">
        <span>{question.header}</span>
        {prompt.questions.length > 1 && (
          <span className="shrink-0 tabular-nums">
            {progress.questionIndex + 1}/{prompt.questions.length}
          </span>
        )}
      </div>
      <p className="select-text whitespace-pre-wrap">{question.question}</p>
      {stale && (
        <p className="text-warning-foreground">
          <T>Provider process is gone. Stop this run and try again.</T>
        </p>
      )}
      <div className="space-y-1">
        {question.options.map((option) => {
          const value = option.value ?? option.label;
          const selected = isPendingUserInputOptionSelected(question, progress.activeDraft, value);
          const Radio = selected ? CircleDotIcon : CircleIcon;
          return (
            <button
              key={value}
              type="button"
              aria-pressed={selected}
              disabled={disabled}
              className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-muted aria-pressed:bg-warning/15 disabled:opacity-60"
              onClick={() =>
                update(togglePendingUserInputOptionSelection(question, progress.activeDraft, value))
              }
            >
              {question.multiSelect ? (
                <CheckboxMark checked={selected} variant="contrast" />
              ) : (
                <Radio className="size-4 shrink-0" aria-hidden />
              )}
              <span>
                {option.label}
                {option.description && option.description !== option.label && (
                  <span className="block text-muted-foreground">{option.description}</span>
                )}
              </span>
            </button>
          );
        })}
      </div>
      {question.allowCustomAnswer !== false && (
        <Input
          size="compact"
          aria-label={gt`Custom answer`}
          placeholder={gt`Type your answer…`}
          disabled={disabled}
          value={progress.customAnswer}
          onKeyDown={(event) => event.stopPropagation()}
          onChange={(event) =>
            update(
              setPendingUserInputCustomAnswer(
                question,
                progress.activeDraft,
                event.currentTarget.value,
              ),
            )
          }
        />
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-1.5">
        {prompt.dismissible && (
          <Button
            size="xs"
            variant="ghost"
            disabled={!allowed || sending}
            onClick={() => void submit("dismiss")}
          >
            <T>Dismiss</T>
          </Button>
        )}
        {progress.questionIndex > 0 && (
          <Button
            size="xs"
            variant="outline"
            disabled={sending}
            onClick={() => setIndex(progress.questionIndex - 1)}
          >
            <T>Back</T>
          </Button>
        )}
        {progress.isLastQuestion ? (
          <Button
            size="xs"
            disabled={disabled || !progress.isComplete}
            onClick={() => void submit("answer")}
          >
            {gt`Submit`}
          </Button>
        ) : (
          <Button
            size="xs"
            disabled={disabled || !progress.canAdvance}
            onClick={() => setIndex(progress.questionIndex + 1)}
          >
            <T>Next</T>
          </Button>
        )}
      </div>
    </section>
  );
}

export function CanvasPendingRequests({
  threadRef,
  approvals,
  prompt,
}: {
  threadRef: ScopedThreadRef;
  approvals: readonly PendingApproval[];
  prompt: PendingUserInput | undefined;
}) {
  const approval = approvals[0];
  return (
    <div
      data-canvas-skip-read=""
      // oxlint-disable-next-line shadcn/no-unknown-classes -- React Flow leaves the request controls to the card.
      className="nodrag nopan min-h-0 max-h-96 space-y-2 overflow-auto rounded-b-xl border-t border-warning/30 bg-warning/5 p-3"
    >
      {approvals.length > 1 && <Badge variant="warning">{approvals.length}</Badge>}
      {approval && (
        <ThreadApproval key={approval.requestId} thread={threadRef} approval={approval} />
      )}
      <ChildThreadApprovals threadRef={threadRef} />
      {prompt && <CanvasQuestion key={prompt.requestId} threadRef={threadRef} prompt={prompt} />}
    </div>
  );
}
