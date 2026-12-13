import { describe, expect, it } from "vite-plus/test";

import {
  buildScopedContextPacket,
  expandSectionBlockIds,
  extractFirstFencedCodeBlock,
  parsePerforatedMarkdown,
  replaceCodeBlockInMarkdown,
} from "./canvasMarkdown.ts";
import { CanvasNodeId } from "@t3tools/contracts";

const fence = "\x60\x60\x60";

describe("parsePerforatedMarkdown", () => {
  it("preserves raw Markdown positions, section ancestors, and non-paragraph content", () => {
    const code = [fence + "ts", "const a = 1;", fence].join("\r\n");
    const markdown = [
      "# Work",
      "## *Detail*",
      "",
      "See [first](/abs/path:3), [second](rel/path.ts:42), [site](https://example.com).  ",
      "",
      "- first",
      "  - nested [schema](schema.sql)",
      "",
      code,
      "",
      "![Diagram](./diagram.png)",
      "",
      "> Quoted",
      "",
      "| Name |",
      "| ---- |",
      "| A    |",
      "",
      "---",
      "",
      "## Next",
      "",
      "Text ![inline](./diagram.png)",
    ].join("\r\n");
    const blocks = parsePerforatedMarkdown(markdown);
    expect(blocks.map(({ blockId }) => blockId)).toEqual([
      "h1-0",
      "h2-1",
      "p-2",
      "list-3",
      "code-4",
      "img-5",
      "quote-6",
      "p-7",
      "p-8",
      "h2-9",
      "p-10",
    ]);
    expect(blocks[1]).toMatchObject({ depth: 2, headingTrail: ["Work"] });
    expect(blocks[2]).toMatchObject({
      startLine: 4,
      endLine: 4,
      headingTrail: ["Work", "Detail"],
      referencedFiles: ["/abs/path", "rel/path.ts"],
    });
    expect(blocks[3]?.referencedFiles).toEqual(["schema.sql"]);
    expect(blocks[4]).toMatchObject({ language: "ts", startLine: 9, endLine: 11, markdown: code });
    expect(blocks[5]).toMatchObject({ imageUrl: "./diagram.png", imageAlt: "Diagram" });
    expect(blocks[7]?.markdown).toBe("| Name |\r\n| ---- |\r\n| A    |");
    expect(blocks[8]?.markdown).toBe("---");
    expect(blocks[10]?.headingTrail).toEqual(["Work", "Next"]);
    expect(expandSectionBlockIds(blocks, "h2-1")).toEqual([
      "h2-1",
      "p-2",
      "list-3",
      "code-4",
      "img-5",
      "quote-6",
      "p-7",
      "p-8",
    ]);
    expect(expandSectionBlockIds(blocks, "h1-0")).toEqual(blocks.map(({ blockId }) => blockId));
    expect(expandSectionBlockIds(blocks, "p-2")).toEqual([]);
  });

  it("replaces only the addressable code block and keeps its version metadata when re-parsed", () => {
    const code = [fence + "ts", "const a = 1", fence].join("\n");
    const replacement = "~~~js\nconst a = 2\n~~~";
    const markdown = code + "\n\nSame code again:\n\n" + code + "\n";
    const blocks = parsePerforatedMarkdown(markdown);
    const versions = [
      {
        version: 1,
        turnId: "turn",
        triggerPromptNodeId: CanvasNodeId.make("prompt"),
        markdown: code,
        createdAt: "2026-12-11T00:00:00Z",
      },
    ];
    const existing = blocks.map((block) =>
      block.blockId === "code-2"
        ? { ...block, codeVersions: versions, activeCodeVersion: 1 }
        : block,
    );
    const edited = replaceCodeBlockInMarkdown(markdown, existing, "code-2", replacement);
    expect(edited).toBe(code + "\n\nSame code again:\n\n" + replacement + "\n");
    expect(parsePerforatedMarkdown(edited, existing)[2]).toMatchObject({
      markdown: replacement,
      language: "js",
      codeVersions: versions,
      activeCodeVersion: 1,
    });
    expect(replaceCodeBlockInMarkdown(markdown, existing, "p-1", replacement)).toBe(markdown);
    expect(extractFirstFencedCodeBlock("    indented\n\n" + replacement + "\n\nDone.")).toEqual({
      markdown: replacement,
      language: "js",
    });
    expect(extractFirstFencedCodeBlock("    indented\n")).toBeNull();
  });
});

describe("buildScopedContextPacket", () => {
  it("serializes slices, escapes XML, and adds fallback files only for uncited content", () => {
    const output = buildScopedContextPacket({
      userPrompt: "What now?",
      slices: [
        {
          sourceCardId: 'card_"1',
          scope: "paragraph",
          breadcrumb: 'Root Prompt: "A" > B',
          content: "Read [source](./src/main.ts:9) & verify.",
          fallbackFiles: ["irrelevant.ts"],
        },
        {
          sourceCardId: "card_2",
          scope: "paragraph",
          breadcrumb: "B",
          content: "Avoid <blocking>.",
          fallbackFiles: ["src/fast.ts", "src/fast.ts", "schema.sql"],
        },
        {
          sourceCardId: "card_3",
          scope: "image",
          breadcrumb: "Draw A & B",
          content: "diagram.png",
          fallbackFiles: ["a&b.ts"],
        },
      ],
    });
    expect(output).toBe(
      [
        "<canvas_context>",
        '  <slice index="1" source_card="card_&quot;1" scope="paragraph">',
        '    <breadcrumb>Root Prompt: "A" &gt; B</breadcrumb>',
        "    <content>",
        "      Read [source](./src/main.ts:9) &amp; verify.",
        "    </content>",
        "  </slice>",
        "",
        '  <slice index="2" source_card="card_2" scope="paragraph">',
        "    <breadcrumb>B</breadcrumb>",
        "    <content>",
        "      Avoid &lt;blocking&gt;.",
        "      ",
        "      Upstream turn inspected: src/fast.ts, schema.sql (read directly if relevant).",
        "    </content>",
        "  </slice>",
        "",
        '  <slice index="3" source_card="card_3" scope="image">',
        "    <breadcrumb>Draw A &amp; B</breadcrumb>",
        "    <!-- Attached via provider multimodal image input API -->",
        "    <caption_or_filename>diagram.png</caption_or_filename>",
        "    <content>",
        "      Upstream turn inspected: a&amp;b.ts (read directly if relevant).",
        "    </content>",
        "  </slice>",
        "</canvas_context>",
        "",
        "User Prompt: What now?",
      ].join("\n"),
    );
    expect(buildScopedContextPacket({ slices: [], userPrompt: "Root" })).toBe("Root");
  });
});
