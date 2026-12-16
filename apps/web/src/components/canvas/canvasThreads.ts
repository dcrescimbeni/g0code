import type { CanvasEdge, CanvasNode, CanvasNodeId } from "@t3tools/contracts";
import { isCanvasNodeVisible } from "@t3tools/shared/canvasGraph";

export type CanvasThreadStatus = "running" | "failed" | "done" | "idle";

export type CanvasThreadItem = {
  readonly node: CanvasNode;
  readonly depth: 0 | 1 | 2;
  readonly isContextInput: boolean;
  readonly isTucked: boolean;
  readonly hostNodeId?: CanvasNodeId;
  readonly status: CanvasThreadStatus;
  readonly label: string;
};

export type CanvasThread = {
  readonly id: CanvasNodeId;
  readonly anchorNodeId: CanvasNodeId;
  readonly title: string;
  readonly status: CanvasThreadStatus;
  readonly nodeIds: readonly CanvasNodeId[];
  readonly cardCount: number;
  readonly runningCount: number;
  readonly items: readonly CanvasThreadItem[];
};

function compareStrings(a: string, b: string) {
  return a === b ? 0 : a < b ? -1 : 1;
}

function compareAnchorOrder(a: CanvasNode, b: CanvasNode) {
  return (
    compareStrings(a.createdAt, b.createdAt) ||
    a.position.y - b.position.y ||
    a.position.x - b.position.x ||
    compareStrings(a.id, b.id)
  );
}

function compareSpatialOrder(a: CanvasNode, b: CanvasNode) {
  return (
    a.position.y - b.position.y ||
    a.position.x - b.position.x ||
    compareStrings(a.createdAt, b.createdAt) ||
    compareStrings(a.id, b.id)
  );
}

