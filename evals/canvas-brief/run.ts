import { CanvasId, CanvasNodeId, ProjectId, type CanvasSnapshot } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { briefRequest, refreshBrief } from "../../apps/server/src/canvas/canvasBrief.ts";
import { runTextEval } from "../shared/textEval.ts";
import { cases } from "./cases.ts";

const canvasId = CanvasId.make("canvas");
const projectId = ProjectId.make("project");
const dates = { createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" };
await runTextEval(cases, (fixture, service, cwd, modelSelection) => {
  const snapshot: CanvasSnapshot = {
    board: { id: canvasId, projectId, title: "Editor", nodeCount: fixture.cards.length, ...dates },
    revision: 1,
    edges: [],
    nodes: fixture.cards.map(([kind, text], index) => ({
      canvasId,
      id: CanvasNodeId.make(String(index)),
      kind,
      position: { x: 0, y: index },
      ...dates,
      ...(kind === "prompt" ? { promptText: text } : { markdown: text }),
    })),
    brief: {
      entries: fixture.previous.map((text, index) => ({
        id: String(index),
        section: "ideas",
        status: "suggested",
        text,
        sources: [],
      })),
    },
  };
  const request = briefRequest(snapshot);
  return service
    .generateCanvasBrief({ cwd, projectId, modelSelection, prompt: request.prompt })
    .pipe(
      Effect.map(
        (output) =>
          refreshBrief(snapshot, request, output, dates.updatedAt)
            ?.entries.map((entry) => entry.section + " — " + entry.text)
            .join("\n") ?? "Invalid citations",
      ),
    );
});
