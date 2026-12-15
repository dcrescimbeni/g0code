import type { PreviewAnnotationPayload } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";
import type { ComposerImageAttachment } from "~/composerDraftStore";
import { dataUrlToFile } from "~/lib/imageCompression";
import { randomUUID } from "~/lib/utils";
import { DiffCommentAnnotation } from "../diffs/DiffCommentAnnotation";

export interface PreviewFrame {
  url: string;
  dataUrl: string;
}

// Server browser clients receive a pixel stream. Mark a point on the captured frame.
export function PreviewFrameComment({
  frame,
  onAttach,
  onClose,
}: {
  frame: PreviewFrame;
  onAttach: (annotation: PreviewAnnotationPayload, image: ComposerImageAttachment) => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const [point, setPoint] = useState<{ x: number; y: number }>();
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const attach = (comment: string) => {
    if (!image) return;
    const canvas = image.ownerDocument.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext("2d");
    if (!context) return;
    context.drawImage(image, 0, 0);
    const x = (point?.x ?? 0) * canvas.width;
    const y = (point?.y ?? 0) * canvas.height;
    if (point) {
      context.strokeStyle = "#ef4444";
      context.lineWidth = 4;
      context.beginPath();
      context.arc(x, y, 18, 0, 2 * Math.PI);
      context.stroke();
    }
    const id = randomUUID();
    const previewUrl = canvas.toDataURL();
    const file = dataUrlToFile(previewUrl, `preview-${id}.png`, "image/png");
    onAttach(
      {
        id,
        pageUrl: frame.url,
        pageTitle: null,
        comment,
        elements: [],
        regions: point ? [{ id, rect: { x: x - 18, y: y - 18, width: 36, height: 36 } }] : [],
        strokes: [],
        styleChanges: [],
        screenshot: null,
        createdAt: new Date().toISOString(),
      },
      {
        type: "image",
        id,
        name: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
        file,
        previewUrl,
      },
    );
    onClose();
  };
  return (
    <div className="absolute inset-0 z-20 flex flex-col bg-background">
      <div className="min-h-0 flex-1 overflow-auto">
        <button
          type="button"
          className="relative block w-full cursor-crosshair"
          aria-label={gt`Mark a point on the screenshot`}
          onClick={(event) => {
            const bounds = event.currentTarget.getBoundingClientRect();
            setPoint({
              x: (event.clientX - bounds.left) / bounds.width,
              y: (event.clientY - bounds.top) / bounds.height,
            });
          }}
        >
          <img ref={setImage} src={frame.dataUrl} className="block w-full" alt={frame.url} />
          {point && (
            <span
              className="pointer-events-none absolute size-5 -translate-1/2 rounded-full border-2 border-destructive"
              style={{ left: point.x * 100 + "%", top: point.y * 100 + "%" }}
            />
          )}
        </button>
      </div>
      <div className="shrink-0 border-t border-border bg-background">
        <DiffCommentAnnotation
          kind="draft"
          rangeLabel={frame.url}
          text=""
          onCancel={onClose}
          onComment={attach}
        />
      </div>
    </div>
  );
}
