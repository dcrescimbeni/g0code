import { parsePatchFiles } from "@pierre/diffs/utils/parsePatchFiles";
import type { CanvasSliceSelector } from "@t3tools/contracts";
import { formatDiffExcerpt, type DiffExcerptLine } from "@t3tools/shared/diffExcerpt";

export function parseCanvasDiff(patch: string, prefix = "") {
  try {
    return new Map(
      parsePatchFiles(patch).flatMap(({ files }) =>
        files.map((file) => {
          const lines: DiffExcerptLine[] = [];
          const hunks = file.hunks.map((hunk) => {
            const start = lines.length;
            let oldPosition = hunk.deletionStart + Number(hunk.deletionCount === 0);
            let newPosition = hunk.additionStart + Number(hunk.additionCount === 0);
            let oldIndex = hunk.deletionLineIndex;
            let newIndex = hunk.additionLineIndex;
            const push = (change: DiffExcerptLine["change"]) => {
              const content =
                change === "delete" ? file.deletionLines[oldIndex] : file.additionLines[newIndex];
              lines.push({
                change,
                oldPosition,
                newPosition,
                oldLineNumber: change === "add" ? null : oldPosition,
                newLineNumber: change === "delete" ? null : newPosition,
                content: content?.replace(/\r?\n$/, "") ?? "",
              });
              if (change !== "add") {
                oldPosition++;
                oldIndex++;
              }
              if (change !== "delete") {
                newPosition++;
                newIndex++;
              }
            };
            for (const segment of hunk.hunkContent) {
              if (segment.type === "context") {
                for (let index = 0; index < segment.lines; index++) push("context");
              } else {
                for (let index = 0; index < segment.deletions; index++) push("delete");
                for (let index = 0; index < segment.additions; index++) push("add");
              }
            }
            return {
              header: hunk.hunkSpecs ?? formatDiffExcerpt(lines.slice(start)).split("\n")[0],
              start,
              end: lines.length - 1,
            };
          });
          return [prefix + file.name, { hunks, lines, file }] as const;
        }),
      ),
    );
  } catch {
    return new Map<string, never>();
  }
}

export function canvasDiffLineSelector(
  filePath: string,
  lines: readonly DiffExcerptLine[],
): Extract<CanvasSliceSelector, { kind: "diff_lines" }> | null {
  const current = lines.flatMap(({ newLineNumber }) => newLineNumber ?? []);
  const numbers = current.length
    ? current
    : lines.flatMap(({ oldLineNumber }) => oldLineNumber ?? []);
  const first = numbers[0];
  const last = numbers.at(-1);
  return first === undefined || last === undefined
    ? null
    : {
        kind: "diff_lines",
        filePath,
        startLine: first,
        endLine: last,
        patchExcerpt: formatDiffExcerpt(lines),
      };
}
