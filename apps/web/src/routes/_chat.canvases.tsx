import { createFileRoute } from "@tanstack/react-router";

import { CanvasesHubPage } from "~/components/canvas/CanvasesHubPage";

export const Route = createFileRoute("/_chat/canvases")({
  validateSearch: (search): { project?: string } =>
    typeof search.project === "string" ? { project: search.project } : {},
  component: CanvasesHubPage,
});
