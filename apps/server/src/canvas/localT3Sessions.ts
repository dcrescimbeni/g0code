/* oxlint-disable effecttsgo/node-builtin-import -- node:sqlite reads the default ~/.t3/userdata database read-only. */
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import { normalizeProjectPathForComparison } from "@t3tools/shared/path";

export interface LocalT3SessionThread {
  readonly threadId: string;
  readonly title: string;
  readonly providerLabel: string;
  readonly model: string | null;
  readonly updatedAt: string;
  readonly messageCount: number;
}

export interface LocalT3NativeSession {
  readonly instanceId: string;
  readonly sessionId: string | null;
  readonly nativeId: string | null;
}

export interface LocalT3SessionMessage {
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly createdAt: string;
}

function canonicalPath(filePath: string): string {
  try {
    return NodeFS.realpathSync(filePath);
  } catch {
    return NodePath.resolve(filePath);
  }
}

function normalizedWorkspaceKey(workspacePath: string): string {
  return normalizeProjectPathForComparison(canonicalPath(workspacePath));
}

let testDbPathOverride: string | undefined;

export function setLocalT3SessionsDbPathOverride(dbPath: string | undefined) {
  testDbPathOverride = dbPath;
}

function resolveExternalDbPath(currentDbPath: string): string | undefined {
  const configured = testDbPathOverride ?? process.env.T3CODE_LOCAL_SESSIONS_DB_PATH;
  if (configured !== undefined && configured.trim() === "") return undefined;
  const candidate =
    configured?.trim() || NodePath.join(NodeOS.homedir(), ".t3", "userdata", "statev2.sqlite");
  if (!NodeFS.existsSync(candidate)) return undefined;
  if (canonicalPath(candidate) === canonicalPath(currentDbPath)) return undefined;
  return candidate;
}

function openReadOnly(dbPath: string): NodeSqlite.DatabaseSync {
  const db = new NodeSqlite.DatabaseSync(dbPath, { readOnly: true });
  db.exec("PRAGMA busy_timeout = 100");
  db.exec("PRAGMA query_only = ON");
  return db;
}

function matchingProjectIds(
  db: NodeSqlite.DatabaseSync,
  workspaceRoot: string,
): ReadonlyArray<string> {
  const targetKey = normalizedWorkspaceKey(workspaceRoot);
  const rows = db
    .prepare(
      "SELECT project_id AS projectId, workspace_root AS workspaceRoot FROM projection_projects WHERE deleted_at IS NULL",
    )
    .all() as Array<{ projectId?: unknown; workspaceRoot?: unknown }>;
  const ids: string[] = [];
  for (const row of rows) {
    if (typeof row.projectId !== "string" || typeof row.workspaceRoot !== "string") continue;
    if (
      normalizeProjectPathForComparison(row.workspaceRoot) === targetKey ||
      normalizedWorkspaceKey(row.workspaceRoot) === targetKey
    ) {
      ids.push(row.projectId);
    }
  }
  return ids;
}

function hasCanvasEdgesTable(db: NodeSqlite.DatabaseSync): boolean {
  const row = db
    .prepare(
      "SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = 'canvas_edges'",
    )
    .get() as { present?: unknown } | undefined;
  return row?.present === 1;
}

