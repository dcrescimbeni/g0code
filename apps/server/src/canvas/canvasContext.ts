import type {
  CanvasDiffVersionCheckpoint,
  CanvasEdge,
  CanvasNode,
  CanvasSnapshot,
  OrchestrationGetFullThreadDiffResult,
} from "@t3tools/contracts";
import { expandSectionBlockIds, parsePerforatedMarkdown } from "@t3tools/shared/canvasMarkdown";
import { diffFileSection } from "@t3tools/source-control-core/server/diffFileRevisions";

export function incomingContext(snapshot: CanvasSnapshot, prompt: CanvasNode) {
  const nodes = new Map(snapshot.nodes.map((node) => [node.id, node]));
  return snapshot.edges
    .flatMap((edge) => {
      if (edge.edgeKind !== "context" || edge.targetNodeId !== prompt.id) return [];
      const source = nodes.get(edge.sourceNodeId);
      if (source === undefined) return [];
      if (
        source.tuckedIntoNodeId &&
        snapshot.edges.some(
          (candidate) => candidate.id === source.tuckedIntoNodeId + ":context:" + edge.id,
        )
      )
        return [];
      return [{ edge, source }];
    })
    .sort(
      (a, b) =>
        a.source.position.x - b.source.position.x || a.source.position.y - b.source.position.y,
    );
}

export function diffThreadId(
  snapshot: CanvasSnapshot,
  source: CanvasNode,
  version: CanvasDiffVersionCheckpoint,
) {
  return (
    snapshot.edges.find(
      (edge) => edge.targetNodeId === source.id && edge.toolSummary?.runId === version.runId,
    )?.toolSummary?.threadId ?? source.backingThreadId
  );
}

function producer(snapshot: CanvasSnapshot, source: CanvasNode) {
  return snapshot.edges.find(
    (edge) =>
      edge.targetNodeId === source.id &&
      edge.edgeKind !== "context" &&
      (source.latestRunId === undefined || edge.toolSummary?.runId === source.latestRunId),
  );
}

function promptBreadcrumbTrail(
  snapshot: CanvasSnapshot,
  source: CanvasNode,
): ReadonlyArray<string> {
  const nodes = new Map(snapshot.nodes.map((node) => [node.id, node]));
  const visited = new Set<string>();
  const prompts: CanvasNode[] = [];

  const visit = (node: CanvasNode) => {
    if (visited.has(node.id)) return;
    visited.add(node.id);

    if (node.kind === "prompt") {
      for (const { source: upstream } of incomingContext(snapshot, node)) {
        if (upstream.kind !== "image") visit(upstream);
      }
      if (node.promptText?.trim()) prompts.push(node);
      return;
    }

    if (node.kind === "zettel") {
      for (const childId of node.zettelChildNodeIds ?? []) {
        const child = nodes.get(childId);
        if (child) visit(child);
      }
      return;
    }

    if (node.kind === "diff" && node.diffVersions?.length) {
      const sorted = node.diffVersions.toSorted((a, b) => a.version - b.version);
      for (const version of sorted) {
        const trigger = nodes.get(version.triggerPromptNodeId);
        if (trigger) visit(trigger);
      }
    }

    const edge = producer(snapshot, node);
    const previous = edge ? nodes.get(edge.sourceNodeId) : undefined;
    if (previous) visit(previous);
  };

  visit(source);

  return prompts.map((prompt, index) => {
    const label = index === 0 ? "Root Prompt" : `Prompt ${index + 1}`;
    const normalized = (prompt.promptText ?? "").replace(/\s+/g, " ").trim().slice(0, 240);
    return `${label}: "${normalized}"`;
  });
}

