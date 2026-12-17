import { useAtomValue } from "@effect/atom-react";
import { splitFilePathPosition } from "@t3tools/shared/fileLinks";
import { msg, T, useGT, useMessages } from "gt-react";
import { useState, type KeyboardEvent, type ReactNode } from "react";

import type { MessageResolver } from "~/i18n/messages";

import { useActiveProjectTarget, type ActiveProjectTarget } from "~/hooks/useActiveProjectTarget";
import { useTheme } from "~/hooks/useTheme";
import { useRightPanelStore } from "~/rightPanelStore";
import { primaryServerKeybindingsAtom } from "~/state/server";

import { PierreEntryIcon } from "../chat/PierreEntryIcon";
import { CommandPaletteContent } from "../CommandPaletteContent";
import { type CommandPaletteActionItem, type CommandPaletteGroup } from "../CommandPalette.logic";
import { CommandPaletteResults } from "../CommandPaletteResults";
import { Kbd, KbdGroup } from "../ui/kbd";
import {
  getProjectFilePickerMatches,
  groupMatchRanges,
  PROJECT_FILE_PICKER_RESULT_LIMIT,
  type ProjectFilePickerMatch,
} from "./ProjectFilePicker.logic";
import { useProjectFilePickerQuery } from "./projectFilesQueryState";

interface ProjectFilePickerProps {
  readonly setOpen: (open: boolean) => void;
}

function HighlightedFuzzyText(props: {
  readonly active: boolean;
  readonly indices: ReadonlyArray<number>;
  readonly value: string;
}) {
  if (!props.active) return props.value;

  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const [start, end] of groupMatchRanges(props.indices)) {
    if (cursor < start) parts.push(props.value.slice(cursor, start));
    parts.push(
      <strong className="font-semibold text-foreground" key={start}>
        {props.value.slice(start, end)}
      </strong>,
    );
    cursor = end;
  }
  if (cursor < props.value.length) parts.push(props.value.slice(cursor));

  return <span className="text-muted-foreground">{parts}</span>;
}

function getEmptyStateMessage(
  query: string,
  error: string | null,
  isPending: boolean,
  resolve: MessageResolver,
): string {
  if (error) return error;
  const isSearching = query.trim().length > 0;
  if (isPending)
    return isSearching
      ? resolve(msg("Searching workspace files…"))
      : resolve(msg("Indexing workspace files…"));
  return isSearching ? resolve(msg("No matching files.")) : resolve(msg("No files found."));
}

function EmptyProjectFilePicker() {
  const gt = useGT();
  return (
    <CommandPaletteContent
      aria-label={gt`File picker`}
      escapeLabel={gt({ context: "button, leaves the file picker" })`Back`}
      footerActionLabel={gt`Open file`}
      inputProps={{ disabled: true, placeholder: gt`Search files…` }}
      mode="none"
      testId="project-file-picker"
      value=""
    >
      <div className="py-10 text-center text-sm text-muted-foreground">
        <T>Open a project to search its files.</T>
      </div>
    </CommandPaletteContent>
  );
}

