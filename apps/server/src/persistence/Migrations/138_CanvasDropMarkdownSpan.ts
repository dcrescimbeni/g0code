import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    UPDATE canvas_edges
    SET payload_json = json_set(
      payload_json,
      '$.selector',
      json_object(
        'kind',
        'markdown_blocks',
        'blockIds',
        json_array(json_extract(payload_json, '$.selector.blockId'))
      )
    )
    WHERE json_extract(payload_json, '$.selector.kind') = 'markdown_span'
      AND json_extract(payload_json, '$.selector.blockId') IS NOT NULL
  `;
  yield* sql`
    DELETE FROM canvas_edges
    WHERE json_extract(payload_json, '$.selector.kind') = 'markdown_span'
  `;
});
