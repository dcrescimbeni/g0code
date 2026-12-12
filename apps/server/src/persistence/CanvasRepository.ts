import {
  CanvasBrief,
  CanvasBoard,
  CanvasEdge,
  CanvasNode,
  CanvasViewport,
  ModelSelection,
  type CanvasId,
  type CanvasNodeId,
  type CanvasEdgeId,
  type CanvasSaveGraphInput,
  type CanvasSnapshot,
  type ProjectId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import {
  PersistenceSqlError,
  toPersistenceDecodeError,
  toPersistenceSqlError,
  type PersistenceDecodeError,
} from "./Errors.ts";

export type CanvasSelection = { nodeIds: readonly CanvasNodeId[]; edgeId?: CanvasEdgeId };

export type CanvasGraphChanges = Omit<
  CanvasSaveGraphInput,
  "createNodes" | "layout" | "edit" | "briefEdit"
> & {
  readonly brief?: CanvasBrief;
  readonly upsertNodes?: readonly CanvasNode[];
};

type RepositoryError = PersistenceSqlError | PersistenceDecodeError;

const viewportJson = Schema.fromJsonString(CanvasViewport);
const defaultModelSelectionJson = Schema.fromJsonString(ModelSelection);
const briefJson = Schema.fromJsonString(CanvasBrief);
const decodeBrief = Schema.decodeUnknownEffect(briefJson);
const encodeBrief = Schema.encodeEffect(briefJson);
const nodeJson = Schema.fromJsonString(CanvasNode);
const edgeJson = Schema.fromJsonString(CanvasEdge);
const BoardRow = Schema.Struct({
  ...CanvasBoard.fields,
  viewport: Schema.NullOr(viewportJson),
  defaultModelSelection: Schema.NullOr(defaultModelSelectionJson),
  revision: Schema.Int,
});
const decodeBoards = Schema.decodeUnknownEffect(Schema.Array(BoardRow));
const decodeNodes = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ payload: nodeJson })));
const decodeEdges = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ payload: edgeJson })));
const encodeViewport = Schema.encodeEffect(viewportJson);
const encodeDefaultModelSelection = Schema.encodeEffect(defaultModelSelectionJson);
const encodeNode = Schema.encodeEffect(nodeJson);
const encodeEdge = Schema.encodeEffect(edgeJson);

export class CanvasRepository extends Context.Service<
  CanvasRepository,
  {
    readonly list: (
      projectId?: ProjectId,
    ) => Effect.Effect<ReadonlyArray<CanvasBoard>, RepositoryError>;
    readonly get: (
      id: CanvasId,
      only?: CanvasSelection,
    ) => Effect.Effect<CanvasSnapshot | undefined, RepositoryError>;
    readonly create: (board: CanvasBoard) => Effect.Effect<void, RepositoryError>;
    readonly rename: (
      id: CanvasId,
      title: string,
      updatedAt: string,
    ) => Effect.Effect<void, RepositoryError>;
    readonly remove: (id: CanvasId) => Effect.Effect<boolean, RepositoryError>;
    readonly saveGraph: (
      input: CanvasGraphChanges,
      updatedAt: string,
    ) => Effect.Effect<Pick<CanvasSnapshot, "board" | "revision"> | undefined, RepositoryError>;
  }
>()("t3/persistence/CanvasRepository") {}

