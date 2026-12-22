import type {
  CanvasNode,
  CanvasNodeId,
  CanvasSnapshot,
  DiscoveredLocalServer,
  ThreadId,
} from "@t3tools/contracts";
import {
  CARD_WIDTH,
  isCanvasNodeVisible,
  placeCanvasArtifact,
  type CanvasCardBox,
} from "@t3tools/shared/canvasGraph";

export const SERVER_CARD_WIDTH = 300;
export const SERVER_CARD_HEIGHT = 128;

export interface CanvasRunningServer {
  readonly id: string;
  readonly server: DiscoveredLocalServer;
  readonly sourceNodeId?: CanvasNodeId;
}

function canvasServerNodeId(server: Pick<DiscoveredLocalServer, "host" | "port">): string {
  return `server:${server.host.toLowerCase()}:${server.port}`;
}

function serverThreadId(server: DiscoveredLocalServer): ThreadId | undefined {
  return server.agent?.threadId ?? server.terminal?.threadId;
}

function isPreferredOwner(candidate: CanvasNode, current: CanvasNode): boolean {
  const candidateIsResponse = candidate.kind === "response";
  const currentIsResponse = current.kind === "response";
  if (candidateIsResponse !== currentIsResponse) return candidateIsResponse;
  return candidate.updatedAt > current.updatedAt;
}

export function deriveCanvasRunningServers(
  snapshot: Pick<CanvasSnapshot, "board" | "nodes" | "edges">,
  servers: ReadonlyArray<DiscoveredLocalServer>,
): ReadonlyArray<CanvasRunningServer> {
  if (servers.length === 0) return [];

  const canvasThreadIds = new Set<string>([snapshot.board.id]);
  const visibleNodesById = new Map<CanvasNodeId, CanvasNode>();
  const ownerByThreadId = new Map<string, CanvasNode>();

  for (const node of snapshot.nodes) {
    if (node.backingThreadId) canvasThreadIds.add(node.backingThreadId);
    if (!isCanvasNodeVisible(node)) continue;
    visibleNodesById.set(node.id, node);
    if (!node.backingThreadId) continue;
    const existing = ownerByThreadId.get(node.backingThreadId);
    if (!existing || isPreferredOwner(node, existing)) {
      ownerByThreadId.set(node.backingThreadId, node);
    }
  }

  for (const edge of snapshot.edges) {
    const threadId = edge.toolSummary?.threadId;
    if (!threadId) continue;
    canvasThreadIds.add(threadId);
    if (ownerByThreadId.has(threadId)) continue;
    const owner =
      visibleNodesById.get(edge.targetNodeId) ?? visibleNodesById.get(edge.sourceNodeId);
    if (owner) ownerByThreadId.set(threadId, owner);
  }

  const matched = new Map<string, CanvasRunningServer>();
  for (const server of servers) {
    const threadId = serverThreadId(server);
    if (!threadId || !canvasThreadIds.has(threadId)) continue;
    const id = canvasServerNodeId(server);
    if (matched.has(id)) continue;
    const owner = ownerByThreadId.get(threadId);
    matched.set(id, {
      id,
      server,
      ...(owner ? { sourceNodeId: owner.id } : {}),
    });
  }

  return [...matched.values()].toSorted(
    (a, b) => a.server.port - b.server.port || a.server.host.localeCompare(b.server.host),
  );
}

export function placeCanvasRunningServers(
  runningServers: ReadonlyArray<CanvasRunningServer>,
  cardBoxes: ReadonlyMap<CanvasNodeId, CanvasCardBox>,
): ReadonlyMap<string, CanvasNode["position"]> {
  const positions = new Map<string, CanvasNode["position"]>();
  if (runningServers.length === 0) return positions;

  const occupied: CanvasCardBox[] = [...cardBoxes.values()];
  const fallbackAnchor: CanvasCardBox =
    occupied.length > 0
      ? {
          x: Math.max(...occupied.map((box) => box.x + box.width)) - CARD_WIDTH,
          y: Math.min(...occupied.map((box) => box.y)),
          width: CARD_WIDTH,
          height: SERVER_CARD_HEIGHT,
        }
      : {
          x: 120 - CARD_WIDTH - 48,
          y: 120,
          width: CARD_WIDTH,
          height: SERVER_CARD_HEIGHT,
        };

  for (const entry of runningServers) {
    const parent =
      (entry.sourceNodeId ? cardBoxes.get(entry.sourceNodeId) : undefined) ?? fallbackAnchor;
    const position = placeCanvasArtifact(parent, occupied, SERVER_CARD_HEIGHT);
    positions.set(entry.id, position);
    occupied.push({
      ...position,
      width: SERVER_CARD_WIDTH,
      height: SERVER_CARD_HEIGHT,
    });
  }

  return positions;
}
