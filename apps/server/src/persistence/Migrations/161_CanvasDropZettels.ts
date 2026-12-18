import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    UPDATE canvas_nodes AS child
    SET payload_json = json_remove(
      json_set(child.payload_json, '$.position', json(coalesce(
        (SELECT value FROM json_each(parent.payload_json, '$.zettelOriginalPositions')
         WHERE key = child.id),
        json_extract(child.payload_json, '$.position')
      ))),
      '$.tuckedIntoNodeId'
    )
    FROM canvas_nodes AS parent
    WHERE parent.kind = 'zettel'
      AND parent.id = json_extract(child.payload_json, '$.tuckedIntoNodeId')
  `;
  // Collapse kept the original edges alongside the group's proxy edges.
  yield* sql`
    DELETE FROM canvas_edges
    WHERE source_node_id IN (SELECT id FROM canvas_nodes WHERE kind = 'zettel')
       OR target_node_id IN (SELECT id FROM canvas_nodes WHERE kind = 'zettel')
  `;
  yield* sql`DELETE FROM canvas_nodes WHERE kind = 'zettel'`;
  yield* sql`
    UPDATE canvas_nodes
    SET payload_json = json_remove(
      payload_json, '$.collapsed', '$.zettelChildNodeIds', '$.zettelSummary',
      '$.zettelReferencedFiles', '$.zettelOriginalPositions'
    )
    WHERE json_type(payload_json, '$.collapsed') IS NOT NULL
       OR payload_json LIKE '%"zettel%'
  `;
});
