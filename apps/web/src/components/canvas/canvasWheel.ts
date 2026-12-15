import { isMacPlatform } from "~/lib/utils";

const SCROLL_OVERFLOW_EPSILON_PX = 1;
const SCROLL_START_EPSILON_PX = 0.5;
const CANVAS_PAN_LOCK_MS = 150;
const CANVAS_PAN_POINTER_SLOP_PX = 6;

interface CanvasPanGesture {
  readonly timeStamp: number;
  readonly clientX: number;
  readonly clientY: number;
  readonly originNode: Element | null;
}

function isScrollableOverflow(overflow: string): boolean {
  return overflow === "auto" || overflow === "scroll" || overflow === "overlay";
}

function canScrollAxis(element: Element, axis: "x" | "y", delta: number): boolean {
  if (delta === 0) return false;
  const view = element.ownerDocument.defaultView;
  if (!view) return false;
  const style = view.getComputedStyle(element);
  if (axis === "y") {
    if (!isScrollableOverflow(style.overflowY)) return false;
    if (element.scrollHeight - element.clientHeight <= SCROLL_OVERFLOW_EPSILON_PX) return false;
    return delta < 0
      ? element.scrollTop > SCROLL_START_EPSILON_PX
      : element.scrollTop + element.clientHeight <
          element.scrollHeight - SCROLL_OVERFLOW_EPSILON_PX;
  }
  if (!isScrollableOverflow(style.overflowX)) return false;
  if (element.scrollWidth - element.clientWidth <= SCROLL_OVERFLOW_EPSILON_PX) return false;
  return delta < 0
    ? element.scrollLeft > SCROLL_START_EPSILON_PX
    : element.scrollLeft + element.clientWidth < element.scrollWidth - SCROLL_OVERFLOW_EPSILON_PX;
}

function canScrollNodeInDirection(
  event: WheelEvent,
  nodeEl: Element,
  axis: "x" | "y",
  delta: number,
): boolean {
  const view = nodeEl.ownerDocument.defaultView;
  if (!view) return false;
  const path = event.composedPath();
  if (path.length > 0) {
    for (const entry of path) {
      if (entry === nodeEl) return false;
      if (entry instanceof view.Element && canScrollAxis(entry, axis, delta)) return true;
    }
    return false;
  }
  let current =
    event.target instanceof view.Element
      ? event.target
      : event.target instanceof view.Node
        ? event.target.parentElement
        : null;
  while (current && current !== nodeEl) {
    if (canScrollAxis(current, axis, delta)) return true;
    current = current.parentElement;
  }
  return false;
}

/**
 * Route wheel events on `.react-flow__pane` before they reach React Flow's
 * bubble listener on `.react-flow__renderer`. A card intercepts scrolling only
 * when a scrollable descendant can move along the gesture's dominant axis and
 * we are not already mid-pan across passing cards.
 */
export function attachCanvasWheelRouting(pane: HTMLElement): () => void {
  const view = pane.ownerDocument.defaultView;
  const isMac = isMacPlatform(view?.navigator.platform ?? navigator.platform);
  let lastCanvasPan: CanvasPanGesture | null = null;

  const onWheel = (event: WheelEvent) => {
    if (event.defaultPrevented) {
      lastCanvasPan = null;
      event.stopPropagation();
      return;
    }
    if (event.ctrlKey || event.metaKey) {
      lastCanvasPan = null;
      return;
    }

    let dx = event.deltaX;
    let dy = event.deltaY;
    if (!isMac && event.shiftKey && dx === 0 && dy !== 0) {
      dx = dy;
      dy = 0;
    }
    if (dx === 0 && dy === 0) return;

    const target =
      view && event.target instanceof view.Element
        ? event.target
        : view && event.target instanceof view.Node
          ? event.target.parentElement
          : null;
    const nodeEl = target?.closest(".react-flow__node") ?? null;

    if (!nodeEl) {
      lastCanvasPan = {
        timeStamp: event.timeStamp,
        clientX: event.clientX,
        clientY: event.clientY,
        originNode: null,
      };
      return;
    }

    if (
      lastCanvasPan !== null &&
      nodeEl !== lastCanvasPan.originNode &&
      event.timeStamp - lastCanvasPan.timeStamp < CANVAS_PAN_LOCK_MS &&
      Math.hypot(event.clientX - lastCanvasPan.clientX, event.clientY - lastCanvasPan.clientY) <=
        CANVAS_PAN_POINTER_SLOP_PX
    ) {
      lastCanvasPan = {
        timeStamp: event.timeStamp,
        clientX: event.clientX,
        clientY: event.clientY,
        originNode: lastCanvasPan.originNode,
      };
      return;
    }

    const axis = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
    const delta = axis === "x" ? dx : dy;
    if (canScrollNodeInDirection(event, nodeEl, axis, delta)) {
      lastCanvasPan = null;
      event.stopPropagation();
      return;
    }

    lastCanvasPan = {
      timeStamp: event.timeStamp,
      clientX: event.clientX,
      clientY: event.clientY,
      originNode: nodeEl,
    };
  };

  pane.addEventListener("wheel", onWheel, { passive: true });
  return () => {
    pane.removeEventListener("wheel", onWheel);
  };
}
