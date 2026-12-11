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

function rootBreadcrumb(snapshot: CanvasSnapshot, source: CanvasNode): string {
  const visited = new Set([source.id]);
  let node = source;
  let text = node.promptText;
  while (true) {
    const previousId =
      node.kind === "prompt"
        ? incomingContext(snapshot, node).find(({ source: upstream }) => upstream.kind !== "image")
            ?.source.id
        : producer(snapshot, node)?.sourceNodeId;
    if (previousId === undefined || visited.has(previousId)) break;
    const previous = snapshot.nodes.find(({ id }) => id === previousId);
    if (!previous) break;
    visited.add(previousId);
    node = previous;
    text = node.promptText ?? text;
  }
  return text ? 'Root Prompt: "' + text.replace(/\s+/g, " ").slice(0, 240) + '"' : "";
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
  const root = rootBreadcrumb(snapshot, source);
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
    breadcrumb: [root, ...trail].filter(Boolean).join(" > "),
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
  if (source.kind !== "response") return [];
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