export function listLocalT3Sessions(input: {
  readonly currentDbPath: string;
  readonly workspaceRoot: string;
  readonly limit: number;
}): {
  readonly threads: ReadonlyArray<LocalT3SessionThread>;
  readonly native: ReadonlyArray<LocalT3NativeSession>;
} {
  const dbPath = resolveExternalDbPath(input.currentDbPath);
  if (!dbPath) return { threads: [], native: [] };
  let db: NodeSqlite.DatabaseSync | undefined;
  try {
    db = openReadOnly(dbPath);
    const projectIds = matchingProjectIds(db, input.workspaceRoot);
    if (projectIds.length === 0) return { threads: [], native: [] };
    const placeholders = projectIds.map(() => "?").join(", ");
    const excludeCanvasSpawns = hasCanvasEdgesTable(db)
      ? `AND t.thread_id NOT IN (
           SELECT json_extract(e.payload_json, '$.toolSummary.threadId')
           FROM canvas_edges e JOIN canvas_boards b ON b.id = e.canvas_id
           WHERE b.project_id IN (${placeholders}) AND e.edge_kind = 'spawn'
             AND json_extract(e.payload_json, '$.toolSummary.threadId') IS NOT NULL
         )`
      : "";
    const threadParams = hasCanvasEdgesTable(db)
      ? [...projectIds, ...projectIds, input.limit]
      : [...projectIds, input.limit];
    const threads = db
      .prepare(
        `SELECT t.thread_id AS threadId, t.title, t.provider_instance_id AS providerLabel,
          json_extract(t.payload_json, '$.modelSelection.model') AS model, t.updated_at AS updatedAt,
          (SELECT count(*) FROM orchestration_v2_projection_messages m
           WHERE m.thread_id = t.thread_id AND m.role IN ('user', 'assistant')
             AND length(trim(json_extract(m.payload_json, '$.text'), char(9,10,13,32))) > 0) AS messageCount
        FROM orchestration_v2_projection_threads t
        WHERE t.project_id IN (${placeholders}) AND t.deleted_at IS NULL AND messageCount > 0
          AND COALESCE(json_extract(t.payload_json, '$.lineage.relationshipToParent'), '') != 'subagent'
          ${excludeCanvasSpawns}
        ORDER BY t.updated_at DESC LIMIT ?`,
      )
      .all(...threadParams) as unknown as LocalT3SessionThread[];
    const native = db
      .prepare(
        `SELECT p.provider_instance_id AS instanceId, p.provider_session_id AS sessionId,
          json_extract(p.payload_json, '$.nativeThreadRef.nativeId') AS nativeId
        FROM orchestration_v2_projection_provider_threads p
        JOIN orchestration_v2_projection_threads t ON t.thread_id = p.thread_id
        WHERE t.project_id IN (${placeholders}) AND t.deleted_at IS NULL`,
      )
      .all(...projectIds) as unknown as LocalT3NativeSession[];
    return { threads, native };
  } catch {
    return { threads: [], native: [] };
  } finally {
    db?.close();
  }
}

export function readLocalT3Session(input: {
  readonly currentDbPath: string;
  readonly workspaceRoot: string;
  readonly threadId: string;
}): { title: string; messages: readonly LocalT3SessionMessage[] } | undefined {
  const dbPath = resolveExternalDbPath(input.currentDbPath);
  if (!dbPath) return undefined;
  let db: NodeSqlite.DatabaseSync | undefined;
  try {
    db = openReadOnly(dbPath);
    const projectIds = matchingProjectIds(db, input.workspaceRoot);
    if (projectIds.length === 0) return undefined;
    const placeholders = projectIds.map(() => "?").join(", ");
    const thread = db
      .prepare(
        `SELECT title FROM orchestration_v2_projection_threads
         WHERE thread_id = ? AND project_id IN (${placeholders}) AND deleted_at IS NULL`,
      )
      .get(input.threadId, ...projectIds) as { title?: unknown } | undefined;
    if (typeof thread?.title !== "string") return undefined;
    const rows = db
      .prepare(
        `SELECT role, json_extract(payload_json, '$.text') AS text, created_at AS createdAt
         FROM orchestration_v2_projection_messages
         WHERE thread_id = ? AND role IN ('user', 'assistant')
         ORDER BY created_at ASC, message_id ASC`,
      )
      .all(input.threadId) as Array<{ role?: unknown; text?: unknown; createdAt?: unknown }>;
    return {
      title: thread.title,
      messages: rows.flatMap<LocalT3SessionMessage>((row) =>
        (row.role === "user" || row.role === "assistant") &&
        typeof row.text === "string" &&
        typeof row.createdAt === "string"
          ? [{ role: row.role, text: row.text, createdAt: row.createdAt }]
          : [],
      ),
    };
  } catch {
    return undefined;
  } finally {
    db?.close();
  }
}
