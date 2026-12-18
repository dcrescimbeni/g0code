import type { CanvasEdge, CanvasNode, CanvasNodeId } from "@t3tools/contracts";
import {
  canvasComponents,
  hasUpstreamPrompt,
  isCanvasNodeVisible,
} from "@t3tools/shared/canvasGraph";

export type CanvasThreadStatus = "running" | "failed" | "done" | "idle";

export type CanvasAttention = "approval" | "user_input";

export type CanvasThreadItem = {
  readonly node: CanvasNode;
  readonly depth: number;
  readonly isContextInput: boolean;
  readonly isTucked: boolean;
  readonly hostNodeId?: CanvasNodeId;
  readonly status: CanvasThreadStatus;
  readonly attention?: CanvasAttention;
  readonly hasAttentionDescendant: boolean;
  readonly isUnread: boolean;
  readonly hasUnreadDescendant: boolean;
  readonly hasRunningDescendant: boolean;
  readonly label: string;
  readonly children: readonly CanvasThreadItem[];
};

export type CanvasThread = {
  readonly settledAt?: string;
  readonly id: CanvasNodeId;
  readonly anchorNodeId: CanvasNodeId;
  readonly title: string;
  readonly status: CanvasThreadStatus;
  readonly nodeIds: readonly CanvasNodeId[];
  readonly cardCount: number;
  readonly unreadCount: number;
  readonly hasUnreadFailure: boolean;
  readonly runningCount: number;
  readonly attentionCount: number;
  readonly rootItems: readonly CanvasThreadItem[];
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
    case "prompt": {
      const record = node.annotations?.[0]?.record;
      return (
        firstCleanLine(node.promptText) ||
        firstCleanLine(record?.kind === "review-comment" ? record.text : record?.comment) ||
        firstCleanLine(record?.label) ||
        firstCleanLine(node.title)
      );
    }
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

function flattenThreadItems(nodes: readonly CanvasThreadItem[]): CanvasThreadItem[] {
  const result: CanvasThreadItem[] = [];
  const walk = (list: readonly CanvasThreadItem[]) => {
    for (const item of list) {
      result.push(item);
      if (item.children.length > 0) walk(item.children);
    }
  };
  walk(nodes);
  return result;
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

function descendantActivity(children: readonly CanvasThreadItem[]) {
  return {
    hasAttentionDescendant: children.some(
      (child) => child.attention || child.hasAttentionDescendant,
    ),
    hasUnreadDescendant: children.some((child) => child.isUnread || child.hasUnreadDescendant),
    hasRunningDescendant: children.some(
      (child) => child.status === "running" || child.hasRunningDescendant,
    ),
  };
}

export function deriveCanvasThreads(
  nodes: readonly CanvasNode[],
  edges: readonly CanvasEdge[],
  runningNodes: ReadonlySet<CanvasNodeId>,
  unreadNodes: ReadonlySet<CanvasNodeId> = new Set(),
  attentionByNodeId: ReadonlyMap<CanvasNodeId, CanvasAttention> = new Map(),
) {
  const active = buildThreads(
    nodes,
    nodes.filter(isCanvasNodeVisible),
    edges,
    runningNodes,
    unreadNodes,
    attentionByNodeId,
  );
  const settled = buildThreads(
    nodes,
    nodes.filter((node) => node.settledAt && !node.tuckedIntoNodeId),
    edges,
    new Set(),
    new Set(),
    new Map(),
  );
  return {
    ...active,
    settledThreads: settled.threads.sort((a, b) =>
      compareStrings(b.settledAt ?? "", a.settledAt ?? ""),
    ),
    settledThreadIdByNodeId: settled.threadIdByNodeId,
  };
}

function buildThreads(
  nodes: readonly CanvasNode[],
  visibleNodes: readonly CanvasNode[],
  edges: readonly CanvasEdge[],
  runningNodes: ReadonlySet<CanvasNodeId>,
  unreadNodes: ReadonlySet<CanvasNodeId>,
  attentionByNodeId: ReadonlyMap<CanvasNodeId, CanvasAttention>,
) {
  const attentionFor = (id: CanvasNodeId) => {
    const attention = attentionByNodeId.get(id);
    return attention ? { attention } : {};
  };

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

  const incoming = new Map<CanvasNodeId, CanvasEdge[]>();
  const outgoing = new Map<CanvasNodeId, CanvasEdge[]>();

  for (const edge of edges) {
    if (!visibleById.has(edge.sourceNodeId) || !visibleById.has(edge.targetNodeId)) continue;

    if (edge.edgeKind === "context" || edge.edgeKind === "spawn") {
      const inList = incoming.get(edge.targetNodeId);
      if (inList) inList.push(edge);
      else incoming.set(edge.targetNodeId, [edge]);

      const outList = outgoing.get(edge.sourceNodeId);
      if (outList) outList.push(edge);
      else outgoing.set(edge.sourceNodeId, [edge]);
    }
  }

  const rawThreads: Array<{
    anchor: CanvasNode;
    component: CanvasNode[];
    allNodes: CanvasNode[];
  }> = [];
  const looseCards: CanvasNode[] = [];

  for (const component of canvasComponents(visibleById, edges)) {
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

    if (!isThread && !component[0]?.settledAt) {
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

      let settledAt = "";
      let unreadCount = 0;
      let hasUnreadFailure = false;
      let runningCount = 0;
      let attentionCount = 0;
      let hasFailed = false;
      let hasCompleted = false;
      for (const node of allNodes) {
        if (node.settledAt && node.settledAt > settledAt) settledAt = node.settledAt;
        const status = canvasNodeStatus(node, runningNodes);
        if (attentionByNodeId.has(node.id)) attentionCount++;
        if (unreadNodes.has(node.id)) {
          unreadCount++;
          if (node.runStatus === "failed") hasUnreadFailure = true;
        }
        if (status === "running") runningCount += 1;
        else if (status === "failed") hasFailed = true;
        else if (status === "done" || node.kind === "response" || node.kind === "diff") {
          hasCompleted = true;
        }
      }

      const status: CanvasThreadStatus =
        runningCount > 0 ? "running" : hasFailed ? "failed" : hasCompleted ? "done" : "idle";

      const rootItems: CanvasThreadItem[] = [];
      const emitted = new Set<CanvasNodeId>();
      const reserved = new Set<CanvasNodeId>();

      const buildTuckedChildren = (hostId: CanvasNodeId, depth: number): CanvasThreadItem[] =>
        (tuckedByHost.get(hostId) ?? []).map((tucked) => ({
          node: tucked,
          depth,
          isContextInput: false,
          isTucked: true,
          hostNodeId: hostId,
          status: canvasNodeStatus(tucked, runningNodes),
          ...attentionFor(tucked.id),
          isUnread: unreadNodes.has(tucked.id),
          hasAttentionDescendant: false,
          hasUnreadDescendant: false,
          hasRunningDescendant: false,
          label: canvasNodeLabel(tucked),
          children: [],
        }));

      const buildContextInputNode = (inputNode: CanvasNode, depth: number): CanvasThreadItem => {
        emitted.add(inputNode.id);
        const children = buildTuckedChildren(inputNode.id, depth + 1);
        return {
          node: inputNode,
          depth,
          isContextInput: true,
          isTucked: false,
          ...attentionFor(inputNode.id),
          isUnread: unreadNodes.has(inputNode.id),
          status: canvasNodeStatus(inputNode, runningNodes),
          ...descendantActivity(children),
          label: canvasNodeLabel(inputNode),
          children,
        };
      };

      const buildTurn = (
        node: CanvasNode,
        depth: number,
        allowContinuation: boolean,
      ): { readonly item: CanvasThreadItem; readonly continuation?: CanvasNode } | null => {
        if (emitted.has(node.id)) return null;
        emitted.add(node.id);
        const children: CanvasThreadItem[] = buildTuckedChildren(node.id, depth + 1);

        if (node.kind === "prompt") {
          const directInputs = new Map<CanvasNodeId, CanvasNode>();
          for (const edge of incoming.get(node.id) ?? []) {
            if (edge.edgeKind !== "context") continue;
            const source = visibleById.get(edge.sourceNodeId);
            if (!source || source.id === node.id || emitted.has(source.id)) continue;
            if (source.kind === "prompt" || hasUpstreamPrompt(source.id, visibleById, incoming)) {
              continue;
            }
            directInputs.set(source.id, source);
          }
          for (const inputNode of [...directInputs.values()].sort(compareSpatialOrder)) {
            if (!emitted.has(inputNode.id)) {
              children.push(buildContextInputNode(inputNode, depth + 1));
            }
          }
        }

        const outEdges = outgoing.get(node.id) ?? [];
        const spawnTargets = new Map<CanvasNodeId, CanvasNode>();
        const contextTargets = new Map<CanvasNodeId, CanvasNode>();
        for (const edge of outEdges) {
          const target = visibleById.get(edge.targetNodeId);
          if (!target || emitted.has(target.id) || reserved.has(target.id)) continue;
          if (edge.edgeKind === "spawn") spawnTargets.set(target.id, target);
          else contextTargets.set(target.id, target);
        }

        const spawns = [...spawnTargets.values()].sort(compareSpatialOrder);
        const primaryResponses = spawns.filter((child) => child.kind === "response");
        const artifacts = spawns.filter((child) => child.kind !== "response");
        const directFollowUps = [...contextTargets.values()].sort(compareSpatialOrder);

        // Reserve primary responses and direct follow-ups so diamond edges from artifacts cannot claim them first.
        const newlyReserved: CanvasNodeId[] = [];
        for (const candidate of [...primaryResponses, ...directFollowUps]) {
          if (!reserved.has(candidate.id)) {
            reserved.add(candidate.id);
            newlyReserved.push(candidate.id);
          }
        }

        for (const artifact of artifacts) {
          const built = buildBranch(artifact, depth + 1);
          if (built) children.push(built);
        }

        for (const id of newlyReserved) reserved.delete(id);

        let continuation: CanvasNode | undefined;
        const activeFollowUps = directFollowUps.filter((target) => !emitted.has(target.id));

        if (primaryResponses.length === 1) {
          const canLiftContinuation = allowContinuation && activeFollowUps.length === 0;
          const builtResponse = buildTurn(primaryResponses[0]!, depth + 1, canLiftContinuation);
          if (builtResponse) {
            children.push(builtResponse.item);
            continuation = builtResponse.continuation;
          }
        } else {
          for (const response of primaryResponses) {
            const builtResponse = buildBranch(response, depth + 1);
            if (builtResponse) children.push(builtResponse);
          }
        }

        const remainingFollowUps = directFollowUps.filter((target) => !emitted.has(target.id));
        if (
          remainingFollowUps.length === 1 &&
          allowContinuation &&
          continuation === undefined &&
          primaryResponses.length === 0
        ) {
          continuation = remainingFollowUps[0];
        } else {
          for (const next of remainingFollowUps) {
            const builtBranch = buildBranch(next, depth + 1);
            if (builtBranch) children.push(builtBranch);
          }
        }

        const item: CanvasThreadItem = {
          node,
          depth,
          isContextInput: false,
          isTucked: false,
          ...attentionFor(node.id),
          isUnread: unreadNodes.has(node.id),
          status: canvasNodeStatus(node, runningNodes),
          ...descendantActivity(children),
          label: canvasNodeLabel(node),
          children,
        };
        return continuation ? { item, continuation } : { item };
      };

      const buildTopChain = (startNode: CanvasNode, depth: number): CanvasThreadItem[] => {
        const turns: CanvasThreadItem[] = [];
        let cursor: CanvasNode | undefined = startNode;
        while (cursor && !emitted.has(cursor.id)) {
          const built = buildTurn(cursor, depth, true);
          if (!built) break;
          turns.push(built.item);
          cursor = built.continuation;
        }
        return turns;
      };

      const buildBranch = (startNode: CanvasNode, depth: number): CanvasThreadItem | null => {
        const first = buildTurn(startNode, depth, true);
        if (!first) return null;
        if (!first.continuation) return first.item;

        const branchTurns = buildTopChain(first.continuation, depth + 1);
        if (branchTurns.length === 0) return first.item;
        const children = [...first.item.children, ...branchTurns];
        return {
          ...first.item,
          children,
          ...descendantActivity(children),
        };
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
        if (!emitted.has(inputNode.id)) {
          rootItems.push(buildContextInputNode(inputNode, 0));
        }
      }

      rootItems.push(...buildTopChain(anchor, 0));

      // Include any remaining nodes in the component (e.g. disconnected cycles or secondary branches).
      const remaining = component.filter((node) => !emitted.has(node.id)).sort(compareSpatialOrder);
      for (const node of remaining) {
        if (!emitted.has(node.id)) {
          rootItems.push(...buildTopChain(node, 0));
        }
      }

      const items = flattenThreadItems(rootItems);

      const firstTucked = tuckedByHost.get(anchor.id)?.[0];
      const tuckedLabel =
        anchor.kind !== "prompt" && firstTucked ? canvasNodeLabel(firstTucked) : "";

      return {
        id: anchor.id,
        ...(settledAt && { settledAt }),
        anchorNodeId: anchor.id,
        title: firstCleanLine(anchor.title) || canvasNodeLabel(anchor) || tuckedLabel,
        status,
        nodeIds: component.map((node) => node.id),
        cardCount: component.length,
        runningCount,
        attentionCount,
        unreadCount,
        hasUnreadFailure,
        rootItems,
        items,
      };
    });

  looseCards.sort((a, b) => compareAnchorOrder(b, a));

  return { threads, looseCards, threadIdByNodeId };
}
