import { createFileRoute, Navigate, redirect } from "@tanstack/react-router";
import { HostedEmptyState } from "../components/HostedEmptyState";
import { useEnvironments } from "../state/environments";

function ChatIndexRouteView() {
  const { authGateState } = Route.useRouteContext();
  const { environments, isReady } = useEnvironments();

  if (authGateState.status === "hosted-static") {
    if (!isReady) return null;
    if (environments.length === 0) return <HostedEmptyState />;
  }

  return <Navigate to="/canvases" replace />;
}

export const Route = createFileRoute("/_chat/")({
  beforeLoad: ({ context }) => {
    if (context.authGateState.status !== "hosted-static") {
      throw redirect({ to: "/canvases", replace: true });
    }
  },
  component: ChatIndexRouteView,
});
