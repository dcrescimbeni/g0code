import { describe, expect, it } from "vite-plus/test";

import { canvasDiffLineSelector, parseCanvasDiff } from "./canvasDiff";

describe("canvas diff selections", () => {
  it("keeps unrelated hunks and files separate when constructing a range", () => {
    const files = parseCanvasDiff(
      [
        "diff --git a/a.ts b/a.ts",
        "--- a/a.ts",
        "+++ b/a.ts",
        "@@ -42,2 +42,2 @@ example",
        " context",
        "-before",
        "+after",
        "@@ -51 +51 @@",
        "-original",
        "+updated",
        "diff --git a/b.ts b/b.ts",
        "--- a/b.ts",
        "+++ b/b.ts",
        "@@ -0,0 +1 @@",
        "+other",
      ].join("\n"),
      "workspace/",
    );
    const file = files.get("workspace/a.ts");
    expect([...files.keys()]).toEqual(["workspace/a.ts", "workspace/b.ts"]);
    expect(file?.hunks.map(({ start, end }) => [start, end])).toEqual([
      [0, 2],
      [3, 4],
    ]);
    expect(
      file?.lines.map(({ oldLineNumber, newLineNumber }) => [oldLineNumber, newLineNumber]),
    ).toEqual([
      [42, 42],
      [43, null],
      [null, 43],
      [51, null],
      [null, 51],
    ]);
    expect(canvasDiffLineSelector("a.ts", file?.lines.slice(1) ?? [])).toEqual({
      kind: "diff_lines",
      filePath: "a.ts",
      startLine: 43,
      endLine: 51,
      patchExcerpt: "@@ -43,1 +43,1 @@\n-before\n+after\n@@ -51,1 +51,1 @@\n-original\n+updated",
    });
  });

  it("uses original line numbers for a deleted file", () => {
    const file = parseCanvasDiff(
      "diff --git a/a.ts b/a.ts\ndeleted file mode 100644\n--- a/a.ts\n+++ /dev/null\n@@ -1,2 +0,0 @@\n-first\n-second\n",
    ).get("a.ts");
    expect(canvasDiffLineSelector("a.ts", file?.lines ?? [])).toEqual({
      kind: "diff_lines",
      filePath: "a.ts",
      startLine: 1,
      endLine: 2,
      patchExcerpt: "@@ -1,2 +0,0 @@\n-first\n-second",
    });
  });
});
