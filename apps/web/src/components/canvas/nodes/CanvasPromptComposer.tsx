import {
  getProviderSkillsForSlashMenu,
  getProviderSlashCommandsForSlashMenu,
} from "@t3tools/client-runtime/providerSkills";
import type {
  CanvasNodeId,
  EnvironmentId,
  ProviderDriverKind,
  ServerProviderSkill,
  ServerProviderSlashCommand,
} from "@t3tools/contracts";
import type { UnifiedSettings } from "@t3tools/contracts/settings";
import { serializeComposerFileLink } from "@t3tools/shared/composerTrigger";
import { formatProviderSkillDisplayName } from "@t3tools/shared/inlineSkills";
import { USAGE_LIMITS_COMMAND } from "@t3tools/shared/usageLimits";
import { useViewport } from "@xyflow/react";
import { useGT, useMessages } from "gt-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import type { ComposerDraftContextRecords } from "~/components/composerContextPresentation";
import {
  ComposerPromptEditorTiptap as ComposerPromptEditor,
  type ComposerPromptEditorHandle,
} from "~/components/ComposerPromptEditorTiptap";
import {
  ComposerCommandMenu,
  composerSuggestionOptionId,
  type ComposerCommandItem,
} from "~/components/chat/ComposerCommandMenu";
import { resolveComposerMenuActiveItemId } from "~/components/chat/composerMenuHighlight";
import {
  searchSlashCommandItems,
  slashCommandItemsForPromptPosition,
} from "~/components/chat/composerSlashCommandSearch";
import { useComposerTriggerState } from "~/components/chat/useComposerTriggerState";
import { usePortalContainer } from "~/components/ui/portal-container";
import {
  collapseExpandedComposerCursor,
  composerRequiresModifier,
  detectComposerTrigger,
  expandCollapsedComposerCursor,
  extendReplacementRangeForTrailingSpace,
  isPathSuggestionCurrent,
  replaceTextRange,
  type ComposerTrigger,
} from "~/composer-logic";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { basenameOfPath } from "~/pierre-icons";
import { searchProviderSkills } from "~/providerSkillSearch";
import { useComposerPathSearch } from "~/state/queries";

const THREAD_ONLY_SLASH_COMMANDS = new Set([
  "compact",
  "clear",
  "side",
  "btw",
  USAGE_LIMITS_COMMAND.name,
]);

type MenuPosition = {
  left: number;
  width: number;
  maxHeight: number;
  top?: number;
  bottom?: number;
};

function noop() {}

function detectCanvasTrigger(text: string, expandedCursor: number): ComposerTrigger | null {
  const trigger = detectComposerTrigger(text, expandedCursor);
  return trigger && trigger.kind !== "pull-request" ? trigger : null;
}

function menuPositionsEqual(a: MenuPosition, b: MenuPosition) {
  return (
    a.left === b.left &&
    a.width === b.width &&
    a.maxHeight === b.maxHeight &&
    a.top === b.top &&
    a.bottom === b.bottom
  );
}