function OpenProjectFilePicker(props: ProjectFilePickerProps & { target: ActiveProjectTarget }) {
  const { target } = props;
  const gt = useGT();
  const messages = useMessages();
  const [query, setQuery] = useState("");
  const [highlightedItemValue, setHighlightedItemValue] = useState<string | null>(null);
  const parsedQuery = splitFilePathPosition(query.trim());
  const searchQuery = parsedQuery.path;
  const lineBadge =
    parsedQuery.line !== undefined
      ? `L${parsedQuery.line}${parsedQuery.endLine && parsedQuery.endLine > parsedQuery.line ? `–${parsedQuery.endLine}` : ""}`
      : null;
  const result = useProjectFilePickerQuery(
    target.environmentId,
    target.cwd,
    searchQuery,
    PROJECT_FILE_PICKER_RESULT_LIMIT,
    undefined,
    messages,
  );
  const { resolvedTheme } = useTheme();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const serverMatches = getProjectFilePickerMatches(result.entries, result.matchedQuery);
  const hasMatchedQuery = /\S/.test(result.matchedQuery);
  const referencedPaths = target.referencedPaths;
  const boardMatches: ProjectFilePickerMatch[] = [];
  const boardMatchPaths = new Set<string>();
  if (referencedPaths && referencedPaths.size > 0) {
    for (const match of serverMatches) {
      if (!referencedPaths.has(match.path)) continue;
      boardMatches.push(match);
      boardMatchPaths.add(match.path);
    }
    const extraBoardEntries = [...referencedPaths]
      .filter((path) => !boardMatchPaths.has(path))
      .map((path) => ({ path, kind: "file" as const }));
    if (extraBoardEntries.length > 0) {
      for (const match of getProjectFilePickerMatches(
        extraBoardEntries,
        result.matchedQuery,
        extraBoardEntries.length,
        true,
      )) {
        boardMatches.push(match);
        boardMatchPaths.add(match.path);
      }
    }
  }
  const otherMatches =
    boardMatchPaths.size > 0
      ? serverMatches.filter((match) => !boardMatchPaths.has(match.path))
      : serverMatches;

  const openPath = (path: string, options?: { readonly dock?: boolean }) => {
    if (target.openFile) {
      target.openFile(
        {
          path,
          ...(parsedQuery.line !== undefined && { line: parsedQuery.line }),
          ...(parsedQuery.endLine !== undefined && { endLine: parsedQuery.endLine }),
          ...(parsedQuery.column !== undefined && { column: parsedQuery.column }),
        },
        options,
      );
      return;
    }
    if (parsedQuery.line !== undefined) {
      if (parsedQuery.endLine !== undefined) {
        useRightPanelStore
          .getState()
          .openFile(target.threadRef, path, parsedQuery.line, parsedQuery.endLine);
      } else {
        useRightPanelStore.getState().openFile(target.threadRef, path, parsedQuery.line);
      }
      return;
    }
    useRightPanelStore.getState().openFile(target.threadRef, path);
  };

  const toItem = (match: ProjectFilePickerMatch): CommandPaletteActionItem => ({
    kind: "action",
    value: `file:${match.path}`,
    searchTerms: [match.name, match.path],
    title: (
      <HighlightedFuzzyText
        active={hasMatchedQuery}
        value={match.name}
        indices={match.nameMatchIndices}
      />
    ),
    description: (
      <HighlightedFuzzyText
        active={hasMatchedQuery}
        value={match.path}
        indices={match.pathMatchIndices}
      />
    ),
    ...(lineBadge !== null && {
      titleTrailingContent: (
        <span className="ms-auto shrink-0 rounded-md bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
          {lineBadge}
        </span>
      ),
    }),
    icon: <PierreEntryIcon pathValue={match.path} kind="file" theme={resolvedTheme} />,
    run: async () => {
      openPath(match.path);
    },
  });

  const boardItems = boardMatches.map(toItem);
  const otherItems = otherMatches.map(toItem);
  const items = [...boardItems, ...otherItems];
  const groups: CommandPaletteGroup[] = [];
  if (boardItems.length > 0) {
    groups.push({ value: "board-files", label: gt`On this board`, items: boardItems });
  }
  if (otherItems.length > 0) {
    groups.push({ value: "project-files", label: target.projectName, items: otherItems });
  }

  // Kept rows never re-trigger the primitive's auto-highlight event, so default to the first row.
  const activeItemValue = items.some((item) => item.value === highlightedItemValue)
    ? highlightedItemValue
    : (items[0]?.value ?? null);

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (
      !target.openFile ||
      event.key !== "Enter" ||
      !event.shiftKey ||
      event.nativeEvent.isComposing ||
      !activeItemValue?.startsWith("file:")
    ) {
      return;
    }
    const path = activeItemValue.slice("file:".length);
    if (result.isPending && !boardMatchPaths.has(path)) return;
    event.preventDefault();
    event.stopPropagation();
    props.setOpen(false);
    openPath(path, { dock: true });
  };

  const emptyStateMessage = getEmptyStateMessage(
    searchQuery,
    result.error,
    result.isPending,
    messages,
  );

  return (
    <CommandPaletteContent
      aria-label={gt`File picker`}
      autoHighlight="always"
      escapeLabel={gt({ context: "button, leaves the file picker" })`Back`}
      footerActionLabel={gt`Open file`}
      footerTrailing={
        target.openFile ? (
          <KbdGroup>
            <Kbd>⇧</Kbd>
            <Kbd>↵</Kbd>
            <span>
              <T>Dock to side</T>
            </span>
          </KbdGroup>
        ) : undefined
      }
      inputProps={{
        placeholder: gt`Search files…`,
        onKeyDown: handleKeyDown,
      }}
      mode="none"
      items={items.map((item) => item.value)}
      onItemHighlighted={(value) => {
        setHighlightedItemValue(typeof value === "string" ? value : null);
      }}
      onValueChange={(value) => {
        setHighlightedItemValue(null);
        setQuery(value);
      }}
      panelSize="tall-list"
      testId="project-file-picker"
      value={query}
    >
      <CommandPaletteResults
        groups={groups}
        highlightedItemValue={activeItemValue}
        isActionsOnly={false}
        keybindings={keybindings}
        onExecuteItem={(item) => {
          if (item.kind !== "action") return;
          const path = item.value.startsWith("file:") ? item.value.slice("file:".length) : null;
          if (result.isPending && (!path || !boardMatchPaths.has(path))) return;
          props.setOpen(false);
          void item.run();
        }}
        emptyStateMessage={emptyStateMessage}
      />
    </CommandPaletteContent>
  );
}

export function ProjectFilePicker(props: ProjectFilePickerProps) {
  const target = useActiveProjectTarget();

  if (!target) {
    return <EmptyProjectFilePicker />;
  }

  return <OpenProjectFilePicker setOpen={props.setOpen} target={target} />;
}
