import type { CanvasImageSketch, CanvasNode } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import {
  ArrowUpRightIcon,
  CircleIcon,
  MessageCircleIcon,
  MousePointer2Icon,
  PanelRightIcon,
  Redo2Icon,
  SquareIcon,
  Trash2Icon,
  TypeIcon,
  Undo2Icon,
  XIcon,
} from "lucide-react";
import { useRef, useState, type PointerEvent } from "react";
import { flushSync } from "react-dom";
import { randomUUID } from "~/lib/utils";
import { useAssetUrlState } from "~/assets/assetUrls";
import { AttachmentImage } from "~/components/media/AttachmentImage";
import { Button } from "~/components/ui/button";
import { Dialog, DialogPopup, DialogTitle } from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { Textarea } from "~/components/ui/textarea";
import { toastManager } from "~/components/ui/toast";
import { useCanvas } from "./canvasContext";
import { CanvasSketchDrawing } from "./CanvasSketchDrawing";
import {
  flattenSketch,
  move,
  openSketch,
  paper,
  resize,
  TEXT_FONT,
  TEXT_LINE_HEIGHT,
  TEXT_WEIGHT,
  textBounds,
  sizes,
  sketchUnit,
  type Pin,
  type Point,
  type Shape,
  type Tool,
} from "./imageSketch";

type Drag = { start: Point; item: Shape | Pin; handle?: string | undefined; creating: boolean };
const colors = ["#316bf5", "#ef4444", "#f59e0b", "#22c55e", "#ffffff", "#000000"];
const panel = "flex items-center gap-1 rounded-xl border bg-popover p-1.5 shadow-xl";

function replace(sketch: CanvasImageSketch, item: Shape | Pin): CanvasImageSketch {
  if ("kind" in item)
    return { ...sketch, elements: sketch.elements.map((s) => (s.id === item.id ? item : s)) };
  return { ...sketch, comments: sketch.comments.map((c) => (c.id === item.id ? item : c)) };
}

function without(sketch: CanvasImageSketch, id: string) {
  return {
    ...sketch,
    elements: sketch.elements.filter((s) => s.id !== id),
    comments: sketch.comments.filter((c) => c.id !== id),
  };
}

function pointer(event: PointerEvent<SVGSVGElement>) {
  return new DOMPoint(event.clientX, event.clientY).matrixTransform(
    event.currentTarget.getScreenCTM()!.inverse(),
  );
}

