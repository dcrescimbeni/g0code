import type {
  CanvasDiffVersionCheckpoint,
  CanvasNode,
  CanvasNodeId,
  CanvasEdge,
  OrchestrationV2ThreadProjection,
  ProjectId,
} from "@t3tools/contracts";

export function isCanvasNodeVisible(node: CanvasNode) {
  return !node.collapsed && !node.tuckedIntoNodeId && !node.settledAt;
}

export function canvasComponents(
  nodes: ReadonlyMap<CanvasNodeId, CanvasNode>,
  edges: readonly CanvasEdge[],
) {
  const neighbors = new Map<CanvasNodeId, CanvasNodeId[]>();
  for (const id of nodes.keys()) neighbors.set(id, []);
  for (const { sourceNodeId, targetNodeId } of edges) {
    if (!nodes.has(sourceNodeId) || !nodes.has(targetNodeId)) continue;
    neighbors.get(sourceNodeId)!.push(targetNodeId);
    neighbors.get(targetNodeId)!.push(sourceNodeId);
  }
  const components: CanvasNode[][] = [];
  const visited = new Set<CanvasNodeId>();
  for (const start of nodes.values()) {
    if (visited.has(start.id)) continue;
    const component = [start];
    visited.add(start.id);
    for (const node of component) {
      for (const id of neighbors.get(node.id)!) {
        if (visited.has(id)) continue;
        visited.add(id);
        component.push(nodes.get(id)!);
      }
    }
    components.push(component);
  }
  return components;
}

export function hasUpstreamPrompt(
  startId: CanvasNodeId,
  nodesById: ReadonlyMap<CanvasNodeId, CanvasNode>,
  incoming: ReadonlyMap<CanvasNodeId, readonly CanvasEdge[]>,
): boolean {
  const visited = new Set<CanvasNodeId>([startId]);
  const queue: CanvasNodeId[] = [startId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const edge of incoming.get(current) ?? []) {
      if (visited.has(edge.sourceNodeId)) continue;
      visited.add(edge.sourceNodeId);
      const source = nodesById.get(edge.sourceNodeId);
      if (!source) continue;
      if (source.kind === "prompt") return true;
      queue.push(source.id);
    }
  }
  return false;
}

export function diffThreadId(
  edges: readonly CanvasEdge[],
  source: CanvasNode,
  version: CanvasDiffVersionCheckpoint,
) {
  return (
    version.threadId ??
    edges.find(
      (edge) => edge.targetNodeId === source.id && edge.toolSummary?.runId === version.runId,
    )?.toolSummary?.threadId ??
    (source.latestRunId === version.runId ? source.backingThreadId : undefined)
  );
}

export function canvasDiffRange(version: CanvasDiffVersionCheckpoint) {
  return {
    fromTurnCount: version.fromTurnCount ?? Math.max(0, version.appRunOrdinal - 1),
    toTurnCount: version.appRunOrdinal,
    ignoreWhitespace: false,
  };
}

export function hotResumeSource(
  incoming: readonly { edge: CanvasEdge; source: CanvasNode | undefined }[],
) {
  if (incoming.length !== 1 || !incoming[0]) return undefined;
  const { edge, source } = incoming[0];
  if (!source?.backingThreadId || source.runStatus === "running") return undefined;
  const kind = edge.selector?.kind ?? "whole_card";
  if (
    (source.kind === "diff" &&
      (kind === "whole_card" || kind === "diff_files" || kind === "diff_lines")) ||
    (source.kind === "response" && kind === "whole_card" && !source.nativeRefConsumed)
  ) {
    return source;
  }
  return undefined;
}

export function canResumeCanvasThread(
  source: CanvasNode | undefined,
  projection: Pick<OrchestrationV2ThreadProjection, "thread" | "runs"> | undefined,
  projectId: ProjectId,
) {
  const thread = projection?.thread;
  return Boolean(
    source?.backingThreadId &&
    thread &&
    thread.projectId === projectId &&
    thread.deletedAt === null &&
    thread.archivedAt === null &&
    (source.latestRunId === undefined ||
      projection.runs.findLast(({ status }) => status !== "rolled_back")?.id ===
        source.latestRunId),
  );
}