function firstCleanLine(text: string | undefined): string {
  if (!text) return "";
  for (const rawLine of text.split(/\r?\n/)) {
    const cleaned = rawLine
      .replace(/^\s*(?:#{1,6}\s+|>\s+|[-*+]\s+|\d+\.\s+)/, "")
      .replaceAll(/\s+/g, " ")
      .trim();
    if (cleaned) return cleaned;
  }
  return "";
}

export function canvasNodeLabel(node: CanvasNode): string {
  switch (node.kind) {
    case "prompt":
      return firstCleanLine(node.promptText) || firstCleanLine(node.title);
    case "response":
      return firstCleanLine(node.title) || firstCleanLine(node.markdown);
    case "note":
      return firstCleanLine(node.title) || firstCleanLine(node.markdown);
    case "diff": {
      const version =
        node.diffVersions?.find((entry) => entry.version === node.activeDiffVersion) ??
        node.diffVersions?.at(-1);
      return firstCleanLine(node.title) || firstCleanLine(version?.summaryMarkdown);
    }
    case "image":
      return firstCleanLine(node.title) || firstCleanLine(node.imageName);
    case "file":
      return firstCleanLine(node.title) || firstCleanLine(node.fileName);
    case "zettel":
      return firstCleanLine(node.title) || firstCleanLine(node.zettelSummary);
  }
}

function canvasNodeStatus(
  node: CanvasNode,
  runningNodes: ReadonlySet<CanvasNodeId>,
): CanvasThreadStatus {
  if (runningNodes.has(node.id) || node.runStatus === "running") return "running";
  if (node.runStatus === "failed") return "failed";
  if (node.runStatus === "completed") return "done";
  return "idle";
}

function clampDepth(depth: number): 0 | 1 | 2 {
  if (depth <= 0) return 0;
  if (depth === 1) return 1;
  return 2;
}

function hasUpstreamPrompt(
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

function pickAnchorNode(
  component: readonly CanvasNode[],
  nodesById: ReadonlyMap<CanvasNodeId, CanvasNode>,
  incoming: ReadonlyMap<CanvasNodeId, readonly CanvasEdge[]>,
  tuckedByHost: ReadonlyMap<CanvasNodeId, readonly CanvasNode[]>,
): CanvasNode {
  const prompts = component.filter((node) => node.kind === "prompt");
  if (prompts.length > 0) {
    const roots = prompts.filter((prompt) => !hasUpstreamPrompt(prompt.id, nodesById, incoming));
    const candidates = roots.length > 0 ? roots : prompts;
    return [...candidates].sort(compareAnchorOrder)[0]!;
  }

  const tuckedHosts = component.filter((node) => (tuckedByHost.get(node.id)?.length ?? 0) > 0);
  if (tuckedHosts.length > 0) {
    return [...tuckedHosts].sort(compareAnchorOrder)[0]!;
  }

  return [...component].sort(compareAnchorOrder)[0]!;
}

export function deriveCanvasThreads(
  nodes: readonly CanvasNode[],
  edges: readonly CanvasEdge[],
  runningNodes: ReadonlySet<CanvasNodeId>,
): {
  readonly threads: readonly CanvasThread[];
  readonly looseCards: readonly CanvasNode[];
  readonly threadIdByNodeId: ReadonlyMap<CanvasNodeId, CanvasNodeId>;
} {
  const visibleNodes = nodes.filter(isCanvasNodeVisible);
  const visibleById = new Map(visibleNodes.map((node) => [node.id, node]));
  const tuckedByHost = new Map<CanvasNodeId, CanvasNode[]>();

  for (const node of nodes) {
    if (!node.tuckedIntoNodeId || !visibleById.has(node.tuckedIntoNodeId)) continue;
    const list = tuckedByHost.get(node.tuckedIntoNodeId);
    if (list) list.push(node);
    else tuckedByHost.set(node.tuckedIntoNodeId, [node]);
  }
  for (const list of tuckedByHost.values()) {
    list.sort(compareAnchorOrder);
  }

  const undirected = new Map<CanvasNodeId, Set<CanvasNodeId>>();
  const incoming = new Map<CanvasNodeId, CanvasEdge[]>();
  const outgoing = new Map<CanvasNodeId, CanvasEdge[]>();

  const linkUndirected = (a: CanvasNodeId, b: CanvasNodeId) => {
    let setA = undirected.get(a);
    if (!setA) {
      setA = new Set();
      undirected.set(a, setA);
    }
    setA.add(b);
    let setB = undirected.get(b);
    if (!setB) {
      setB = new Set();
      undirected.set(b, setB);
    }
    setB.add(a);
  };

  for (const edge of edges) {
    if (!visibleById.has(edge.sourceNodeId) || !visibleById.has(edge.targetNodeId)) continue;
    linkUndirected(edge.sourceNodeId, edge.targetNodeId);
    if (edge.edgeKind === "context" || edge.edgeKind === "spawn") {
      const inList = incoming.get(edge.targetNodeId);
      if (inList) inList.push(edge);
      else incoming.set(edge.targetNodeId, [edge]);

      const outList = outgoing.get(edge.sourceNodeId);
      if (outList) outList.push(edge);
      else outgoing.set(edge.sourceNodeId, [edge]);
    }
  }

  const visitedComponents = new Set<CanvasNodeId>();
  const rawThreads: Array<{
    anchor: CanvasNode;
    component: CanvasNode[];
    allNodes: CanvasNode[];
  }> = [];
  const looseCards: CanvasNode[] = [];

  for (const start of visibleNodes) {
    if (visitedComponents.has(start.id)) continue;
    const component: CanvasNode[] = [];
    const queue: CanvasNodeId[] = [start.id];
    visitedComponents.add(start.id);
    while (queue.length > 0) {
      const currentId = queue.shift()!;
      const node = visibleById.get(currentId);
      if (node) component.push(node);
      for (const neighbor of undirected.get(currentId) ?? []) {
        if (visitedComponents.has(neighbor)) continue;
        visitedComponents.add(neighbor);
        queue.push(neighbor);
      }
    }

    const tuckedInComponent = component.flatMap((node) => tuckedByHost.get(node.id) ?? []);
    const allNodes = [...component, ...tuckedInComponent];
    const isThread = allNodes.some(
      (node) =>
        node.kind === "prompt" ||
        node.kind === "response" ||
        node.kind === "diff" ||
        node.backingThreadId !== undefined ||
        node.runStatus !== undefined ||
        runningNodes.has(node.id),
    );

    if (!isThread) {
      looseCards.push(...component);
      continue;
    }

    const anchor = pickAnchorNode(component, visibleById, incoming, tuckedByHost);
    rawThreads.push({ anchor, component, allNodes });
  }

  const threadIdByNodeId = new Map<CanvasNodeId, CanvasNodeId>();

  const threads: CanvasThread[] = rawThreads
    .sort((a, b) => compareAnchorOrder(b.anchor, a.anchor))
    .map(({ anchor, component, allNodes }) => {
      for (const node of allNodes) {
        threadIdByNodeId.set(node.id, anchor.id);
      }

      let runningCount = 0;
      let hasFailed = false;
      let hasCompleted = false;
      for (const node of allNodes) {
        const status = canvasNodeStatus(node, runningNodes);
        if (status === "running") runningCount += 1;
        else if (status === "failed") hasFailed = true;
        else if (status === "done" || node.kind === "response" || node.kind === "diff") {
          hasCompleted = true;
        }
      }

      const status: CanvasThreadStatus =
        runningCount > 0 ? "running" : hasFailed ? "failed" : hasCompleted ? "done" : "idle";

      const items: CanvasThreadItem[] = [];
      const emitted = new Set<CanvasNodeId>();

      const emitTucked = (hostId: CanvasNodeId, depth: number) => {
        for (const tucked of tuckedByHost.get(hostId) ?? []) {
          items.push({
            node: tucked,
            depth: clampDepth(depth),
            isContextInput: false,
            isTucked: true,
            hostNodeId: hostId,
            status: canvasNodeStatus(tucked, runningNodes),
            label: canvasNodeLabel(tucked),
          });
        }
      };

      const visit = (node: CanvasNode, depth: number) => {
        if (emitted.has(node.id)) return;
        emitted.add(node.id);
        items.push({
          node,
          depth: clampDepth(depth),
          isContextInput: false,
          isTucked: false,
          status: canvasNodeStatus(node, runningNodes),
          label: canvasNodeLabel(node),
        });
        emitTucked(node.id, depth + 1);

        const outEdges = outgoing.get(node.id) ?? [];
        const spawnTargets = new Map<CanvasNodeId, CanvasNode>();
        const contextTargets = new Map<CanvasNodeId, CanvasNode>();
        for (const edge of outEdges) {
          const target = visibleById.get(edge.targetNodeId);
          if (!target || emitted.has(target.id)) continue;
          if (edge.edgeKind === "spawn") spawnTargets.set(target.id, target);
          else contextTargets.set(target.id, target);
        }

        const spawns = [...spawnTargets.values()].sort(compareSpatialOrder);
        const primaryResponses = spawns.filter((child) => child.kind === "response");
        const artifacts = spawns.filter((child) => child.kind !== "response");

        for (const artifact of artifacts) {
          visit(artifact, depth + 1);
        }
        for (const response of primaryResponses) {
          visit(response, primaryResponses.length > 1 ? depth + 1 : depth);
        }

        const followUps = [...contextTargets.values()].sort(compareSpatialOrder);
        const branchDepth = followUps.length > 1 ? depth + 1 : depth;
        for (const next of followUps) {
          visit(next, branchDepth);
        }
      };

      // Surface direct upstream context inputs feeding into the anchor prompt (e.g. reference images/notes).
      const anchorInputs = new Map<CanvasNodeId, CanvasNode>();
      for (const edge of incoming.get(anchor.id) ?? []) {
        if (edge.edgeKind !== "context") continue;
        const source = visibleById.get(edge.sourceNodeId);
        if (!source || source.id === anchor.id) continue;
        anchorInputs.set(source.id, source);
      }
      for (const inputNode of [...anchorInputs.values()].sort(compareSpatialOrder)) {
        emitted.add(inputNode.id);
        items.push({
          node: inputNode,
          depth: 0,
          isContextInput: true,
          isTucked: false,
          status: canvasNodeStatus(inputNode, runningNodes),
          label: canvasNodeLabel(inputNode),
        });
        emitTucked(inputNode.id, 1);
      }

      visit(anchor, 0);

      // Include any remaining nodes in the component (e.g. secondary inputs wired to downstream prompts).
      const remaining = component.filter((node) => !emitted.has(node.id)).sort(compareSpatialOrder);
      for (const node of remaining) {
        visit(node, 1);
      }

      const firstTucked = tuckedByHost.get(anchor.id)?.[0];
      const tuckedLabel =
        anchor.kind !== "prompt" && firstTucked ? canvasNodeLabel(firstTucked) : "";

      return {
        id: anchor.id,
        anchorNodeId: anchor.id,
        title: canvasNodeLabel(anchor) || tuckedLabel,
        status,
        nodeIds: component.map((node) => node.id),
        cardCount: component.length,
        runningCount,
        items,
      };
    });

  looseCards.sort((a, b) => compareAnchorOrder(b, a));

  return { threads, looseCards, threadIdByNodeId };
}
