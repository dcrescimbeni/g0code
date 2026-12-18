import {
  type CanvasEdge,
  type CanvasNode,
  type CanvasNodeId,
  type CanvasNodeEdit,
  type CanvasSaveGraphInput,
  type CanvasSnapshot,
} from "@t3tools/contracts";
import { canvasComponents, isCanvasHandleSide } from "@t3tools/shared/canvasGraph";
import { parsePerforatedMarkdown } from "@t3tools/shared/canvasMarkdown";

export function diffSelectionEdges(snapshot: CanvasSnapshot, id: CanvasNodeId) {
  return snapshot.edges
    .filter(
      (edge) =>
        edge.sourceNodeId === id &&
        edge.edgeKind === "context" &&
        (edge.selector?.kind === "diff_files" || edge.selector?.kind === "diff_lines"),
    )
    .map((edge) => edge.id);
}

export function isGroupWire(edge: CanvasEdge) {
  return edge.edgeKind === "context" && edge.id.startsWith(edge.sourceNodeId + ":context:");
}

function editNode(
  node: CanvasNode,
  edit: CanvasNodeEdit,
  updatedAt: string,
  nodes: ReadonlyMap<CanvasNodeId, CanvasNode>,
): CanvasNode | undefined {
  switch (edit.type) {
    case "note":
      if (node.kind !== "note") return;
      return {
        ...node,
        ...(edit.title !== undefined && { title: edit.title }),
        ...(edit.markdown !== undefined &&
          node.markdown !== edit.markdown && {
            markdown: edit.markdown,
            parsedBlocks: parsePerforatedMarkdown(edit.markdown),
          }),
      };
    case "prompt": {
      if (node.kind !== "prompt") return;
      const { type: _, ...fields } = edit;
      return { ...node, ...fields };
    }
    case "setPinned": {
      if (edit.pinned) return { ...node, pinnedAt: node.pinnedAt ?? updatedAt };
      const { pinnedAt: _, ...unpinned } = node;
      return unpinned;
    }
    case "renameThread":
      return { ...node, title: edit.title };
    case "renameZettel":
      return node.kind === "zettel" ? { ...node, title: edit.title } : undefined;
    case "tuckPrompt": {
      if (node.kind !== "prompt" || node.collapsed) return;
      const { tuckedIntoNodeId: _, ...prompt } = node;
      if (edit.target === null) return prompt;
      const target = nodes.get(edit.target);
      if (target?.settledAt || (target?.kind !== "diff" && target?.kind !== "response")) return;
      return { ...node, tuckedIntoNodeId: edit.target };
    }
    case "generateImage":
      return node.kind === "image" && !node.imageAttachmentId
        ? { ...node, kind: "prompt", imageAspectRatio: "auto" }
        : undefined;
    case "saveSketch":
    case "restoreImage": {
      if (node.kind !== "image") return;
      if (
        edit.type === "restoreImage" ||
        (!edit.imageSketch.blankCanvas &&
          !edit.imageSketch.elements.length &&
          !edit.imageSketch.comments.length)
      ) {
        const { sourceImageAttachmentId, imageSketch: _, ...photo } = node;
        return sourceImageAttachmentId
          ? { ...photo, imageAttachmentId: sourceImageAttachmentId }
          : node;
      }
      const { type: _, ...fields } = edit;
      if (fields.imageSketch.blankCanvas) {
        if (node.imageAttachmentId && !node.imageSketch?.blankCanvas) return;
        return { ...node, ...fields };
      }
      const sourceImageAttachmentId = node.sourceImageAttachmentId ?? node.imageAttachmentId;
      if (!sourceImageAttachmentId || node.imageSketch?.blankCanvas) return;
      return { ...node, ...fields, sourceImageAttachmentId };
    }
    case "attachImage": {
      if (node.kind !== "image" || node.imageAttachmentId) return;
      const { type: _, ...fields } = edit;
      return { ...node, ...fields };
    }
    case "attachFile": {
      if (node.kind !== "file" || node.fileAttachmentId) return;
      const { type: _, ...fields } = edit;
      return { ...node, ...fields };
    }
  }
}

export function settlementMembers(
  snapshot: CanvasSnapshot,
  { nodeIds, settled }: NonNullable<CanvasSaveGraphInput["settle"]>,
) {
  const requested = new Set(nodeIds);
  if (!requested.size) return;
  const candidates = new Map(
    snapshot.nodes
      .filter(
        (node) => Boolean(node.settledAt) !== settled && !node.collapsed && !node.tuckedIntoNodeId,
      )
      .map((node) => [node.id, node]),
  );
  const ids = new Set<CanvasNodeId>();
  for (const component of canvasComponents(candidates, snapshot.edges)) {
    if (!component.some((node) => requested.has(node.id))) continue;
    for (const node of component) {
      ids.add(node.id);
      for (const child of node.zettelChildNodeIds ?? []) ids.add(child);
    }
  }
  for (const node of snapshot.nodes) {
    if (node.tuckedIntoNodeId && ids.has(node.tuckedIntoNodeId)) ids.add(node.id);
  }
  const members = snapshot.nodes.filter((node) => ids.has(node.id));
  for (const node of members) requested.delete(node.id);
  if (requested.size) return;
  return members;
}