export function CanvasImageAnnotatorDialog({
  card,
  pinId,
  onClose,
  onSave,
}: {
  card: CanvasNode;
  pinId?: string | undefined;
  onClose: () => void;
  onSave: (sketch: CanvasImageSketch, file: File | null) => Promise<boolean>;
}) {
  const gt = useGT();
  const canvas = useCanvas();
  const source = card.sourceImageAttachmentId ?? card.imageAttachmentId;
  const asset = useAssetUrlState(
    canvas.environmentId,
    source && !card.imageSketch?.blankCanvas ? { _tag: "attachment", attachmentId: source } : null,
  );
  const [photo, setPhoto] = useState<HTMLImageElement | null>(null);
  const [failed, setFailed] = useState(false);
  const initialName = card.imageName?.replace(/\.[^.]+$/, "") || gt`Sketch`;
  const [name, setName] = useState(initialName);
  const [history, setHistory] = useState(() => [
    openSketch(
      card.imageSketch ?? { elements: [], comments: [], ...(!source && { blankCanvas: paper }) },
    ),
  ]);
  const [index, setIndex] = useState(0);
  const [preview, setPreview] = useState<CanvasImageSketch>();
  const saved = history[index]!;
  const sketch = preview ?? saved;
  const blank = sketch.blankCanvas;
  const width = blank?.width ?? photo?.naturalWidth ?? 1;
  const height = blank?.height ?? photo?.naturalHeight ?? 1;
  const unit = sketchUnit({ width, height }, !!blank);
  const [tool, setTool] = useState<Tool>("select");
  const [color, setColor] = useState(colors[0]!);
  const [size, setSize] = useState(1);
  const [selected, setSelected] = useState(pinId);
  const [editing, setEditing] = useState(!!pinId);
  const [rail, setRail] = useState(!!pinId);
  const [hover, setHover] = useState<string>();
  const [saving, setSaving] = useState(false);
  const drag = useRef<Drag | null>(null);
  const art = useRef<SVGGElement>(null);
  const shape = sketch.elements.find((s) => s.id === selected);
  const pin = sketch.comments.find((c) => c.id === selected);
  const label = pin ?? (shape?.kind === "text" ? shape : undefined);
  const hovered = sketch.comments.find((c) => c.id === hover);
  const tools = [
    ["select", "V", gt`Select`, MousePointer2Icon],
    ["rect", "R", gt`Box`, SquareIcon],
    ["ellipse", "O", gt`Circle`, CircleIcon],
    ["arrow", "A", gt`Arrow`, ArrowUpRightIcon],
    ["text", "T", gt`Text`, TypeIcon],
    ["comment", "C", gt`Comment`, MessageCircleIcon],
  ] as const;

  function commit(next: CanvasImageSketch) {
    setPreview(undefined);
    setEditing(false);
    if (next === saved) return;
    setHistory([...history.slice(0, index + 1), next]);
    setIndex(index + 1);
  }
  const completed = editing && label && !label.text.trim() ? saved : sketch;
  function finish() {
    commit(completed);
    return completed;
  }
  function step(delta: number) {
    drag.current = null;
    setPreview(undefined);
    setEditing(false);
    setSelected(undefined);
    setIndex(Math.max(0, Math.min(history.length - 1, index + delta)));
  }
  function choose(next: Tool) {
    finish();
    setSelected(undefined);
    setTool(next);
    if (next === "comment") setRail(true);
  }
  function remove(id: string) {
    commit(without(completed, id));
    art.current?.ownerSVGElement?.focus();
    setSelected(undefined);
  }
  function begin(event: PointerEvent<SVGSVGElement>) {
    if (event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    event.currentTarget.focus();
    const start = pointer(event);
    const target = event.target as SVGElement;
    const handle = target.dataset.handle;
    const id = target.closest<SVGElement>("[data-item]")?.dataset.item;
    const current = finish();
    const hit =
      current.comments.find((c) => c.id === id) ??
      (tool === "select" ? current.elements.find((s) => s.id === id) : undefined);
    const item = handle ? shape : hit;
    setHover(undefined);
    if (item) {
      setSelected(item.id);
      drag.current = { start, item, handle, creating: false };
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }
    setSelected(undefined);
    if (tool === "select") return;
    const point = { id: randomUUID(), x: start.x, y: start.y };
    setSelected(point.id);
    if (tool === "comment" || tool === "text") {
      setPreview(
        tool === "comment"
          ? { ...current, comments: [...current.comments, { ...point, text: "" }] }
          : {
              ...current,
              elements: [
                ...current.elements,
                { ...point, kind: "text", text: "", color, fontSize: fontSize(size) },
              ],
            },
      );
      setEditing(true);
      setTool("select");
      return;
    }
    const strokeWidth = sizes[size]! * unit;
    const created: Shape =
      tool === "arrow"
        ? {
            id: point.id,
            kind: tool,
            x1: start.x,
            y1: start.y,
            x2: start.x,
            y2: start.y,
            color,
            strokeWidth,
          }
        : { ...point, kind: tool, width: 0, height: 0, color, strokeWidth };
    drag.current = {
      start,
      item: created,
      creating: true,
      handle: tool === "arrow" ? "tip" : "se",
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function update(event: PointerEvent<SVGSVGElement>) {
    const gesture = drag.current;
    if (!gesture) {
      setHover((event.target as Element).closest<SVGElement>("[data-item]")?.dataset.item);
      return;
    }
    const { item, handle, start, creating } = gesture;
    const p = pointer(event);
    p.x = Math.min(width, Math.max(0, p.x));
    p.y = Math.min(height, Math.max(0, p.y));
    const dx = p.x - start.x,
      dy = p.y - start.y;
    if (Math.hypot(dx, dy) < 2 * unit && !preview) return;
    const next =
      handle && "kind" in item ? resize(item, handle, p, event.shiftKey) : move(item, dx, dy);
    setPreview(
      creating && "kind" in next
        ? { ...saved, elements: [...saved.elements, next] }
        : replace(saved, next),
    );
  }
  function end() {
    const gesture = drag.current;
    drag.current = null;
    if (!gesture) return;
    if (preview) commit(preview);
    else if (!("kind" in gesture.item)) setEditing(true);
    if (gesture.creating) setTool("select");
  }
  function fontSize(i: number) {
    return [24, 34, 50][i]! * unit;
  }
  function style(nextColor: string, nextSize: number) {
    setColor(nextColor);
    setSize(nextSize);
    if (!shape) return;
    const next = replace(
      sketch,
      shape.kind === "text"
        ? { ...shape, color: nextColor, fontSize: fontSize(nextSize) }
        : { ...shape, color: nextColor, strokeWidth: sizes[nextSize]! * unit },
    );
    if (editing) setPreview(next);
    else commit(next);
  }
  const matchedSize = shape
    ? sizes.findIndex((s, i) =>
        shape.kind === "text"
          ? Math.abs(fontSize(i) - shape.fontSize) < 0.5
          : Math.abs(s * unit - shape.strokeWidth) < 0.1,
      )
    : size;
  const activeSize = matchedSize >= 0 ? matchedSize : size;
  const activeColor = shape?.color ?? color;
  const renderStyles = (bordered: boolean) => (
    <>
      <div
        className={
          bordered ? "flex items-center gap-2 border-x px-3" : "flex items-center gap-2 px-1.5"
        }
      >
        {colors.map((value, i) => (
          <button
            type="button"
            key={value}
            aria-label={[gt`Blue`, gt`Red`, gt`Orange`, gt`Green`, gt`White`, gt`Black`][i]}
            aria-pressed={value === activeColor}
            className="size-4 cursor-pointer rounded-full border border-white/20 aria-pressed:ring-2 aria-pressed:ring-foreground aria-pressed:ring-inset"
            style={{ backgroundColor: value }}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => style(value, activeSize)}
          />
        ))}
      </div>
      {["S", "M", "L"].map((value, i) => (
        <Button
          key={value}
          size="icon-xs"
          variant={activeSize === i ? "secondary" : "ghost-muted"}
          aria-pressed={activeSize === i}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => style(activeColor, i)}
        >
          {value}
        </Button>
      ))}
    </>
  );
  function anchor(point: Point) {
    return { left: (point.x / width) * 100 + "%", top: (point.y / height) * 100 + "%" };
  }
  async function save() {
    // Remove any empty draft from the live SVG before taking its snapshot.
    const next = flushSync(() => {
      setSaving(true);
      return finish();
    });
    const empty = !next.blankCanvas && !next.comments.length && !next.elements.length;
    const unchanged =
      next === history[0] &&
      (!blank || name.trim() === initialName.trim()) &&
      Boolean(card.imageAttachmentId);
    if (unchanged || (empty && !card.sourceImageAttachmentId)) {
      onClose();
      return;
    }
    const result = empty
      ? null
      : await flattenSketch(
          next,
          photo,
          art.current!,
          (name.trim().replace(/\.png$/i, "") || gt`Sketch`) + ".png",
        ).catch(() => null);
    if (!empty && !result) toastManager.add({ type: "error", title: gt`Could not render image` });
    else if (await onSave(result?.sketch ?? next, result?.file ?? null)) {
      onClose();
      return;
    }
    setSaving(false);
  }
  const bounds = shape?.kind === "text" && !editing ? textBounds(shape) : undefined;
  const position =
    shape?.kind === "arrow"
      ? { x: (shape.x1 + shape.x2) / 2, y: Math.min(shape.y1, shape.y2) }
      : shape && {
          x: shape.x + (shape.kind === "text" ? (bounds?.width ?? 0) : shape.width) / 2,
          y: shape.y,
        };
  const ready = !!(blank || photo);
  return (
    <Dialog
      open
      onOpenChange={(open, details) => {
        if (open || saving) return;
        if (
          details.reason !== "escape-key" ||
          (!editing && !drag.current && !selected && tool === "select")
        ) {
          onClose();
          return;
        }
        details.cancel();
        if (editing || drag.current) {
          drag.current = null;
          setPreview(undefined);
          setEditing(false);
          if (![...saved.elements, ...saved.comments].some((item) => item.id === selected))
            setSelected(undefined);
        } else if (selected) setSelected(undefined);
        else choose("select");
      }}
    >
      <DialogPopup
        variant="media"
        showCloseButton={false}
        bottomStickOnMobile={false}
        onKeyDown={(event) => {
          if (saving || event.nativeEvent.isComposing) return;
          const key = event.key.toLowerCase();
          if ((event.target as Element).closest("textarea,input")) {
            if (editing && key === "enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              finish();
              art.current?.ownerSVGElement?.focus();
            }
            return;
          }
          if (event.metaKey || event.ctrlKey) {
            if (key === "z") {
              event.preventDefault();
              step(event.shiftKey ? 1 : -1);
            }
            return;
          }
          if (selected && (key === "delete" || key === "backspace")) {
            event.preventDefault();
            remove(selected);
          }
          const match = tools.find(([, shortcut]) => shortcut.toLowerCase() === key);
          if (match) {
            event.preventDefault();
            choose(match[0]);
          }
        }}
      >
        <div className="sr-only">
          <DialogTitle>{blank ? gt`Edit sketch` : gt`Annotate`}</DialogTitle>
        </div>
        <div className="flex h-[90dvh] w-[91vw] flex-col items-center gap-3" inert={saving}>
          {blank && (
            <div className="w-52 rounded-xl border bg-popover p-1 shadow-xl">
              <Input
                size="sm"
                aria-label={gt`Sketch name`}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
          )}
          <div className={panel + " max-w-full flex-wrap justify-center"}>
            {tools.map(([value, key, title, Icon]) => (
              <Button
                key={key}
                size="compact"
                variant={tool === value ? "secondary" : "ghost-muted"}
                title={title + " (" + key + ")"}
                aria-label={title}
                aria-pressed={tool === value}
                onClick={() => choose(value)}
              >
                <Icon />
                <span className="hidden xl:inline">{title}</span>
                <kbd className="hidden text-3xs opacity-60 lg:inline">{key}</kbd>
              </Button>
            ))}
            {renderStyles(true)}
            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label={gt`Undo`}
              disabled={!index}
              onClick={() => step(-1)}
            >
              <Undo2Icon />
            </Button>
            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label={gt`Redo`}
              disabled={index === history.length - 1}
              onClick={() => step(1)}
            >
              <Redo2Icon />
            </Button>
            <Button
              size="icon-sm"
              variant={rail ? "secondary" : "ghost-muted"}
              aria-label={gt`Comments`}
              aria-pressed={rail}
              onClick={() => setRail(!rail)}
            >
              <PanelRightIcon />
            </Button>
            <Button size="sm" variant="ghost" onClick={onClose}>
              <T>Cancel</T>
            </Button>
            <Button size="sm" disabled={!ready || saving} onClick={() => void save()}>
              <T>Done</T>
            </Button>
          </div>
          <div className="flex min-h-0 w-full flex-1 gap-5">
            <div className="relative grid min-w-0 flex-1 place-items-center [container-type:size]">
              {!ready && (
                <div className="text-sm text-white">
                  {failed || asset._tag === "Failure" ? gt`Image unavailable` : gt`Loading image…`}
                </div>
              )}
              <div
                className={
                  ready
                    ? "relative @container rounded-xl ring-1 ring-white/15"
                    : "pointer-events-none absolute opacity-0"
                }
                style={
                  ready
                    ? {
                        width: `min(100cqw, ${(100 * width) / height}cqh)`,
                        aspectRatio: width / height,
                      }
                    : undefined
                }
              >
                {!blank && asset._tag === "Success" && (
                  <AttachmentImage
                    key={asset.url}
                    crossOrigin="anonymous"
                    src={asset.url}
                    name={card.imageName ?? ""}
                    mimeType={card.imageMimeType}
                    alt=""
                    className="pointer-events-none absolute inset-0 size-full rounded-xl"
                    onLoad={(e) => setPhoto(e.currentTarget)}
                    onError={() => setFailed(true)}
                  />
                )}
                {ready && (
                  <>
                    <svg
                      className="relative size-full touch-none overflow-hidden rounded-xl select-none outline-none"
                      style={{ cursor: tool === "select" ? "default" : "crosshair" }}
                      viewBox={`0 0 ${width} ${height}`}
                      tabIndex={-1}
                      onPointerDown={begin}
                      onPointerMove={update}
                      onPointerUp={end}
                      onPointerCancel={() => {
                        drag.current = null;
                        setPreview(undefined);
                      }}
                      onPointerLeave={() => setHover(undefined)}
                      onDoubleClick={() => {
                        if (shape?.kind === "text") setEditing(true);
                      }}
                    >
                      <CanvasSketchDrawing
                        art={art}
                        sketch={sketch}
                        selected={shape}
                        textSelection={bounds}
                        editingTextId={editing && shape?.kind === "text" ? shape.id : undefined}
                        unit={unit}
                        selectable={tool === "select"}
                      />
                      {editing && shape?.kind === "text" && (
                        <foreignObject
                          x={shape.x}
                          y={shape.y}
                          width={width}
                          height={height}
                          className="pointer-events-none overflow-visible"
                          onPointerDown={(event) => event.stopPropagation()}
                        >
                          <textarea
                            rows={1}
                            wrap="off"
                            onBlur={finish}
                            key={shape.id}
                            autoFocus
                            aria-label={gt`Text`}
                            className="pointer-events-auto m-0 block field-sizing-content resize-none overflow-hidden rounded-xs border-0 bg-transparent p-0 whitespace-pre outline outline-primary"
                            style={{
                              color: shape.color,
                              fontFamily: TEXT_FONT,
                              fontWeight: TEXT_WEIGHT,
                              lineHeight: TEXT_LINE_HEIGHT,
                              fontSize: shape.fontSize,
                              minWidth: 96 * unit,
                              outlineWidth: 2 * unit,
                            }}
                            value={shape.text}
                            onChange={(e) =>
                              setPreview(replace(sketch, { ...shape, text: e.target.value }))
                            }
                          />
                        </foreignObject>
                      )}
                    </svg>
                    {shape && position && !editing && (
                      <div
                        className={"absolute z-10 -translate-x-1/2 " + panel}
                        style={{
                          left: `clamp(140px, ${(position.x / width) * 100}%, calc(100% - 140px))`,
                          top:
                            position.y / height < 0.13
                              ? `calc(${(position.y / height) * 100}% + 32px)`
                              : `calc(${(position.y / height) * 100}% - 56px)`,
                        }}
                      >
                        {renderStyles(false)}
                        <Button
                          size="icon-xs"
                          variant="ghost-destructive"
                          aria-label={gt`Delete`}
                          onClick={() => remove(shape.id)}
                        >
                          <Trash2Icon />
                        </Button>
                      </div>
                    )}
                    {hovered && !editing && (
                      <div
                        className="pointer-events-none absolute z-10 max-w-56 -translate-y-1/2 rounded-lg border bg-popover px-3 py-2 text-xs wrap-anywhere shadow-lg"
                        style={{
                          ...anchor(hovered),
                          transform:
                            hovered.x > width / 2
                              ? "translateX(calc(-100% - 20px))"
                              : "translateX(20px)",
                        }}
                      >
                        {hovered.text}
                      </div>
                    )}
                    {editing && pin && (
                      <div
                        className="absolute z-20 flex w-72 flex-col gap-2 rounded-xl border bg-popover p-3 text-sm shadow-xl"
                        style={{
                          left: `clamp(0px, calc(${(pin.x / width) * 100}% + 24px), calc(100% - 18rem))`,
                          top: `clamp(0px, calc(${(pin.y / height) * 100}% + 18px), calc(100% - 12rem))`,
                        }}
                      >
                        <div className="flex items-center justify-between">
                          <span>#{sketch.comments.indexOf(pin) + 1}</span>
                          <Button
                            size="icon-xs"
                            variant="ghost-muted"
                            aria-label={gt`Cancel`}
                            onClick={() => {
                              setPreview(undefined);
                              setEditing(false);
                              if (!saved.comments.some((item) => item.id === pin.id))
                                setSelected(undefined);
                            }}
                          >
                            <XIcon />
                          </Button>
                        </div>
                        <Textarea
                          key={pin.id}
                          autoFocus
                          placeholder={gt`Add a comment…`}
                          value={pin.text}
                          onChange={(e) =>
                            setPreview(replace(sketch, { ...pin, text: e.target.value }))
                          }
                        />
                        <div className="flex justify-between">
                          <Button
                            size="xs"
                            variant="ghost-destructive"
                            onClick={() => remove(pin.id)}
                          >
                            <Trash2Icon />
                            <T>Delete</T>
                          </Button>
                          <Button
                            size="xs"
                            disabled={!pin.text.trim()}
                            onClick={() => {
                              finish();
                              art.current?.ownerSVGElement?.focus();
                            }}
                          >
                            <T>Done</T>
                            <kbd>⌘↵</kbd>
                          </Button>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
            {rail && (
              <aside className="max-h-full w-64 max-w-[35%] self-start overflow-auto rounded-xl border bg-popover text-xs shadow-xl">
                <div className="flex items-center gap-2 p-3 font-medium">
                  <MessageCircleIcon className="size-4" />
                  <T>Comments</T> {sketch.comments.length}
                  <div className="ml-auto">
                    <Button
                      size="icon-xs"
                      variant="ghost-muted"
                      aria-label={gt`Close`}
                      onClick={() => setRail(false)}
                    >
                      <PanelRightIcon />
                    </Button>
                  </div>
                </div>
                {sketch.comments.map((c, i) => (
                  <div
                    key={c.id}
                    className="flex items-start gap-2 border-t p-3 aria-selected:bg-accent"
                    aria-selected={selected === c.id}
                  >
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 gap-2 text-left"
                      onClick={() => {
                        if (c.id === selected && editing) return;
                        finish();
                        setSelected(c.id);
                        setEditing(true);
                        setTool("select");
                      }}
                    >
                      <span className="grid size-6 shrink-0 place-items-center rounded-full rounded-bl-sm border border-white bg-primary text-white">
                        {i + 1}
                      </span>
                      <span className="whitespace-pre-wrap wrap-anywhere">
                        {c.text || gt`Add a comment…`}
                      </span>
                    </button>
                    <Button
                      size="icon-xs"
                      variant="ghost-destructive"
                      aria-label={gt`Delete`}
                      onClick={() => remove(c.id)}
                    >
                      <Trash2Icon />
                    </Button>
                  </div>
                ))}
              </aside>
            )}
          </div>
          <div className="flex items-center gap-4 rounded-lg border bg-popover/90 px-3 py-1 text-xs text-muted-foreground shadow-lg">
            {!blank && card.imageName}
            <span>{tool === "comment" ? gt`Click to add a comment` : gt`Drag to move`}</span>
            <span>
              <kbd>Shift</kbd> <T>Constrain</T>
            </span>
            <span>
              <kbd>Esc</kbd> <T>Cancel</T>
            </span>
          </div>
        </div>
      </DialogPopup>
    </Dialog>
  );
}