function CanvasCommandMenuPortal({
  anchor,
  children,
}: {
  anchor: HTMLElement | null;
  children: React.ReactNode;
}) {
  const viewport = useViewport();
  const portalContainer = usePortalContainer();
  const [position, setPosition] = useState<MenuPosition | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- positions the portaled menu against the transformed React Flow node rect on pan, zoom, scroll, and resize
  useLayoutEffect(() => {
    if (!anchor || !Number.isFinite(viewport.x + viewport.y + viewport.zoom)) return;
    const view = anchor.ownerDocument.defaultView ?? window;
    const update = () => {
      const rect = anchor.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        setPosition(null);
        return;
      }
      const margin = 8;
      const width = Math.min(
        Math.max(rect.width, 280),
        Math.max(160, view.innerWidth - margin * 2),
      );
      const left = Math.max(margin, Math.min(rect.left, view.innerWidth - width - margin));
      const spaceAbove = rect.top - margin;
      const spaceBelow = view.innerHeight - rect.bottom - margin;
      const openAbove = spaceAbove >= 220 || spaceAbove >= spaceBelow;
      const next: MenuPosition = openAbove
        ? {
            left,
            width,
            bottom: view.innerHeight - rect.top + 6,
            maxHeight: Math.max(120, Math.min(320, spaceAbove - 6)),
          }
        : {
            left,
            width,
            top: rect.bottom + 6,
            maxHeight: Math.max(120, Math.min(320, spaceBelow - 6)),
          };
      setPosition((current) => (current && menuPositionsEqual(current, next) ? current : next));
    };
    update();
    view.addEventListener("resize", update);
    view.addEventListener("scroll", update, true);
    const stopObserving = observeResize([anchor], update);
    return () => {
      stopObserving();
      view.removeEventListener("resize", update);
      view.removeEventListener("scroll", update, true);
    };
  }, [anchor, viewport.x, viewport.y, viewport.zoom]);

  if (!anchor || !position) return null;

  return createPortal(
    <div
      data-canvas-command-menu="true"
      className="pointer-events-auto fixed z-50 flex flex-col overflow-hidden rounded-xl border border-border bg-popover shadow-lg aria-hidden:hidden"
      style={{
        left: position.left,
        width: position.width,
        maxHeight: position.maxHeight,
        ...(position.top !== undefined ? { top: position.top } : {}),
        ...(position.bottom !== undefined ? { bottom: position.bottom } : {}),
      }}
      onMouseDown={(event) => {
        event.preventDefault();
      }}
    >
      {children}
    </div>,
    portalContainer ?? document.body,
  );
}

