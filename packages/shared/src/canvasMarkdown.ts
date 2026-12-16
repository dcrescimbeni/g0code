import type { CanvasAstBlockNode } from "@t3tools/contracts";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

import { parseMarkdownFileLink } from "./markdownLinks.ts";

const parser = unified().use(remarkParse).use(remarkGfm);
type MarkdownNode = ReturnType<typeof parser.parse>["children"][number];

interface TextNode {
  readonly type: string;
  readonly value?: string;
  readonly url?: string;
  readonly children?: ReadonlyArray<TextNode>;
}

function headingText(node: TextNode): string {
  return node.children?.map(headingText).join("") ?? node.value ?? "";
}

function fileLinks(node: TextNode): ReadonlyArray<string> {
  const files = new Set<string>();
  const visit = (child: TextNode) => {
    if (child.type === "link" && child.url !== undefined) {
      const file = parseMarkdownFileLink(child.url);
      if (file) files.add(file.path);
    }
    child.children?.forEach(visit);
  };
  visit(node);
  return [...files];
}

function sourceRange(markdown: string, node: MarkdownNode) {
  const start = node.position?.start;
  const end = node.position?.end;
  const lineOffset = (line: number) => {
    const breaks = [...markdown.matchAll(/\r\n|\r|\n/g)];
    const previous = breaks[line - 2];
    return line <= 1 ? 0 : previous ? previous.index + previous[0].length : markdown.length;
  };
  return {
    start: start?.offset ?? (start ? lineOffset(start.line) + start.column - 1 : 0),
    end: end?.offset ?? (end ? lineOffset(end.line) + end.column - 1 : markdown.length),
  };
}

export function parsePerforatedMarkdown(
  markdown: string,
  existingBlocks?: ReadonlyArray<CanvasAstBlockNode>,
): ReadonlyArray<CanvasAstBlockNode> {
  const headings: Array<{ depth: number; title: string }> = [];
  const existingById = new Map(existingBlocks?.map((block) => [block.blockId, block]));
  return parser.parse(markdown).children.map((node, index) => {
    const children =
      node.type === "paragraph"
        ? node.children.filter((child) => child.type !== "text" || child.value.trim())
        : [];
    const image = children.length === 1 && children[0]?.type === "image" ? children[0] : undefined;
    const type =
      node.type === "heading" ||
      node.type === "list" ||
      node.type === "code" ||
      node.type === "blockquote"
        ? node.type
        : image
          ? "image"
          : "paragraph";
    const prefix = {
      heading: node.type === "heading" ? "h" + node.depth : "h",
      list: "list",
      code: "code",
      blockquote: "quote",
      image: "img",
      paragraph: "p",
    }[type];
    const blockId = prefix + "-" + index;
    if (node.type === "heading") {
      while ((headings.at(-1)?.depth ?? 0) >= node.depth) headings.pop();
    }
    const headingTrail = headings.map(({ title }) => title);
    if (node.type === "heading") {
      headings.push({ depth: node.depth, title: headingText(node) });
    }
    const range = sourceRange(markdown, node);
    const existing = type === "code" ? existingById.get(blockId) : undefined;
    return {
      blockId,
      type,
      headingTrail,
      markdown: markdown.slice(range.start, range.end),
      referencedFiles: fileLinks(node),
      startLine: node.position?.start.line ?? 1,
      endLine: node.position?.end.line ?? 1,
      ...(node.type === "heading" ? { depth: node.depth } : {}),
      ...(node.type === "code" && node.lang ? { language: node.lang } : {}),
      ...(image
        ? { imageUrl: image.url, ...(image.alt == null ? {} : { imageAlt: image.alt }) }
        : {}),
      ...(existing?.codeVersions === undefined ? {} : { codeVersions: existing.codeVersions }),
      ...(existing?.activeCodeVersion === undefined
        ? {}
        : { activeCodeVersion: existing.activeCodeVersion }),
    };
  });
}