export const CARD_WIDTH = 672;
export type CanvasCardBox = CanvasNode["position"] & { width: number; height: number };
export type CanvasHandleSide = "top" | "right" | "bottom" | "left";

export function isCanvasHandleSide(value: string | null | undefined): value is CanvasHandleSide {
  return value === "top" || value === "right" || value === "bottom" || value === "left";
}

export function normalizeCanvasHandle(
  handle: string | null | undefined,
  fallback: CanvasHandleSide,
): CanvasHandleSide {
  if (isCanvasHandleSide(handle)) return handle;
  if (handle === "artifact-out") return "right";
  if (handle === "artifact-in") return "left";
  return fallback;
}

export function bestCanvasHandles(
  source: CanvasCardBox,
  target: CanvasCardBox,
): { readonly sourceHandle: CanvasHandleSide; readonly targetHandle: CanvasHandleSide } {
  const dx = target.x + target.width / 2 - (source.x + source.width / 2);
  const dy = target.y + target.height / 2 - (source.y + source.height / 2);
  const nx = Math.abs(dx) / Math.max(1, (source.width + target.width) / 2);
  const ny = Math.abs(dy) / Math.max(1, (source.height + target.height) / 2);
  if (nx > ny) {
    return dx < 0
      ? { sourceHandle: "left", targetHandle: "right" }
      : { sourceHandle: "right", targetHandle: "left" };
  }
  return dy < 0
    ? { sourceHandle: "top", targetHandle: "bottom" }
    : { sourceHandle: "bottom", targetHandle: "top" };
}

export function placeCanvasCard(
  start: CanvasNode["position"],
  occupied: readonly CanvasCardBox[],
  height = 250,
) {
  const gap = 48;
  let { x, y } = start;
  for (const box of [...occupied].sort((a, b) => a.x - b.x)) {
    if (y >= box.y + box.height + gap || y + height + gap <= box.y) continue;
    if (x >= box.x + box.width + gap || x + CARD_WIDTH + gap <= box.x) continue;
    x = box.x + box.width + gap;
  }
  return { x, y };
}

export function placeCanvasArtifact(
  parent: CanvasCardBox,
  occupied: readonly CanvasCardBox[],
  height: number,
) {
  const gap = 48;
  const x = parent.x + parent.width + gap;
  let y = parent.y;
  for (const box of [...occupied].sort((a, b) => a.y - b.y)) {
    if (x >= box.x + box.width + gap || x + CARD_WIDTH + gap <= box.x) continue;
    if (y >= box.y + box.height + gap || y + height + gap <= box.y) continue;
    y = box.y + box.height + gap;
  }
  return { x, y };
}

export function placeCanvasChild(
  parents: readonly CanvasCardBox[],
  occupied: readonly CanvasCardBox[],
) {
  return placeCanvasCard(
    {
      x: Math.min(...parents.map((box) => box.x)),
      y: Math.max(...parents.map((box) => box.y + box.height)) + 112,
    },
    occupied,
  );
}

export const briefMention = /(?:^|[^\p{L}\p{N}_@./-])@brief(?![\p{L}\p{N}_/-]|\.\w)/u;

export function briefSourceText(node: CanvasNode) {
  switch (node.kind) {
    case "image":
    case "file":
      return "";
    case "note":
      return [node.title?.trim(), node.markdown?.trim()].filter(Boolean).join("\n\n");
    case "diff":
      return (
        node.diffVersions?.find((v) => v.version === node.activeDiffVersion)?.summaryMarkdown ??
        node.diffVersions?.at(-1)?.summaryMarkdown ??
        ""
      );
    case "prompt":
      return node.promptText ?? "";
    case "response":
      return node.markdown ?? "";
    case "zettel":
      return node.zettelSummary || node.title || "";
  }
}

export function isBriefSource(node: CanvasNode) {
  return (
    isCanvasNodeVisible(node) && node.runStatus !== "running" && !!briefSourceText(node).trim()
  );
}
