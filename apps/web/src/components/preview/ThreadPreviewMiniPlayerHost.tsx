import type { ScopedThreadRef } from "@t3tools/contracts";
import { lazy, Suspense } from "react";

import { preloadChunk, trackRequiredChunkLoad } from "~/lib/chunkReloadGuard";
import type {
  PreviewMiniPlayerSize,
  PreviewMiniPlayerSource,
  PreviewMiniPlayerState,
} from "~/previewMiniPlayerStore";
import type { PreviewMiniPlayerObstacles } from "./previewMiniPlayerLayout";

const loadThreadPreviewMiniPlayer = () =>
  import("./ThreadPreviewMiniPlayer").then((module) => ({
    default: module.ThreadPreviewMiniPlayer,
  }));

const LazyThreadPreviewMiniPlayer = lazy(() => trackRequiredChunkLoad(loadThreadPreviewMiniPlayer));

export function preloadThreadPreviewMiniPlayer(): void {
  preloadChunk(loadThreadPreviewMiniPlayer);
}

interface Props {
  readonly threadRef: ScopedThreadRef;
  readonly miniPlayer: PreviewMiniPlayerState;
  readonly container?: PreviewMiniPlayerSize | null | undefined;
  readonly obstacles?: PreviewMiniPlayerObstacles | undefined;
  readonly onOpenInPanel?: ((source: PreviewMiniPlayerSource) => void) | undefined;
}

export function ThreadPreviewMiniPlayerHost({
  threadRef,
  miniPlayer,
  container,
  obstacles,
  onOpenInPanel,
}: Props) {
  return (
    <Suspense fallback={null}>
      <LazyThreadPreviewMiniPlayer
        threadRef={threadRef}
        miniPlayer={miniPlayer}
        container={container}
        obstacles={obstacles}
        onOpenInPanel={onOpenInPanel}
      />
    </Suspense>
  );
}
