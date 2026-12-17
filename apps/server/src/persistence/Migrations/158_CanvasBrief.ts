import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const cols = yield* sql<{ readonly name: string }>`PRAGMA table_info(canvas_boards)`;
  if (!cols.some((col) => col.name === "brief_json")) {
    yield* sql`ALTER TABLE canvas_boards ADD COLUMN brief_json TEXT`;
  }
});
