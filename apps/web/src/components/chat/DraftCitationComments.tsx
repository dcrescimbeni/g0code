import type { AssistantCitation } from "@t3tools/contracts";
import {
  assistantCitationHrefs,
  parseAssistantCitationHref,
} from "@t3tools/shared/assistantCitations";
import { createContext, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { useComposerDraftStore, type ComposerThreadTarget } from "~/composerDraftStore";
import type { ComposerHandleRef } from "~/composerHandleContext";

export const DraftCommentContext = createContext<{
  comments: AssistantCitation[];
  composerRef: ComposerHandleRef;
} | null>(null);

export function DraftCitationComments({
  target,
  composerRef,
  children,
}: {
  target: ComposerThreadTarget;
  composerRef: ComposerHandleRef;
  children: ReactNode;
}) {
  // Only changes to the quotes themselves should update the timeline as the user types.
  const sources = useComposerDraftStore(
    useShallow((store) => {
      const prompt = store.getComposerDraft(target)?.prompt;
      return prompt ? assistantCitationHrefs(prompt) : [];
    }),
  );
  const comments = sources.flatMap((href) => {
    const citation = parseAssistantCitationHref(href);
    return citation ? [citation] : [];
  });
  return <DraftCommentContext value={{ comments, composerRef }}>{children}</DraftCommentContext>;
}
