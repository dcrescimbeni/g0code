import { CanvasId, EnvironmentId } from "@t3tools/contracts";
import { createFileRoute } from "@tanstack/react-router";

import { CanvasPage } from "~/components/canvas/CanvasPage";

export const Route = createFileRoute("/_chat/canvas/$environmentId/$canvasId")({
  component: CanvasRoute,
});

function CanvasRoute() {
  const { environmentId, canvasId } = Route.useParams();
  return (
    <CanvasPage
      key={JSON.stringify([environmentId, canvasId])}
      environmentId={EnvironmentId.make(environmentId)}
      canvasId={CanvasId.make(canvasId)}
    />
  );
}
