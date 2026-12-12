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
