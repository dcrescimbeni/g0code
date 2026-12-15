import type { CanvasImageSketch } from "@t3tools/contracts";
import { readMediaBlob } from "~/components/media/mediaContent";
import { createCanvas, readImageColorSpace, type ImageSize } from "~/lib/imageCanvas";
import { encodeCanvas } from "~/lib/imageCompression";

export type Shape = CanvasImageSketch["elements"][number];
export type Pin = CanvasImageSketch["comments"][number];
export type Point = Pick<Pin, "x" | "y">;
export type Tool = Shape["kind"] | "select" | "comment";
export const ink = { blue: "#316bf5", white: "#ffffff", grid: "#38383e", paper: "#101113" };
export const sizes = [2, 4, 7] as const;
export const paper = { width: 1600, height: 900 } as const;

export const TEXT_FONT = "Arial, sans-serif";
export const TEXT_LINE_HEIGHT = 1.25;
export const TEXT_WEIGHT = 600;

let textContext: CanvasRenderingContext2D | undefined;

export function textBounds(shape: Extract<Shape, { kind: "text" }>) {
  const context = (textContext ??= document.createElement("canvas").getContext("2d")!);
  context.font = `${TEXT_WEIGHT} ${shape.fontSize}px ${TEXT_FONT}`;
  const lines = shape.text.split("\n");
  return {
    width: lines.reduce((width, line) => Math.max(width, context.measureText(line).width), 0),
    height: lines.length * shape.fontSize * TEXT_LINE_HEIGHT,
  };
}

export function sketchUnit(size: ImageSize, isBlank: boolean) {
  return isBlank ? 1 : Math.max(size.width / 1600, size.height / 900);
}

export function pinRadius(size: ImageSize, isBlank: boolean) {
  return 20 * sketchUnit(size, isBlank);
}

export function move<T extends Shape | Pin>(item: T, dx: number, dy: number): T {
  return "kind" in item && item.kind === "arrow"
    ? { ...item, x1: item.x1 + dx, y1: item.y1 + dy, x2: item.x2 + dx, y2: item.y2 + dy }
    : { ...item, x: item.x + dx, y: item.y + dy };
}

export function resize(shape: Shape, handle: string, point: Point, shift: boolean): Shape {
  if (shape.kind === "text") return shape;
  if (shape.kind === "arrow") {
    const tail = handle === "tail";
    const x = tail ? shape.x2 : shape.x1;
    const y = tail ? shape.y2 : shape.y1;
    const dx = point.x - x,
      dy = point.y - y;
    const step = Math.PI / 12;
    const angle = Math.round(Math.atan2(dy, dx) / step) * step;
    const length = Math.hypot(dx, dy);
    const endX = shift ? x + Math.cos(angle) * length : point.x;
    const endY = shift ? y + Math.sin(angle) * length : point.y;
    return tail ? { ...shape, x1: endX, y1: endY } : { ...shape, x2: endX, y2: endY };
  }
  const left = handle.includes("w"),
    top = handle.includes("n");
  const x = shape.x + (left ? shape.width : 0),
    y = shape.y + (top ? shape.height : 0);
  let dx = left || handle.includes("e") ? point.x - x : shape.width;
  let dy = top || handle.includes("s") ? point.y - y : shape.height;
  if (shift && handle.length === 2) {
    const side = Math.max(Math.abs(dx), Math.abs(dy));
    dx = dx < 0 ? -side : side;
    dy = dy < 0 ? -side : side;
  }
  return {
    ...shape,
    x: Math.min(x, x + dx),
    y: Math.min(y, y + dy),
    width: Math.abs(dx),
    height: Math.abs(dy),
  };
}

export function handles(shape: Shape) {
  if (shape.kind === "text") return [];
  if (shape.kind === "arrow")
    return [
      { name: "tail", x: shape.x1, y: shape.y1 },
      { name: "tip", x: shape.x2, y: shape.y2 },
    ];
  const { x, y, width, height } = shape;
  return ["nw", "n", "ne", "e", "se", "s", "sw", "w"].map((name) => ({
    name,
    x: x + (name.includes("w") ? 0 : name.includes("e") ? width : width / 2),
    y: y + (name.includes("n") ? 0 : name.includes("s") ? height : height / 2),
  }));
}

export function arrowPath(shape: Extract<Shape, { kind: "arrow" }>) {
  const { x1, y1, x2, y2, strokeWidth } = shape;
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const length = Math.min(strokeWidth * 5, Math.hypot(x2 - x1, y2 - y1) * 0.6);
  const wing = (a: number) => [x2 - Math.cos(a) * length, y2 - Math.sin(a) * length].join(" ");
  return ["M", x1, y1, "L", x2, y2, "M", wing(angle - 0.55), "L", x2, y2, wing(angle + 0.55)].join(
    " ",
  );
}

// Auto-fit saves coordinates relative to the cropped PNG. Reopen with room to keep drawing.
function reframe(
  sketch: CanvasImageSketch,
  size: ImageSize,
  dx: number,
  dy: number,
): CanvasImageSketch {
  if (!sketch.blankCanvas) return sketch;
  return {
    ...sketch,
    blankCanvas: size,
    elements: sketch.elements.map((item) => move(item, dx, dy)),
    comments: sketch.comments.map((item) => move(item, dx, dy)),
  };
}

export function openSketch(sketch: CanvasImageSketch) {
  const blank = sketch.blankCanvas;
  if (!blank) return sketch;
  const width = Math.max(paper.width, blank.width),
    height = Math.max(paper.height, blank.height);
  return reframe(
    sketch,
    { width, height },
    Math.floor((width - blank.width) / 2),
    Math.floor((height - blank.height) / 2),
  );
}

export async function flattenSketch(
  sketch: CanvasImageSketch,
  photo: HTMLImageElement | null,
  art: SVGGElement,
  name: string,
) {
  const blank = sketch.blankCanvas;
  let width = blank?.width ?? photo!.naturalWidth;
  let height = blank?.height ?? photo!.naturalHeight;
  let x = 0,
    y = 0;
  if (blank && (sketch.elements.length || sketch.comments.length)) {
    const bounds = art.getBBox();
    x = Math.floor(bounds.x) - 48;
    y = Math.floor(bounds.y) - 48;
    width = Math.ceil(bounds.x + bounds.width) - x + 48;
    height = Math.ceil(bounds.y + bounds.height) - y + 48;
    sketch = reframe(sketch, { width, height }, -x, -y);
  }
  const space = photo
    ? await readMediaBlob(photo.currentSrc)
        .then((blob) => readImageColorSpace(blob))
        .catch(() => "srgb" as const)
    : "srgb";
  const surface = createCanvas(width, height, space);
  if (!surface) return null;
  const { context, canvas } = surface;
  if (photo) context.drawImage(photo, 0, 0);
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(height));
  svg.setAttribute("viewBox", [x, y, width, height].join(" "));
  if (blank) {
    const background = art.previousElementSibling!.cloneNode(true) as SVGElement;
    background.setAttribute("transform", "translate(" + x + " " + y + ")");
    svg.append(background);
  }
  svg.append(art.cloneNode(true));
  const overlay = new Image();
  overlay.src =
    "data:image/svg+xml;charset=utf-8," +
    encodeURIComponent(new XMLSerializer().serializeToString(svg));
  await overlay.decode();
  context.drawImage(overlay, 0, 0);
  const blob = await encodeCanvas(canvas, space, 1, "image/png");
  return blob ? { sketch, file: new File([blob], name, { type: "image/png" }) } : null;
}