export function resolveCanvasChanges(
  snapshot: CanvasSnapshot,
  input: CanvasSaveGraphInput,
  updatedAt: string,
) {
  const { createNodes, layout, edit, ...changes } = input;
  const nodes = new Map(snapshot.nodes.map((node) => [node.id, node]));
  const modified = new Map<CanvasNodeId, CanvasNode>();
  const removed = new Set(input.deleteNodeIds);
  for (const node of createNodes ?? []) {
    if (
      node.canvasId !== input.canvasId ||
      nodes.has(node.id) ||
      removed.has(node.id) ||
      (node.imageSketch &&
        (node.kind !== "image" || !node.imageAttachmentId || !node.imageSketch.blankCanvas)) ||
      node.kind === "diff" ||
      node.kind === "zettel"
    )
      return;
    nodes.set(node.id, node);
    modified.set(
      node.id,
      node.kind === "note" || node.kind === "response"
        ? { ...node, parsedBlocks: parsePerforatedMarkdown(node.markdown ?? "") }
        : node,
    );
  }
  if (
    removed.size &&
    snapshot.nodes.some(
      (node) =>
        (node.tuckedIntoNodeId && removed.has(node.tuckedIntoNodeId) && !removed.has(node.id)) ||
        (removed.has(node.id) && (node.collapsed || node.settledAt)),
    )
  )
    return;
  for (const id of removed) nodes.delete(id);
  for (const patch of layout ?? []) {
    const node = modified.get(patch.id) ?? nodes.get(patch.id);
    if (!node || node.settledAt) continue;
    const { height: previousHeight, ...rest } = node;
    const height = patch.height === null ? undefined : (patch.height ?? previousHeight);
    modified.set(node.id, {
      ...rest,
      position: patch.position ?? node.position,
      ...(patch.width !== undefined && { width: patch.width }),
      ...(height !== undefined && { height }),
      updatedAt,
    });
  }
  let changedNote: CanvasNodeId | undefined;
  if (edit) {
    const node = modified.get(edit.id) ?? nodes.get(edit.id);
    if (!node || node.settledAt) return;
    const updated = editNode(node, edit, updatedAt, nodes);
    if (!updated) return;
    if (node.kind === "note" && node.markdown !== updated.markdown) changedNote = node.id;
    modified.set(node.id, { ...updated, updatedAt });
  }
  const existingEdges = new Map(snapshot.edges.map((edge) => [edge.id, edge]));
  const upsertEdges: CanvasEdge[] = [];
  for (const edge of input.upsertEdges ?? []) {
    if (
      edge.canvasId !== input.canvasId ||
      nodes.get(edge.sourceNodeId)?.settledAt ||
      nodes.get(edge.targetNodeId)?.settledAt ||
      !nodes.has(edge.sourceNodeId) ||
      !nodes.has(edge.targetNodeId) ||
      (edge.sourceHandle !== undefined && !isCanvasHandleSide(edge.sourceHandle)) ||
      (edge.targetHandle !== undefined && !isCanvasHandleSide(edge.targetHandle))
    )
      return;
    const existing = existingEdges.get(edge.id);
    if (edge.edgeKind === "context") {
      if (existing && existing.edgeKind !== "context") return;
      if (
        existing &&
        isGroupWire(existing) &&
        (existing.sourceNodeId !== edge.sourceNodeId || existing.targetNodeId !== edge.targetNodeId)
      )
        return;
      upsertEdges.push(edge);
      continue;
    }
    if (
      edge.edgeKind === "spawn" &&
      existing?.edgeKind === "spawn" &&
      existing.sourceNodeId === edge.sourceNodeId &&
      existing.targetNodeId === edge.targetNodeId
    ) {
      upsertEdges.push({
        ...existing,
        ...(edge.sourceHandle !== undefined && { sourceHandle: edge.sourceHandle }),
        ...(edge.targetHandle !== undefined && { targetHandle: edge.targetHandle }),
      });
      continue;
    }
    return;
  }

  // Editing a note invalidates positional block IDs, including slices in this same save.
  const obsolete = ({ sourceNodeId, selector }: CanvasEdge) =>
    sourceNodeId === changedNote && selector?.kind === "markdown_blocks";
  const deleteEdgeIds = new Set(input.deleteEdgeIds);
  if (deleteEdgeIds.size || changedNote) {
    // One visible group wire represents all member inputs to that prompt.
    const disconnected = snapshot.edges.filter(
      (edge) => deleteEdgeIds.has(edge.id) && isGroupWire(edge),
    );
    for (const edge of snapshot.edges) {
      const group = isGroupWire(edge)
        ? edge.sourceNodeId
        : nodes.get(edge.sourceNodeId)?.tuckedIntoNodeId;
      if (
        obsolete(edge) ||
        (group &&
          edge.edgeKind === "context" &&
          disconnected.some(
            (wire) => wire.sourceNodeId === group && wire.targetNodeId === edge.targetNodeId,
          ))
      ) {
        deleteEdgeIds.add(edge.id);
      }
    }
  }
  return {
    ...changes,
    upsertNodes: [...modified.values()],
    upsertEdges: upsertEdges.filter((edge) => !obsolete(edge)),
    deleteEdgeIds: [...deleteEdgeIds],
  };
}