export function focusedDiff(
  result: OrchestrationGetFullThreadDiffResult,
  paths?: ReadonlyArray<string>,
) {
  if (paths === undefined)
    return [result.diff, ...(result.repositories?.map((repo) => repo.diff) ?? [])]
      .filter(Boolean)
      .join("\n");
  return paths
    .flatMap((path) => {
      const sections = [diffFileSection(result.diff, path)];
      for (const repo of result.repositories ?? []) {
        const prefix = repo.relativePath + "/";
        if (path.startsWith(prefix)) {
          sections.push(diffFileSection(repo.diff, path.slice(prefix.length)));
        }
        sections.push(diffFileSection(repo.diff, path));
      }
      return [...new Set(sections.filter((section) => section !== null))];
    })
    .join("\n");
}

export function contextSlices(
  snapshot: CanvasSnapshot,
  source: CanvasNode,
  edge: CanvasEdge,
  patch?: string,
) {
  const selector = edge.selector ?? { kind: "whole_card" };
  const prompts =
    source.kind === "note"
      ? [source.title, source.sourceUrl]
      : promptBreadcrumbTrail(snapshot, source);
  const activeVersion = source.diffVersions?.find(
    ({ version }) => version === source.activeDiffVersion,
  );
  const footprint =
    source.kind === "diff" && activeVersion
      ? snapshot.edges.find(
          (candidate) =>
            candidate.targetNodeId === source.id &&
            candidate.toolSummary?.runId === activeVersion.runId,
        )?.toolSummary
      : producer(snapshot, source)?.toolSummary;
  const fallbackFiles = [
    ...(footprint?.filesRead ?? []),
    ...(footprint?.filesEdited ?? []),
    ...(source.zettelReferencedFiles ?? []),
  ];
  const slice = (scope: string, content: string, trail: ReadonlyArray<string> = []) => ({
    sourceCardId: source.id,
    scope,
    breadcrumb: [...prompts, ...trail].filter(Boolean).join(" > "),
    content,
    fallbackFiles,
  });
  if (selector.kind === "diff_lines") {
    return source.kind === "diff"
      ? [
          slice("diff_lines", selector.patchExcerpt, [
            selector.filePath + ":" + selector.startLine + "-" + selector.endLine,
          ]),
        ]
      : [];
  }
  if (selector.kind === "diff_files") {
    return source.kind === "diff" && patch ? [slice("diff_files", patch, selector.filePaths)] : [];
  }
  if (selector.kind === "whole_card") {
    switch (source.kind) {
      case "prompt":
        return [slice("whole_card", source.promptText ?? "")];
      case "image":
        return [slice("image", source.imageName ?? "Image")];
      case "response":
      case "note":
        return [slice("whole_card", source.markdown ?? "")];
      case "diff":
        return [
          slice(
            "whole_card",
            patch ?? "",
            activeVersion?.filesChanged.map(({ path }) => path),
          ),
        ];
      case "zettel":
        return [slice("zettel", source.zettelSummary ?? "", [source.title ?? "Zettel"])];
    }
  }
  if (source.kind !== "response" && source.kind !== "note") return [];
  const blocks = source.parsedBlocks ?? parsePerforatedMarkdown(source.markdown ?? "");
  if (selector.kind === "markdown_span") {
    const block = blocks.find(({ blockId }) => blockId === selector.blockId);
    return block && selector.selectedText.trim()
      ? [slice("markdown_span", selector.selectedText, block.headingTrail)]
      : [];
  }
  const selected = new Set(selector.blockIds);
  if (
    selected.size === 0 ||
    [...selected].some((id) => !blocks.some(({ blockId }) => blockId === id))
  ) {
    return [];
  }
  const included = new Set<string>();
  return blocks.flatMap((block) => {
    if (!selected.has(block.blockId) || included.has(block.blockId)) return [];
    const ids =
      block.type === "heading" ? expandSectionBlockIds(blocks, block.blockId) : [block.blockId];
    for (const id of ids) included.add(id);
    return [
      slice(
        block.type === "image" ? "markdown_image" : block.type,
        blocks
          .filter(({ blockId }) => ids.includes(blockId))
          .map(({ markdown }) => markdown)
          .join("\n\n"),
        block.headingTrail,
      ),
    ];
  });
}