export function expandSectionBlockIds(
  blocks: ReadonlyArray<CanvasAstBlockNode>,
  headingBlockId: string,
): ReadonlyArray<string> {
  const index = blocks.findIndex((block) => block.blockId === headingBlockId);
  const heading = blocks[index];
  if (heading?.type !== "heading" || heading.depth === undefined) return [];
  const depth = heading.depth;
  const end = blocks.findIndex(
    (block, next) => next > index && block.type === "heading" && (block.depth ?? 0) <= depth,
  );
  return blocks.slice(index, end < 0 ? undefined : end).map(({ blockId }) => blockId);
}

export function extractFirstFencedCodeBlock(
  markdown: string,
): { markdown: string; language?: string } | null {
  for (const node of parser.parse(markdown).children) {
    if (node.type !== "code") continue;
    const range = sourceRange(markdown, node);
    const raw = markdown.slice(range.start, range.end);
    if (/^(?:\x60{3,}|~{3,})/.test(raw)) {
      return { markdown: raw, ...(node.lang ? { language: node.lang } : {}) };
    }
  }
  return null;
}

export function replaceCodeBlockInMarkdown(
  markdown: string,
  blocks: ReadonlyArray<CanvasAstBlockNode>,
  blockId: string,
  replacementCodeMarkdown: string,
): string {
  const index = blocks.findIndex((block) => block.blockId === blockId && block.type === "code");
  if (index < 0) return markdown;
  const node = parser.parse(markdown).children[index];
  if (node?.type !== "code") return markdown;
  const range = sourceRange(markdown, node);
  if (markdown.slice(range.start, range.end) !== blocks[index]?.markdown) return markdown;
  return markdown.slice(0, range.start) + replacementCodeMarkdown + markdown.slice(range.end);
}

function xmlText(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function xmlAttribute(value: string): string {
  return xmlText(value).replaceAll('"', "&quot;");
}

export function buildScopedContextPacket(input: {
  slices: ReadonlyArray<{
    sourceCardId: string;
    scope: string;
    breadcrumb: string;
    content: string;
    fallbackFiles?: ReadonlyArray<string>;
  }>;
  userPrompt: string;
}): string {
  if (input.slices.length === 0) return input.userPrompt;
  const slices = input.slices.map((slice, index) => {
    const lines = [
      '  <slice index="' +
        (index + 1) +
        '" source_card="' +
        xmlAttribute(slice.sourceCardId) +
        '" scope="' +
        xmlAttribute(slice.scope) +
        '">',
    ];
    const image = slice.scope === "image";
    const file = slice.scope === "file";
    const media = image || file;
    if (!media || slice.breadcrumb)
      lines.push("    <breadcrumb>" + xmlText(slice.breadcrumb) + "</breadcrumb>");
    const files: string[] = [];
    if (
      slice.fallbackFiles?.length &&
      (media || fileLinks(parser.parse(slice.content)).length === 0)
    ) {
      let length = 0;
      for (const path of new Set(slice.fallbackFiles)) {
        if (length + path.length > 145) continue;
        files.push(path);
        length += path.length + 2;
      }
    }
    const hint = files.length
      ? "Upstream turn inspected: " + files.join(", ") + " (read directly if relevant)."
      : "";
    if (image) {
      lines.push(
        "    <!-- Attached via provider multimodal image input API -->",
        "    <caption_or_filename>" + xmlText(slice.content) + "</caption_or_filename>",
      );
    } else if (file) {
      lines.push(
        "    <!-- Attached as file path in prompt attachments -->",
        "    <filename>" + xmlText(slice.content) + "</filename>",
      );
    }
    if (!media || hint) {
      const content = media ? hint : [slice.content, hint].filter(Boolean).join("\n\n");
      lines.push(
        "    <content>",
        ...xmlText(content)
          .split("\n")
          .map((line) => "      " + line),
        "    </content>",
      );
    }
    lines.push("  </slice>");
    return lines.join("\n");
  });
  return [
    "<canvas_context>",
    ...(slices.length ? [slices.join("\n\n")] : []),
    "</canvas_context>",
    "",
    "User Prompt: " + input.userPrompt,
  ].join("\n");
}