export function CanvasPromptComposer({
  briefCount,
  nodeId,
  environmentId,
  cwd,
  provider,
  skills,
  slashCommands,
  value,
  disabled,
  readOnly,
  explicitHeight,
  autoFocus = false,
  imagePrompt = false,
  sendShortcut,
  richTextEnabled,
  showSkillsInSlashMenu,
  resolvedTheme,
  onChange,
  contextRecords,
  onBlurSave,
  onSubmit,
  onCancel,
  onOpenModelPicker,
}: {
  briefCount: number;
  nodeId: CanvasNodeId;
  environmentId: EnvironmentId;
  cwd: string | undefined;
  provider: ProviderDriverKind | null;
  skills: ReadonlyArray<ServerProviderSkill>;
  slashCommands: ReadonlyArray<ServerProviderSlashCommand>;
  value: string;
  disabled: boolean;
  readOnly: boolean;
  explicitHeight: boolean;
  autoFocus?: boolean;
  imagePrompt?: boolean;
  sendShortcut: UnifiedSettings["sendShortcut"];
  richTextEnabled: boolean;
  showSkillsInSlashMenu: boolean;
  resolvedTheme: "light" | "dark";
  onChange: (nextValue: string) => void;
  contextRecords: ComposerDraftContextRecords;
  onBlurSave: (currentValue: string) => void;
  onSubmit: () => void;
  onCancel?: () => void;
  onOpenModelPicker?: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const listId = useId();
  const editorRef = useRef<ComposerPromptEditorHandle>(null);
  const valueRef = useRef(value);
  const selectLockRef = useRef(false);
  const [anchorEl, setAnchorEl] = useState<HTMLDivElement | null>(null);
  const [cursor, setCursor] = useState(() => collapseExpandedComposerCursor(value, value.length));
  const [highlight, setHighlight] = useState<{
    searchKey: string | null;
    itemId: string | null;
  }>({ searchKey: null, itemId: null });
  const { trigger, setTrigger, followCaret, resolveTrigger, dismissTrigger } =
    useComposerTriggerState(() => null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps imperative key/select handlers aligned with external value updates
  useEffect(() => {
    valueRef.current = value;
  }, [value]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- focuses the editor when toggling a sent prompt card into edit mode
  useEffect(() => {
    if (!autoFocus || disabled || readOnly) return;
    const frame = window.requestAnimationFrame(() => {
      editorRef.current?.focusAtEnd();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [autoFocus, disabled, readOnly]);

  const isPathTrigger = trigger?.kind === "path";
  const workspaceEntries = useComposerPathSearch(
    {
      environmentId,
      cwd: isPathTrigger ? (cwd ?? null) : null,
      query: isPathTrigger ? trigger.query : null,
    },
    messages,
  );

  const items: ComposerCommandItem[] = (() => {
    if (!trigger) return [];
    if (trigger.kind === "path") {
      const paths = workspaceEntries.entries.map((entry) => ({
        id: `path:${entry.kind}:${entry.path}`,
        type: "path" as const,
        path: entry.path,
        pathKind: entry.kind,
        searchTarget: workspaceEntries.searchedTarget,
        label: basenameOfPath(entry.path).normalize("NFC"),
        description: entry.path.slice(0, Math.max(0, entry.path.lastIndexOf("/"))).normalize("NFC"),
      }));
      if (briefCount && "brief".startsWith(trigger.query.toLowerCase()))
        return [
          {
            type: "canvas-brief",
            id: "canvas-brief",
            label: "@brief",
            description: gt`All brief entries and quotes`,
          },
          ...paths,
        ];
      return paths;
    }
    if (trigger.kind === "skill" && provider) {
      return searchProviderSkills(skills, trigger.query).map((skill) => ({
        id: `skill:${provider}:${skill.name}`,
        type: "skill" as const,
        provider,
        skill,
        label: formatProviderSkillDisplayName(skill),
        description:
          skill.shortDescription ??
          skill.description ??
          (skill.scope ? gt`${{ scope: skill.scope }} skill` : gt`Run provider skill`),
      }));
    }
    if (trigger.kind === "slash-command" && provider) {
      const builtIn = onOpenModelPicker
        ? ([
            {
              id: "slash:model",
              type: "slash-command" as const,
              command: "model" as const,
              label: "/model",
              description: gt`Switch response model for this card`,
            },
          ] as const)
        : ([] as const);
      const providerCommands = getProviderSlashCommandsForSlashMenu(slashCommands, skills)
        .filter((command) => !THREAD_ONLY_SLASH_COMMANDS.has(command.name))
        .map((command) => ({
          id: `provider-slash-command:${provider}:${command.name}`,
          type: "provider-slash-command" as const,
          provider,
          command,
          label: `/${command.name}`,
          description: command.description ?? command.input?.hint ?? gt`Run provider command`,
        }));
      const slashSkills = getProviderSkillsForSlashMenu(skills, showSkillsInSlashMenu).map(
        (skill) => ({
          id: `skill:${provider}:${skill.name}`,
          type: "skill" as const,
          provider,
          skill,
          label: `/skill:${skill.name}`,
          description:
            skill.shortDescription ??
            skill.description ??
            (skill.scope ? gt`${{ scope: skill.scope }} skill` : ""),
        }),
      );
      const candidates = slashCommandItemsForPromptPosition(
        [...builtIn, ...providerCommands, ...slashSkills],
        trigger.rangeStart === 0,
      );
      return searchSlashCommandItems(candidates, trigger.query.trim().toLowerCase());
    }
    return [];
  })();

  const searchKey = trigger
    ? `${listId}:${trigger.kind}:${trigger.query.trim().toLowerCase()}`
    : null;
  const activeItemId = resolveComposerMenuActiveItemId({
    items,
    highlightedItemId: highlight.itemId,
    currentSearchKey: searchKey,
    highlightedSearchKey: highlight.searchKey,
  });
  const activeItem =
    (activeItemId ? items.find((item) => item.id === activeItemId) : null) ?? items[0] ?? null;
  const menuOpen = trigger !== null && !disabled && !readOnly;
  const isLoading = isPathTrigger && workspaceEntries.isPending;

  const readSnapshot = () => {
    const live = editorRef.current?.readSnapshot();
    if (live) return live;
    const current = valueRef.current;
    return {
      value: current,
      cursor,
      expandedCursor: expandCollapsedComposerCursor(current, cursor),
      contextIds: [] as string[],
    };
  };

  const applyReplacement = (
    rangeStart: number,
    rangeEnd: number,
    replacement: string,
    focusAfter = true,
  ) => {
    const current = valueRef.current;
    const next = replaceTextRange(current, rangeStart, rangeEnd, replacement);
    const nextCursor = collapseExpandedComposerCursor(next.text, next.cursor);
    const nextExpandedCursor = expandCollapsedComposerCursor(next.text, nextCursor);
    valueRef.current = next.text;
    onChange(next.text);
    setCursor(nextCursor);
    setTrigger(detectCanvasTrigger(next.text, nextExpandedCursor));
    setHighlight({ searchKey: null, itemId: null });
    if (focusAfter) {
      window.requestAnimationFrame(() => {
        if (valueRef.current !== next.text) return;
        editorRef.current?.focusAt(nextCursor);
      });
    }
  };

  const selectItem = (item: ComposerCommandItem) => {
    if (selectLockRef.current) return;
    selectLockRef.current = true;
    window.requestAnimationFrame(() => {
      selectLockRef.current = false;
    });
    const snapshot = readSnapshot();
    const activeTrigger = resolveTrigger(
      detectCanvasTrigger(snapshot.value, snapshot.expandedCursor),
    );
    if (!activeTrigger) return;
    if (item.type === "canvas-brief" && activeTrigger.kind === "path") {
      applyReplacement(activeTrigger.rangeStart, activeTrigger.rangeEnd, "@brief ");
      return;
    }
    if (item.type === "path") {
      if (!isPathSuggestionCurrent(item.searchTarget, activeTrigger, environmentId, cwd ?? null)) {
        return;
      }
      const replacement = `${serializeComposerFileLink(item.path)} `;
      const end = extendReplacementRangeForTrailingSpace(
        snapshot.value,
        activeTrigger.rangeEnd,
        replacement,
      );
      applyReplacement(activeTrigger.rangeStart, end, replacement);
      return;
    }
    if (item.type === "skill") {
      const replacement = `$${item.skill.name} `;
      const end = extendReplacementRangeForTrailingSpace(
        snapshot.value,
        activeTrigger.rangeEnd,
        replacement,
      );
      applyReplacement(activeTrigger.rangeStart, end, replacement);
      return;
    }
    if (item.type === "provider-slash-command") {
      const replacement = `/${item.command.name} `;
      const end = extendReplacementRangeForTrailingSpace(
        snapshot.value,
        activeTrigger.rangeEnd,
        replacement,
      );
      applyReplacement(activeTrigger.rangeStart, end, replacement);
      return;
    }
    if (item.type === "slash-command" && item.command === "model") {
      applyReplacement(activeTrigger.rangeStart, activeTrigger.rangeEnd, "", false);
      onOpenModelPicker?.();
    }
  };

  const moveHighlight = (direction: 1 | -1) => {
    if (items.length === 0) return;
    const currentIndex = activeItemId ? items.findIndex((item) => item.id === activeItemId) : -1;
    const nextIndex =
      currentIndex < 0
        ? direction > 0
          ? 0
          : items.length - 1
        : (currentIndex + direction + items.length) % items.length;
    setHighlight({ searchKey, itemId: items[nextIndex]?.id ?? null });
  };

  const handleCommandKeyDown = (key: string, event: KeyboardEvent) => {
    if (event.isComposing) return false;
    const snapshot = readSnapshot();
    const activeTrigger = resolveTrigger(
      detectCanvasTrigger(snapshot.value, snapshot.expandedCursor),
    );
    if (activeTrigger) {
      if (key === "Escape") {
        event.preventDefault();
        dismissTrigger(activeTrigger);
        return true;
      }
      if (key === "ArrowDown" && !event.altKey && !event.metaKey && !event.ctrlKey) {
        if (items.length > 0) {
          event.preventDefault();
          moveHighlight(1);
          return true;
        }
      }
      if (key === "ArrowUp" && !event.altKey && !event.metaKey && !event.ctrlKey) {
        if (items.length > 0) {
          event.preventDefault();
          moveHighlight(-1);
          return true;
        }
      }
      if (
        (key === "Tab" || key === "Enter") &&
        !event.shiftKey &&
        !event.altKey &&
        !event.metaKey &&
        !event.ctrlKey &&
        activeItem
      ) {
        event.preventDefault();
        selectItem(activeItem);
        return true;
      }
      return false;
    }
    if (key === "Escape" && onCancel) {
      event.preventDefault();
      onCancel();
      return true;
    }
    if (key === "Enter" && !event.altKey) {
      const hasMod = event.metaKey || event.ctrlKey;
      if (
        (hasMod && !event.shiftKey) ||
        (!event.shiftKey && !composerRequiresModifier(sendShortcut, snapshot.value))
      ) {
        event.preventDefault();
        onSubmit();
        return true;
      }
    }
    return false;
  };

  const emptyStateText =
    trigger?.kind === "skill"
      ? gt`No skills found.`
      : trigger?.kind === "slash-command"
        ? gt`No matching command.`
        : (workspaceEntries.error ?? gt`No matching files.`);

  return (
    <div
      ref={setAnchorEl}
      className={cn(
        // oxlint-disable-next-line shadcn/no-unknown-classes -- React Flow keeps wheel scrolling inside the prompt editor.
        "nowheel rounded-xl border border-input bg-background px-3 py-2 shadow-xs/5 ring-ring/24 transition-shadow focus-within:border-ring focus-within:ring-2 focus-within:ring-inset dark:bg-input/32",
        explicitHeight
          ? "flex min-h-0 flex-1 flex-col overflow-y-auto"
          : "max-h-64 overflow-y-auto",
      )}
      onBlur={(event) => {
        const nextTarget = event.relatedTarget;
        if (
          nextTarget instanceof Node &&
          (anchorEl?.contains(nextTarget) ||
            (nextTarget instanceof Element &&
              nextTarget.closest('[data-canvas-command-menu="true"]') !== null))
        ) {
          return;
        }
        dismissTrigger(trigger);
        onBlurSave(valueRef.current);
      }}
    >
      <ComposerPromptEditor
        draftKey={`canvas:${nodeId}`}
        editorRef={editorRef}
        value={value}
        cursor={cursor}
        richTextEnabled={richTextEnabled}
        contextRecords={contextRecords}
        skills={skills}
        disabled={disabled || readOnly}
        workspaceUnavailable={!cwd}
        placeholder={
          imagePrompt
            ? gt`Describe the image you want…`
            : gt`Ask anything. @ files, $ skills, / commands`
        }
        ariaLabel={gt`Prompt text`}
        suggestionListId={menuOpen ? listId : undefined}
        activeSuggestionId={
          menuOpen && activeItemId ? composerSuggestionOptionId(listId, activeItemId) : undefined
        }
        isPathQueryActive={() => trigger?.kind === "path"}
        {...(explicitHeight ? { containerClassName: "flex min-h-0 flex-1 flex-col" } : {})}
        className={cn("min-h-11", explicitHeight && "min-h-0 flex-1")}
        onChange={(nextValue, nextCursor, expandedCursor, _adjacent, _contextIds, textChanged) => {
          valueRef.current = nextValue;
          if (textChanged) onChange(nextValue);
          setCursor(nextCursor);
          const candidate = detectCanvasTrigger(nextValue, expandedCursor);
          if (textChanged) setTrigger(candidate);
          else followCaret(candidate);
        }}
        onCommandKeyDown={handleCommandKeyDown}
        onPaste={noop}
      />
      {menuOpen && (
        <CanvasCommandMenuPortal anchor={anchorEl}>
          <ComposerCommandMenu
            listId={listId}
            items={items}
            resolvedTheme={resolvedTheme}
            isLoading={isLoading}
            triggerKind={trigger.kind}
            emptyStateText={emptyStateText}
            activeItemId={activeItemId}
            onHighlightedItemChange={(itemId) => setHighlight({ searchKey, itemId })}
            onSelect={selectItem}
          />
        </CanvasCommandMenuPortal>
      )}
    </div>
  );
}
