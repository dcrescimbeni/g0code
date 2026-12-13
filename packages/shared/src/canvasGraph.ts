import type {
  CanvasDiffVersionCheckpoint,
  CanvasNode,
  CanvasEdge,
  OrchestrationV2ThreadProjection,
  ProjectId,
} from "@t3tools/contracts";

export function isCanvasNodeVisible(node: CanvasNode) {
  return !node.collapsed && !node.tuckedIntoNodeId;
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
    fromTurnCount: Math.max(0, version.appRunOrdinal - 1),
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

export const CARD_WIDTH = 384;
type CardBox = CanvasNode["position"] & { width: number; height: number };

export function placeCanvasCard(
  start: CanvasNode["position"],
  occupied: readonly CardBox[],
  height = 360,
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

export function placeCanvasArtifact(parent: CardBox, occupied: readonly CardBox[], height: number) {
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

export function placeCanvasChild(parents: readonly CardBox[], occupied: readonly CardBox[]) {
  return placeCanvasCard(
    {
      x: Math.min(...parents.map((box) => box.x)),
      y: Math.max(...parents.map((box) => box.y + box.height)) + 112,
    },
    occupied,
    420,
  );
}

export const briefMention = /(?:^|[^\p{L}\p{N}_@./-])@brief(?![\p{L}\p{N}_/-]|\.\w)/u;

export function briefSourceText(node: CanvasNode) {
  switch (node.kind) {
    case "image":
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
