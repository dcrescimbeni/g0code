import type { CanvasNodeId, EnvironmentId, ProjectId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { MessageSquarePlusIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";

import { DiffCommentAnnotation } from "~/components/diffs/DiffCommentAnnotation";
import { nextFileCommentId } from "~/components/files/fileCommentAnnotations";
import { Button } from "~/components/ui/button";
import { usePortalContainer } from "~/components/ui/portal-container";
import { useOwnerWindow } from "~/lib/ownerWindow";
import {
  isSelectionRectVisible,
  observeSelectionActions,
  resolveSelectionToolbarMaxWidth,
  resolveSelectionToolbarPosition,
} from "~/lib/selectionActions";
import { MARKDOWN_CHROME_SELECTOR, mathWrapperOf } from "~/markdown-clipboard";

const CONTROL_SELECTOR = "button, input, textarea, select, [role=button], [contenteditable]";
const EXCLUDED_SELECTOR = `${CONTROL_SELECTOR}, ${MARKDOWN_CHROME_SELECTOR}, [hidden], [aria-hidden=true], script, style, template, noscript, svg`;
const BLOCK_SELECTOR =
  "address, article, aside, blockquote, dd, div, dl, dt, figcaption, figure, footer, h1, h2, h3, h4, h5, h6, header, hr, li, main, nav, ol, p, pre, section, table, td, th, tr, ul";

export interface CanvasPassageSelection {
  readonly cardId: CanvasNodeId;
  readonly endBlockId: string;
  readonly startIndex: number;
  readonly endIndex: number;
  readonly selectedText: string;
}

export interface CanvasSelectionToolbarHandle {
  readonly onViewportStart: () => void;
  readonly onViewportChange: () => void;
  readonly onViewportEnd: () => void;
}

interface FloatingDraft {
  readonly id: string;
  readonly passage: CanvasPassageSelection;
  readonly range: Range;
  readonly card: HTMLElement;
  readonly fallbackRect: Pick<DOMRect, "left" | "top" | "bottom">;
  readonly text: string;
}

function excludedAncestor(node: Node): Element | null {
  const element = node.nodeType === 1 ? (node as Element) : node.parentElement;
  return element?.closest(EXCLUDED_SELECTOR) ?? null;
}

function isUnselectable(text: Text): boolean {
  const element = mathWrapperOf(text.parentElement) ?? text.parentElement;
  if (!element || excludedAncestor(element) !== null) return true;
  const view = element.ownerDocument.defaultView;
  return !!view && view.getComputedStyle(element).userSelect === "none";
}

function selectedTextBoundary(range: Range, node: Node, last: boolean): Text | null {
  if (!range.intersectsNode(node)) return null;
  if (node.nodeType === 3) {
    const text = node as Text;
    const start = node === range.startContainer ? range.startOffset : 0;
    const end = node === range.endContainer ? range.endOffset : text.length;
    return start < end && !isUnselectable(text) ? text : null;
  }
  for (
    let child = last ? node.lastChild : node.firstChild;
    child !== null;
    child = last ? child.previousSibling : child.nextSibling
  ) {
    const boundary = selectedTextBoundary(range, child, last);
    if (boundary !== null) return boundary;
  }
  return null;
}

function readSelectedBlockText(block: HTMLElement, range: Range): string {
  const parts: string[] = [];
  let separator = false;

  const append = (text: string) => {
    if (!text) return;
    if (separator && parts.length > 0) parts.push("\n");
    separator = false;
    parts.push(text);
  };

  const visit = (node: Node) => {
    if (!range.intersectsNode(node)) return;
    if (node.nodeType === 3) {
      const text = node as Text;
      const start = node === range.startContainer ? range.startOffset : 0;
      const end = node === range.endContainer ? range.endOffset : text.length;
      if (start < end) append(text.data.slice(start, end));
      return;
    }
    if (node.nodeType !== 1) return;
    const element = node as Element;
    if (element.matches(EXCLUDED_SELECTOR)) return;
    const isBlock = element.matches(BLOCK_SELECTOR);
    if (isBlock || element.tagName === "BR") separator = true;
    if (element.matches("[data-markdown-math]")) {
      append(element.getAttribute("data-markdown-copy")?.trim() ?? "");
    } else {
      for (const child of element.childNodes) visit(child);
    }
    if (isBlock) separator = true;
  };

  visit(block);
  return parts.join("").trim();
}

function captureCanvasPassageSelection(
  surface: HTMLElement,
  selection: Selection | null,
): {
  readonly passage: CanvasPassageSelection;
  readonly range: Range;
  readonly card: HTMLElement;
} | null {
  if (selection === null || selection.isCollapsed || selection.rangeCount !== 1) return null;
  const range = selection.getRangeAt(0).cloneRange();
  const first = selectedTextBoundary(range, range.commonAncestorContainer, false);
  const last = selectedTextBoundary(range, range.commonAncestorContainer, true);
  if (first === null || last === null) return null;

  const firstBlock = first.parentElement?.closest<HTMLElement>("[data-canvas-passage-block]");
  const lastBlock = last.parentElement?.closest<HTMLElement>("[data-canvas-passage-block]");
  if (!firstBlock || !lastBlock) return null;

  const card = firstBlock.closest<HTMLElement>("[data-canvas-passage-card]");
  if (!card || card !== lastBlock.closest<HTMLElement>("[data-canvas-passage-card]")) return null;
  if (!surface.contains(card)) return null;

  const cardId = card.dataset.canvasPassageCard as CanvasNodeId | undefined;
  const endBlockId = lastBlock.dataset.canvasPassageBlock;
  const startIndex = Number(firstBlock.dataset.canvasPassageIndex);
  const endIndex = Number(lastBlock.dataset.canvasPassageIndex);
  if (
    !cardId ||
    !endBlockId ||
    !Number.isInteger(startIndex) ||
    !Number.isInteger(endIndex) ||
    startIndex < 0 ||
    endIndex < startIndex
  ) {
    return null;
  }

  const startFormula = mathWrapperOf(first.parentElement);
  const endFormula = mathWrapperOf(last.parentElement);
  if (startFormula) range.setStartBefore(startFormula);
  else range.setStart(first, first === range.startContainer ? range.startOffset : 0);
  if (endFormula) range.setEndAfter(endFormula);
  else range.setEnd(last, last === range.endContainer ? range.endOffset : last.length);
  if (
    range.collapsed ||
    !card.contains(range.startContainer) ||
    !card.contains(range.endContainer) ||
    excludedAncestor(range.startContainer) !== null ||
    excludedAncestor(range.endContainer) !== null
  ) {
    return null;
  }

  const blockTexts = [...card.querySelectorAll<HTMLElement>("[data-canvas-passage-block]")]
    .filter((block) => range.intersectsNode(block))
    .map((block) => readSelectedBlockText(block, range))
    .filter((text) => text.length > 0);
  const selectedText = blockTexts.join("\n\n").trim();
  if (!selectedText) return null;

  return {
    passage: { cardId, endBlockId, startIndex, endIndex, selectedText },
    range,
    card,
  };
}

function hasVisibleSelectedText(
  range: Range,
  card: HTMLElement,
  surfaceRect: DOMRect,
  cardRect: DOMRect,
): boolean {
  const doc = card.ownerDocument;
  const view = doc.defaultView;
  if (!view) return false;
  const baseClips = [surfaceRect, cardRect];
  const common = range.commonAncestorContainer;
  const walker = doc.createTreeWalker(common, NodeFilter.SHOW_TEXT);
  let node = common.nodeType === Node.TEXT_NODE ? common : walker.nextNode();
  for (; node; node = walker.nextNode()) {
    if (!range.intersectsNode(node)) continue;
    const parent = node.parentElement;
    if (
      parent &&
      (excludedAncestor(parent) !== null || view.getComputedStyle(parent).userSelect === "none")
    ) {
      continue;
    }
    const fragment = doc.createRange();
    fragment.selectNodeContents(node);
    if (node === range.startContainer) fragment.setStart(node, range.startOffset);
    if (node === range.endContainer) fragment.setEnd(node, range.endOffset);
    if (!fragment.toString().trim()) continue;
    const lines = Array.from(fragment.getClientRects());
    if (!lines.some((line) => isSelectionRectVisible(line, baseClips))) continue;
    const clips: Array<Pick<DOMRect, "left" | "right" | "top" | "bottom">> = [...baseClips];
    for (let element = parent; element && element !== card; element = element.parentElement) {
      const style = view.getComputedStyle(element);
      const clipX = style.overflowX !== "visible";
      const clipY = style.overflowY !== "visible";
      if (!clipX && !clipY) continue;
      const bounds = element.getBoundingClientRect();
      const left = bounds.left + element.clientLeft;
      const top = bounds.top + element.clientTop;
      clips.push({
        left: clipX ? left : -Infinity,
        right: clipX ? left + element.clientWidth : Infinity,
        top: clipY ? top : -Infinity,
        bottom: clipY ? top + element.clientHeight : Infinity,
      });
    }
    if (lines.some((line) => isSelectionRectVisible(line, clips))) return true;
  }
  return false;
}

function resolveDraftAnchor(draft: FloatingDraft): Pick<DOMRect, "left" | "top" | "bottom"> {
  if (!draft.card.isConnected) return draft.fallbackRect;
  const rect = draft.range.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return draft.fallbackRect;
  const cardRect = draft.card.getBoundingClientRect();
  return {
    left: Math.min(Math.max(rect.left, cardRect.left), cardRect.right),
    top: Math.min(Math.max(rect.top, cardRect.top), cardRect.bottom),
    bottom: Math.max(Math.min(rect.bottom, cardRect.bottom), cardRect.top),
  };
}

function positionFloatingBox(
  box: HTMLElement,
  surface: HTMLElement,
  view: Window,
  anchor: Pick<DOMRect, "left" | "top" | "bottom">,
) {
  const viewport = { width: view.innerWidth, height: view.innerHeight };
  const bounds = surface.getBoundingClientRect();
  box.style.left = "0px";
  box.style.maxWidth = `${resolveSelectionToolbarMaxWidth({ bounds, viewport })}px`;
  const position = resolveSelectionToolbarPosition({
    bounds,
    selection: { top: anchor.top, bottom: anchor.bottom },
    anchorLeft: anchor.left,
    size: { width: box.offsetWidth, height: box.offsetHeight },
    viewport,
  });
  box.style.left = `${position.x}px`;
  box.style.top = `${position.y}px`;
}

export function CanvasSelectionToolbar({
  surface,
  viewportRef,
  environmentId,
  projectId,
  onSubmitComment,
}: {
  surface: HTMLElement | null;
  viewportRef: RefObject<CanvasSelectionToolbarHandle | null>;
  environmentId: EnvironmentId;
  projectId: ProjectId;
  onSubmitComment: (passage: CanvasPassageSelection, id: string, text: string) => Promise<boolean>;
}) {
  const [selection, setSelection] = useState<{
    passage: CanvasPassageSelection;
    range: Range;
    card: HTMLElement;
    anchor: Pick<DOMRect, "left" | "top" | "bottom">;
  } | null>(null);
  const [draft, setDraft] = useState<FloatingDraft | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const draftPopoverRef = useRef<HTMLDivElement>(null);
  const draftRef = useRef<FloatingDraft | null>(null);
  const actionsRef = useRef<ReturnType<typeof observeSelectionActions> | null>(null);
  const gt = useGT();
  const view = useOwnerWindow();
  const portalContainer = usePortalContainer();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- positions the floating toolbar or comment draft popover beside the highlighted text before paint
  useLayoutEffect(() => {
    draftRef.current = draft;
    if (!surface) return;
    if (draft) {
      const popover = draftPopoverRef.current;
      if (popover) positionFloatingBox(popover, surface, view, resolveDraftAnchor(draft));
      return;
    }
    const toolbar = toolbarRef.current;
    if (toolbar && selection) positionFloatingBox(toolbar, surface, view, selection.anchor);
  });

  const draftId = draft?.id ?? null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps an open floating comment draft anchored during card scroll/window resize and dismisses on outside click
  useEffect(() => {
    if (!draftId || !surface) return;
    const reposition = () => {
      const current = draftRef.current;
      const popover = draftPopoverRef.current;
      if (!current || !popover) return;
      if (!current.card.isConnected) {
        draftRef.current = null;
        setDraft(null);
        return;
      }
      positionFloatingBox(popover, surface, view, resolveDraftAnchor(current));
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (draftPopoverRef.current?.contains(target)) return;
      const element = target.nodeType === 1 ? (target as Element) : target.parentElement;
      if (element?.closest('[role="dialog"], [data-base-ui-portal]')) {
        return;
      }
      draftRef.current = null;
      setDraft(null);
    };
    surface.addEventListener("scroll", reposition, true);
    view.addEventListener("resize", reposition);
    view.document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      surface.removeEventListener("scroll", reposition, true);
      view.removeEventListener("resize", reposition);
      view.document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [draftId, surface, view]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to selectionchange and viewport movement to track text selections across canvas cards
  useEffect(() => {
    if (!surface) return;
    let active = false;
    let restoreAfterViewport = false;
    let viewportFrame: number | null = null;

    const cancelViewportFrame = () => {
      if (viewportFrame !== null) view.cancelAnimationFrame(viewportFrame);
      viewportFrame = null;
    };

    const clear = () => {
      cancelViewportFrame();
      active = false;
      restoreAfterViewport = false;
      setSelection(null);
    };

    const repositionDraft = () => {
      const current = draftRef.current;
      const popover = draftPopoverRef.current;
      if (!current || !popover) return;
      if (!current.card.isConnected) {
        setDraft(null);
        return;
      }
      positionFloatingBox(popover, surface, view, resolveDraftAnchor(current));
    };

    const update = () => {
      if (draftRef.current) {
        clear();
        return;
      }
      const captured = captureCanvasPassageSelection(surface, view.getSelection());
      if (!captured) {
        clear();
        return;
      }
      const rect = captured.range.getBoundingClientRect();
      const surfaceRect = surface.getBoundingClientRect();
      const cardRect = captured.card.getBoundingClientRect();
      if (
        !isSelectionRectVisible(rect, [surfaceRect, cardRect]) ||
        !hasVisibleSelectedText(captured.range, captured.card, surfaceRect, cardRect)
      ) {
        clear();
        return;
      }
      active = true;
      setSelection({
        passage: captured.passage,
        range: captured.range,
        card: captured.card,
        anchor: {
          left: Math.max(rect.left, cardRect.left),
          top: Math.max(rect.top, cardRect.top),
          bottom: Math.min(rect.bottom, cardRect.bottom),
        },
      });
    };

    const actions = observeSelectionActions({
      element: surface,
      getActionElement: () => draftPopoverRef.current ?? toolbarRef.current,
      restoreAfterScroll: true,
      immediateMultiClick: true,
      onSelection: update,
      onDismiss: clear,
    });
    actionsRef.current = actions;
    viewportRef.current = {
      onViewportStart() {
        if (draftRef.current) {
          repositionDraft();
          return;
        }
        cancelViewportFrame();
        if (!active && !restoreAfterViewport) return;
        restoreAfterViewport = true;
        active = false;
        setSelection(null);
      },
      onViewportChange() {
        repositionDraft();
      },
      onViewportEnd() {
        if (draftRef.current) {
          repositionDraft();
          return;
        }
        if (!restoreAfterViewport) return;
        restoreAfterViewport = false;
        cancelViewportFrame();
        viewportFrame = view.requestAnimationFrame(() => {
          viewportFrame = null;
          update();
        });
      },
    };

    const focusActions = (event: KeyboardEvent) => {
      const toolbar = toolbarRef.current;
      if (
        draftRef.current ||
        event.key !== "Tab" ||
        event.shiftKey ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.isComposing ||
        event.defaultPrevented ||
        !toolbar ||
        toolbar.contains(event.target as Node)
      ) {
        return;
      }
      const action = toolbar.querySelector<HTMLButtonElement>("button:enabled");
      if (!action) return;
      event.preventDefault();
      event.stopPropagation();
      action.focus({ preventScroll: true });
    };

    view.document.addEventListener("keydown", focusActions, true);
    view.document.addEventListener("selectionchange", actions.selectionChanged);
    return () => {
      cancelViewportFrame();
      viewportRef.current = null;
      view.document.removeEventListener("keydown", focusActions, true);
      view.document.removeEventListener("selectionchange", actions.selectionChanged);
      actions.dispose();
      actionsRef.current = null;
    };
  }, [surface, view, viewportRef]);

  const dismissToolbar = () => {
    actionsRef.current?.cancel();
    setSelection(null);
  };

  if (draft) {
    const rangeLabel =
      draft.passage.startIndex === draft.passage.endIndex
        ? `§ ${draft.passage.startIndex + 1}`
        : `§ ${draft.passage.startIndex + 1}–${draft.passage.endIndex + 1}`;
    return createPortal(
      <div
        ref={draftPopoverRef}
        role="dialog"
        aria-label={gt`Comment on selected text`}
        className="fixed z-50 w-88 rounded-xl border border-border bg-popover text-popover-foreground shadow-lg"
        onWheel={(event) => event.stopPropagation()}
      >
        <blockquote className="line-clamp-3 border-b border-border/60 px-3 py-2 text-xs whitespace-pre-wrap text-muted-foreground">
          {draft.passage.selectedText}
        </blockquote>
        <DiffCommentAnnotation
          kind="draft"
          environmentId={environmentId}
          projectId={projectId}
          ownerKey={draft.id}
          rangeLabel={rangeLabel}
          text={draft.text}
          pending={submitting}
          onTextChange={(text) => setDraft((current) => (current ? { ...current, text } : null))}
          onCancel={() => {
            if (!submitting) setDraft(null);
          }}
          onComment={async (text) => {
            if (submitting) return;
            setSubmitting(true);
            const saved = await onSubmitComment(draft.passage, draft.id, text);
            setSubmitting(false);
            if (saved) setDraft(null);
          }}
        />
      </div>,
      portalContainer ?? document.body,
    );
  }

  if (!selection) return null;

  const openDraft = () => {
    const current = selection;
    actionsRef.current?.cancel();
    setSelection(null);
    setDraft({
      id: nextFileCommentId(),
      passage: current.passage,
      range: current.range.cloneRange(),
      card: current.card,
      fallbackRect: current.anchor,
      text: "",
    });
    view.getSelection()?.removeAllRanges();
  };

  return createPortal(
    <div
      ref={toolbarRef}
      role="toolbar"
      aria-label={gt`Selection actions`}
      className="fixed z-50 flex flex-wrap gap-0.5 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg"
      onPointerDown={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          dismissToolbar();
        }
      }}
    >
      <Button
        type="button"
        size="sm"
        variant="ghost"
        aria-label={gt`Comment on selected text`}
        onClick={openDraft}
      >
        <MessageSquarePlusIcon aria-hidden="true" />
        {gt({ context: "verb, submit button" })`Comment`}
      </Button>
    </div>,
    portalContainer ?? document.body,
  );
}
