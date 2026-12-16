import { isMacPlatform } from "~/lib/utils";

const SCROLL_OVERFLOW_EPSILON_PX = 1;
const SCROLL_START_EPSILON_PX = 0.5;
const WHEEL_GESTURE_GAP_MS = 150;
const WHEEL_POINTER_SLOP_PX = 6;

interface CanvasWheelGesture {
  lastTimeStamp: number;
  readonly clientX: number;
  readonly clientY: number;
  readonly scrollCard: boolean;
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

export function attachCanvasWheelRouting(pane: HTMLElement): () => void {
  const view = pane.ownerDocument.defaultView;
  const isMac = isMacPlatform(view?.navigator.platform ?? navigator.platform);
  let gesture: CanvasWheelGesture | null = null;

  const onWheel = (event: WheelEvent) => {
    if (event.defaultPrevented) {
      gesture = null;
      event.stopPropagation();
      return;
    }
    if (event.ctrlKey || event.metaKey) {
      gesture = null;
      return;
    }
    if (event.deltaX === 0 && event.deltaY === 0) return;

    // Keep momentum with the first target, even at a scroll boundary or as cards pass under the pointer.
    if (
      !gesture ||
      event.timeStamp - gesture.lastTimeStamp >= WHEEL_GESTURE_GAP_MS ||
      Math.hypot(event.clientX - gesture.clientX, event.clientY - gesture.clientY) >
        WHEEL_POINTER_SLOP_PX
    ) {
      const target =
        view && event.target instanceof view.Element
          ? event.target
          : view && event.target instanceof view.Node
            ? event.target.parentElement
            : null;
      const nodeEl = target?.closest(".react-flow__node");
      const shiftPan = !isMac && event.shiftKey && event.deltaX === 0;
      const axis = shiftPan || Math.abs(event.deltaX) > Math.abs(event.deltaY) ? "x" : "y";
      const delta = axis === "x" && !shiftPan ? event.deltaX : event.deltaY;
      gesture = {
        lastTimeStamp: event.timeStamp,
        clientX: event.clientX,
        clientY: event.clientY,
        scrollCard: !!nodeEl && canScrollNodeInDirection(event, nodeEl, axis, delta),
      };
    } else {
      gesture.lastTimeStamp = event.timeStamp;
    }

    if (gesture.scrollCard) event.stopPropagation();
  };

  pane.addEventListener("wheel", onWheel, { passive: true });
  return () => {
    pane.removeEventListener("wheel", onWheel);
  };
}
