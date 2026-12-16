import { createFileRoute } from "@tanstack/react-router";

import { CanvasesHubPage } from "~/components/canvas/CanvasesHubPage";

export const Route = createFileRoute("/_chat/canvases")({
  component: CanvasesHubPage,
});