function boardFromRow({
  viewport,
  defaultModelSelection,
  revision: _revision,
  ...board
}: typeof BoardRow.Type): CanvasBoard {
  return {
    ...board,
    ...(viewport === null ? {} : { viewport }),
    ...(defaultModelSelection === null ? {} : { defaultModelSelection }),
  };
}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const boardRows = sql`
    SELECT b.id, b.project_id AS "projectId", b.title, b.viewport_json AS "viewport",
      b.default_model_selection_json AS "defaultModelSelection",
      b.revision, b.created_at AS "createdAt", b.updated_at AS "updatedAt",
      (SELECT COUNT(*) FROM canvas_nodes WHERE canvas_id = b.id) AS "nodeCount"
    FROM canvas_boards b
  `;

  const getBoard = Effect.fn("CanvasRepository.getBoard")(function* (id: CanvasId) {
    const rows = yield* sql`${boardRows} WHERE b.id = ${id}`;
    const [row] = yield* decodeBoards(rows).pipe(
      Effect.mapError(toPersistenceDecodeError("canvas board")),
    );
    return row ? { board: boardFromRow(row), revision: row.revision } : undefined;
  });

  return CanvasRepository.of({
    list: Effect.fn("CanvasRepository.list")(function* (projectId) {
      const filter = projectId === undefined ? sql`` : sql`WHERE b.project_id = ${projectId}`;
      const rows = yield* sql`${boardRows} ${filter} ORDER BY b.updated_at DESC, b.id`.pipe(
        Effect.mapError(toPersistenceSqlError("CanvasRepository.list")),
      );
      const decoded = yield* decodeBoards(rows).pipe(
        Effect.mapError(toPersistenceDecodeError("canvas boards")),
      );
      return decoded.map(boardFromRow);
    }),
    get: Effect.fn("CanvasRepository.get")(function* (id, only) {
      return yield* sql
        .withTransaction(
          Effect.gen(function* () {
            const head = yield* getBoard(id);
            if (!head) return undefined;
            const [row] = only
              ? []
              : yield* sql<{
                  brief: string | null;
                }>`SELECT brief_json AS brief FROM canvas_boards WHERE id = ${id}`;
            const nodes =
              yield* sql`SELECT payload_json AS payload FROM canvas_nodes WHERE canvas_id = ${id} ${only ? sql`AND id IN ${sql.in(only.nodeIds)}` : sql``} ORDER BY created_at, id`;
            const edges =
              yield* sql`SELECT payload_json AS payload FROM canvas_edges WHERE canvas_id = ${id} ${only ? (only.edgeId ? sql`AND id=${only.edgeId}` : sql`AND 0`) : sql``} ORDER BY id`;
            return {
              ...(row?.brief && {
                brief: yield* decodeBrief(row.brief).pipe(
                  Effect.mapError(toPersistenceDecodeError("canvas brief")),
                ),
              }),
              ...head,
              nodes: (yield* decodeNodes(nodes).pipe(
                Effect.mapError(toPersistenceDecodeError("canvas nodes")),
              )).map(({ payload }) => payload),
              edges: (yield* decodeEdges(edges).pipe(
                Effect.mapError(toPersistenceDecodeError("canvas edges")),
              )).map(({ payload }) => payload),
            };
          }),
        )
        .pipe(
          Effect.catchTags({
            SqlError: (cause) => Effect.fail(toPersistenceSqlError("CanvasRepository.get")(cause)),
          }),
        );
    }),
    create: Effect.fn("CanvasRepository.create")(function* (board) {
      yield* sql`
        INSERT INTO canvas_boards (id, project_id, title, created_at, updated_at)
        VALUES (${board.id}, ${board.projectId}, ${board.title}, ${board.createdAt}, ${board.updatedAt})
      `.pipe(Effect.mapError(toPersistenceSqlError("CanvasRepository.create")));
    }),
    rename: Effect.fn("CanvasRepository.rename")(function* (id, title, updatedAt) {
      yield* sql`
        UPDATE canvas_boards SET title = ${title}, revision = revision + 1, updated_at = ${updatedAt}
        WHERE id = ${id}
      `.pipe(Effect.mapError(toPersistenceSqlError("CanvasRepository.rename")));
    }),
    remove: Effect.fn("CanvasRepository.remove")(function* (id) {
      const rows = yield* sql`DELETE FROM canvas_boards WHERE id = ${id} RETURNING id`.pipe(
        Effect.mapError(toPersistenceSqlError("CanvasRepository.remove")),
      );
      return rows.length > 0;
    }),
    saveGraph: Effect.fn("CanvasRepository.saveGraph")(function* (input, updatedAt) {
      const { canvasId } = input;
      return yield* sql
        .withTransaction(
          Effect.gen(function* () {
            for (const edgeId of input.deleteEdgeIds ?? []) {
              yield* sql`DELETE FROM canvas_edges WHERE canvas_id = ${canvasId} AND id = ${edgeId}`;
            }
            for (const nodeId of input.deleteNodeIds ?? []) {
              yield* sql`
            DELETE FROM canvas_edges WHERE canvas_id = ${canvasId}
              AND (source_node_id = ${nodeId} OR target_node_id = ${nodeId})
          `;
              yield* sql`DELETE FROM canvas_nodes WHERE canvas_id = ${canvasId} AND id = ${nodeId}`;
            }
            for (const node of input.upsertNodes ?? []) {
              const payload = yield* encodeNode(node).pipe(
                Effect.mapError(toPersistenceDecodeError("canvas node")),
              );
              const rows = yield* sql`
            INSERT INTO canvas_nodes (id, canvas_id, kind, payload_json, created_at, updated_at)
            VALUES (${node.id}, ${canvasId}, ${node.kind}, ${payload}, ${node.createdAt}, ${node.updatedAt})
            ON CONFLICT(id) DO UPDATE SET kind = excluded.kind, payload_json = excluded.payload_json,
              created_at = excluded.created_at, updated_at = excluded.updated_at
            WHERE canvas_nodes.canvas_id = excluded.canvas_id
            RETURNING id
          `;
              if (rows.length === 0) {
                return yield* new PersistenceSqlError({
                  operation: "CanvasRepository.saveGraph.nodeIdConflict",
                });
              }
            }
            for (const edge of input.upsertEdges ?? []) {
              const payload = yield* encodeEdge(edge).pipe(
                Effect.mapError(toPersistenceDecodeError("canvas edge")),
              );
              const rows = yield* sql`
            INSERT INTO canvas_edges (id, canvas_id, source_node_id, target_node_id, edge_kind, payload_json)
            VALUES (${edge.id}, ${canvasId}, ${edge.sourceNodeId}, ${edge.targetNodeId}, ${edge.edgeKind}, ${payload})
            ON CONFLICT(id) DO UPDATE SET source_node_id = excluded.source_node_id,
              target_node_id = excluded.target_node_id, edge_kind = excluded.edge_kind, payload_json = excluded.payload_json
            WHERE canvas_edges.canvas_id = excluded.canvas_id
            RETURNING id
          `;
              if (rows.length === 0) {
                return yield* new PersistenceSqlError({
                  operation: "CanvasRepository.saveGraph.edgeIdConflict",
                });
              }
            }
            const viewport =
              input.viewport === undefined
                ? null
                : yield* encodeViewport(input.viewport).pipe(
                    Effect.mapError(toPersistenceDecodeError("canvas viewport")),
                  );
            const brief = input.brief
              ? yield* encodeBrief(input.brief).pipe(
                  Effect.mapError(toPersistenceDecodeError("canvas brief")),
                )
              : null;
            const defaultModelSelection =
              input.defaultModelSelection === undefined
                ? null
                : yield* encodeDefaultModelSelection(input.defaultModelSelection).pipe(
                    Effect.mapError(toPersistenceDecodeError("canvas default model selection")),
                  );
            yield* sql`
          UPDATE canvas_boards SET viewport_json = COALESCE(${viewport}, viewport_json),
            brief_json = COALESCE(${brief}, brief_json),
            default_model_selection_json = COALESCE(${defaultModelSelection}, default_model_selection_json),
            revision = revision + 1, updated_at = ${updatedAt}
          WHERE id = ${canvasId}
        `;
            return yield* getBoard(canvasId);
          }),
        )
        .pipe(
          Effect.catchTags({
            SqlError: (cause) =>
              Effect.fail(toPersistenceSqlError("CanvasRepository.saveGraph")(cause)),
          }),
        );
    }),
  });
});

export const layer = Layer.effect(CanvasRepository, make);
