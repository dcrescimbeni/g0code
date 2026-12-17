import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import { attachmentUploadError } from "@t3tools/client-runtime/state/attachment-uploads";
import {
  deletePendingAttachmentUpload,
  fileAttachmentTooLargeMessage,
  runAttachmentUploadCycle,
} from "@t3tools/client-runtime/state/attachments";
import { ChatAttachmentId, type EnvironmentId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { type M, msg } from "gt-react";

import { composerFileAttachmentMimeType } from "~/components/chat/composerAttachmentFiles";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { attachmentEnvironment } from "~/state/attachments";
import { readPreparedConnection } from "~/state/session";

const UPLOAD_STALL_TIMEOUT_MS = 5 * 60_000;

export interface UploadedCanvasFile {
  readonly attachmentId: ChatAttachmentId;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
}

export type CanvasFileUploadResult =
  | { readonly ok: true; readonly file: UploadedCanvasFile }
  | { readonly ok: false; readonly reason: string };

function streamFileUpload(input: {
  readonly url: string;
  readonly file: File;
  readonly mimeType: string;
  readonly signal: AbortSignal;
  readonly m: M;
}): Promise<void> {
  const { m } = input;
  const xhr = new XMLHttpRequest();
  return new Promise<void>((resolve, reject) => {
    xhr.open("POST", input.url, true);
    xhr.timeout = UPLOAD_STALL_TIMEOUT_MS;
    xhr.setRequestHeader("Content-Type", input.mimeType);
    const startedAt = performance.now();
    xhr.upload.addEventListener("progress", () => {
      xhr.timeout = Math.ceil(performance.now() - startedAt) + UPLOAD_STALL_TIMEOUT_MS;
    });
    xhr.addEventListener("load", () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
      } else {
        reject(new Error(m(msg`Upload rejected (${{ status: xhr.status }})`)));
      }
    });
    xhr.addEventListener("error", () => reject(new Error(m(msg("Upload failed")))));
    xhr.addEventListener("timeout", () => reject(new Error(m(msg("Upload timed out")))));
    xhr.addEventListener("abort", () => reject(new Error(m(msg("Upload cancelled")))));
    input.signal.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(input.file);
  });
}

export function deletePendingCanvasFileUpload(
  environmentId: EnvironmentId,
  attachmentId: string,
): void {
  deletePendingAttachmentUpload({
    registry: appAtomRegistry,
    remove: attachmentEnvironment.remove,
    environmentId,
    attachmentId,
  });
}

export async function uploadCanvasFile(input: {
  readonly environmentId: EnvironmentId;
  readonly file: File;
  readonly maxBytes: number | null;
  readonly m: M;
}): Promise<CanvasFileUploadResult> {
  const { m } = input;
  if (input.maxBytes === null) {
    return {
      ok: false,
      reason: m(msg("This server does not accept file attachments right now.")),
    };
  }
  if (input.file.size === 0) {
    return {
      ok: false,
      reason: m(msg`'${{ name: input.file.name }}' is empty and cannot be uploaded.`),
    };
  }
  if (input.file.size > input.maxBytes) {
    return {
      ok: false,
      reason: fileAttachmentTooLargeMessage(input.file.name, input.maxBytes, m),
    };
  }
  const mimeType = composerFileAttachmentMimeType(input.file).toLowerCase();
  const result = await Effect.runPromise(
    runAttachmentUploadCycle({
      registry: appAtomRegistry,
      createUploadUrl: attachmentEnvironment.createUploadUrl,
      remove: attachmentEnvironment.remove,
      environmentId: input.environmentId,
      upload: {
        type: "file",
        name: input.file.name,
        mimeType,
        sizeBytes: input.file.size,
      },
      resolveUploadUrl: (relativeUrl) => {
        const connection = readPreparedConnection(input.environmentId);
        return connection ? resolveAssetUrl(connection.httpBaseUrl, relativeUrl) : null;
      },
      transport: (url) =>
        Effect.tryPromise({
          try: (signal) =>
            streamFileUpload({
              url,
              file: input.file,
              mimeType,
              signal,
              m,
            }),
          catch: attachmentUploadError,
        }),
    }),
  );
  if (result.status === "uploaded") {
    return {
      ok: true,
      file: {
        attachmentId: ChatAttachmentId.make(result.attachmentId),
        name: input.file.name,
        mimeType,
        sizeBytes: input.file.size,
      },
    };
  }
  if (result.attachmentId) {
    deletePendingCanvasFileUpload(input.environmentId, result.attachmentId);
  }
  return {
    ok: false,
    reason: result.error instanceof Error ? result.error.message : m(msg("Could not upload file")),
  };
}
