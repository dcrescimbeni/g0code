import { isCanvasNodeVisible } from "@t3tools/shared/canvasGraph";
import type {
  CanvasEdge,
  CanvasNode,
  CanvasSnapshot,
  OrchestrationGetTurnDiffResult,
} from "@t3tools/contracts";
import { expandSectionBlockIds, parsePerforatedMarkdown } from "@t3tools/shared/canvasMarkdown";
import { diffFileSection } from "@t3tools/source-control-core/server/diffFileRevisions";

export function canvasResponsePrompt(text: string) {
  return `<canvas_instructions>
For separate cards or distinct alternatives to explore (e.g. three approaches), call canvas_create_cards once with only the cards array (2–12 items). Give each item kind "response", a title and self-contained markdown. The first fills your running card. After success, acknowledge briefly. Answer inline for ordinary lists, steps, explicit single answers or if the tool is unavailable.
</canvas_instructions>

${text}`;
}

export function incomingContext(snapshot: CanvasSnapshot, prompt: CanvasNode) {
  const nodes = new Map(snapshot.nodes.map((node) => [node.id, node]));
  return snapshot.edges
    .flatMap((edge) => {
      if (edge.edgeKind !== "context" || edge.targetNodeId !== prompt.id) return [];
      const source = nodes.get(edge.sourceNodeId);
      if (!source || !isCanvasNodeVisible(source)) return [];
      return [{ edge, source }];
    })
    .sort(
      (a, b) =>
        a.source.position.x - b.source.position.x || a.source.position.y - b.source.position.y,
    );
}

function producer(snapshot: CanvasSnapshot, source: CanvasNode, runId = source.latestRunId) {
  return snapshot.edges.find(
    (edge) =>
      edge.targetNodeId === source.id &&
      edge.edgeKind !== "context" &&
      (!edge.toolSummary || runId === undefined || edge.toolSummary.runId === runId),
  );
}

function artifactParent(snapshot: CanvasSnapshot, source: CanvasNode) {
  if (source.kind !== "image" && source.kind !== "diff") return;
  const edge = producer(snapshot, source);
  const parent = edge && snapshot.nodes.find((node) => node.id === edge.sourceNodeId);
  return parent?.kind === "response" || parent?.kind === "diff" ? parent : undefined;
}

export function withImageParents(
  snapshot: CanvasSnapshot,
  context: ReturnType<typeof incomingContext>,
) {
  const included = new Set(context.map(({ source }) => source.id));
  return context.flatMap((entry) => {
    const parent =
      entry.source.kind === "image" ? artifactParent(snapshot, entry.source) : undefined;
    if (!parent || !isCanvasNodeVisible(parent) || included.has(parent.id)) return [entry];
    included.add(parent.id);
    const edge: CanvasEdge = {
      ...entry.edge,
      sourceNodeId: parent.id,
      selector: { kind: "whole_card" },
    };
    return [{ source: parent, edge }, entry];
  });
}

export function annotationTexts(annotations: CanvasNode["annotations"]) {
  return (annotations ?? []).map(
    ({ record }) =>
      (record.kind === "review-comment" ? record.text : record.comment).trim() || record.label,
  );
}

function promptContent(node: CanvasNode) {
  return node.promptText?.trim() ? node.promptText : annotationTexts(node.annotations).join("\n");
}

function promptBreadcrumbTrail(
  snapshot: CanvasSnapshot,
  source: CanvasNode,
): ReadonlyArray<string> {
  const nodes = new Map(snapshot.nodes.map((node) => [node.id, node]));
  const visited = new Set<string>();
  const prompts: string[] = [];

  const visit = (node: CanvasNode) => {
    if (visited.has(node.id)) return;
    visited.add(node.id);

    if (node.kind === "prompt") {
      for (const { source: upstream } of incomingContext(snapshot, node)) {
        if (upstream.kind !== "image" && upstream.kind !== "file") visit(upstream);
      }
      const content = promptContent(node);
      if (content) prompts.push(content);
      return;
    }

    if (node.kind === "diff" && node.diffVersions?.length) {
      // A new edit after restore branches from the restored version.
      const lineage = [];
      let active = node.activeDiffVersion ?? node.diffVersions.at(-1)?.version;
      for (const version of node.diffVersions.toReversed()) {
        if (version.version !== active) continue;
        lineage.push(version);
        active = version.parentVersion ?? version.version - 1;
      }
      for (const version of lineage.reverse()) {
        const trigger = nodes.get(version.triggerPromptNodeId);
        if (trigger) visit(trigger);
      }
    }

    const edge = producer(snapshot, node);
    const previous = edge ? nodes.get(edge.sourceNodeId) : undefined;
    if (previous) visit(previous);
    if (
      node.kind === "image" &&
      previous?.kind === "response" &&
      node.latestRunId !== previous.latestRunId
    ) {
      const edit = producer(snapshot, previous, node.latestRunId);
      const trigger = edit && nodes.get(edit.sourceNodeId);
      if (trigger) visit(trigger);
    }
  };

  visit(source);

  return prompts.map((prompt, index) => {
    const label = index === 0 ? "Root Prompt" : `Prompt ${index + 1}`;
    const normalized = prompt.replace(/\s+/g, " ").trim().slice(0, 240);
    return `${label}: "${normalized}"`;
  });
}

export function focusedDiff(result: OrchestrationGetTurnDiffResult, paths?: ReadonlyArray<string>) {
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
        if (!repo.relativePath) sections.push(diffFileSection(repo.diff, path));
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
  const prompts = source.kind === "note" ? [source.title] : promptBreadcrumbTrail(snapshot, source);
  const activeVersion = source.diffVersions?.find(
    ({ version }) => version === source.activeDiffVersion,
  );
  const parent = artifactParent(snapshot, source);
  const footprint =
    source.kind === "diff" && activeVersion
      ? (snapshot.edges.find(
          (candidate) =>
            candidate.targetNodeId === source.id &&
            candidate.toolSummary?.runId === activeVersion.runId,
        )?.toolSummary ??
        (parent ? producer(snapshot, parent, activeVersion.runId)?.toolSummary : undefined))
      : producer(snapshot, parent ?? source, source.latestRunId)?.toolSummary;
  const fallbackFiles = [...(footprint?.filesRead ?? []), ...(footprint?.filesEdited ?? [])];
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
        return [slice("whole_card", promptContent(source))];
      case "image": {
        const name = source.imageName ?? "Image";
        const comments = source.imageSketch?.comments
          .map(({ text }) => text.trim())
          .filter(Boolean);
        return [
          slice(
            "image",
            comments?.length
              ? [
                  "Image comments on " + name + ":",
                  ...comments.map((text, index) => "[" + (index + 1) + "] " + text),
                ].join("\n")
              : name,
          ),
        ];
      }
      case "file":
        return [slice("file", source.fileName ?? "File")];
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
    }
  }
  if (source.kind !== "response" && source.kind !== "note") return [];
  const blocks = source.parsedBlocks ?? parsePerforatedMarkdown(source.markdown ?? "");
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
