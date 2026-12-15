import type { CanvasImageSketch } from "@t3tools/contracts";
import { useId, type Ref } from "react";
import {
  arrowPath,
  handles,
  ink,
  TEXT_FONT,
  TEXT_LINE_HEIGHT,
  TEXT_WEIGHT,
  type Shape,
  textBounds,
} from "./imageSketch";

function Mark({ shape, unit }: { shape: Shape; unit: number }) {
  if (shape.kind === "text")
    return (
      <>
        <rect x={shape.x} y={shape.y} {...textBounds(shape)} />
        <text
          dominantBaseline="central"
          fontSize={shape.fontSize}
          fontWeight={TEXT_WEIGHT}
          fill={shape.color}
          stroke={shape.color === "#000000" ? "white" : "black"}
          strokeWidth={shape.fontSize / 6}
          paintOrder="stroke"
          xmlSpace="preserve"
        >
          {shape.text.split("\n").map((line, index) => {
            // Chromium rounds the textarea's half-leading down before painting the first line.
            const y = (index + 0.5) * shape.fontSize * TEXT_LINE_HEIGHT - 0.5;
            return (
              <tspan key={y} x={shape.x} y={shape.y + y}>
                {line || "\u200B"}
              </tspan>
            );
          })}
        </text>
      </>
    );
  const stroke = { stroke: shape.color, strokeWidth: shape.strokeWidth };
  if (shape.kind === "arrow") {
    const d = arrowPath(shape);
    return (
      <>
        <path d={d} {...stroke} />
        <path d={d} stroke="transparent" strokeWidth={22 * unit} />
      </>
    );
  }
  const { x, y, width, height } = shape;
  return shape.kind === "rect" ? (
    <rect x={x} y={y} width={width} height={height} rx={3 * unit} {...stroke} />
  ) : (
    <ellipse cx={x + width / 2} cy={y + height / 2} rx={width / 2} ry={height / 2} {...stroke} />
  );
}

export function CanvasSketchDrawing({
  sketch,
  unit,
  selected,
  textSelection,
  editingTextId,
  art,
  selectable,
}: {
  sketch: CanvasImageSketch;
  unit: number;
  selected: Shape | undefined;
  textSelection: ReturnType<typeof textBounds> | undefined;
  editingTextId?: string | undefined;
  art: Ref<SVGGElement>;
  selectable: boolean;
}) {
  const gridId = useId();
  const blank = sketch.blankCanvas;
  const radius = 20 * unit;
  return (
    <>
      {blank && (
        <g>
          <pattern id={gridId} width="22" height="22" patternUnits="userSpaceOnUse">
            <circle cx="11" cy="11" r="1.3" fill={ink.grid} />
          </pattern>
          <rect x="-100%" y="-100%" width="300%" height="300%" fill={ink.paper} />
          <rect x="-100%" y="-100%" width="300%" height="300%" fill={`url(#${gridId})`} />
        </g>
      )}
      <g ref={art} fontFamily={TEXT_FONT} strokeLinecap="round" strokeLinejoin="round">
        {sketch.elements.map((shape) =>
          shape.id === editingTextId ? null : (
            <g
              key={shape.id}
              data-item={shape.id}
              fill="transparent"
              className={selectable ? "cursor-move" : "pointer-events-none"}
            >
              <Mark shape={shape} unit={unit} />
            </g>
          ),
        )}
        {sketch.comments.map((pin, index) => (
          <g
            data-item={pin.id}
            key={pin.id}
            transform={`translate(${pin.x} ${pin.y})`}
            className="cursor-move"
          >
            <path
              d={`M ${-radius} 0 A ${radius} ${radius} 0 1 1 0 ${radius} H ${-radius} Z`}
              fill={ink.blue}
              stroke={ink.white}
              strokeWidth={2 * unit}
            />
            <text
              textAnchor="middle"
              dominantBaseline="central"
              fill={ink.white}
              fontWeight="bold"
              fontSize={radius}
            >
              {index + 1}
            </text>
          </g>
        ))}
      </g>
      {selected && (
        <g stroke={ink.blue} strokeWidth={2 * unit} fill={ink.white}>
          {selected.kind === "text" && textSelection && (
            <rect
              x={selected.x - 6 * unit}
              y={selected.y - 6 * unit}
              width={textSelection.width + 12 * unit}
              height={textSelection.height + 12 * unit}
              fill="none"
              pointerEvents="none"
            />
          )}
          {"width" in selected && (
            <rect
              x={selected.x}
              y={selected.y}
              width={selected.width}
              height={selected.height}
              fill="none"
              pointerEvents="none"
            />
          )}
          {handles(selected).map(({ name, x, y }) => (
            <rect
              key={name}
              data-handle={name}
              x={x - 7 * unit}
              y={y - 7 * unit}
              width={14 * unit}
              height={14 * unit}
              rx={(selected.kind === "arrow" ? 7 : 1) * unit}
              style={{ cursor: selected.kind === "arrow" ? "move" : name + "-resize" }}
            />
          ))}
        </g>
      )}
    </>
  );
}
