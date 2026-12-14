import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../test/render";
import { CameraCaptureDialog } from "./CameraCaptureDialog";

function Camera({ onCapture }: { onCapture: (file: File) => void }) {
  const [open, setOpen] = useState(true);
  return <CameraCaptureDialog open={open} onClose={() => setOpen(false)} onCapture={onCapture} />;
}

it("stops a camera granted after Escape", async () => {
  const pending = Promise.withResolvers<MediaStream>();
  using camera = vi.spyOn(navigator.mediaDevices, "getUserMedia").mockReturnValue(pending.promise);
  const capture = vi.fn();
  await using screen = await render(<Camera onCapture={capture} />);
  await vi.waitFor(() => expect(camera).toHaveBeenCalled());
  await expect.element(screen.getByRole("button", { name: "Attach photo" })).toBeDisabled();
  await userEvent.keyboard("{Escape}");
  const stream = document.createElement("canvas").captureStream();
  pending.resolve(stream);
  await vi.waitFor(() => expect(stream.getTracks()[0]?.readyState).toBe("ended"));
  expect(capture).not.toHaveBeenCalled();
});

it("attaches the native frame on Enter and releases the camera", async () => {
  const source = document.createElement("canvas");
  source.width = 160;
  source.height = 90;
  const context = source.getContext("2d")!;
  const stream = source.captureStream();
  using camera = vi
    .spyOn(navigator.mediaDevices, "getUserMedia")
    .mockRejectedValueOnce(new DOMException("size", "OverconstrainedError"))
    .mockResolvedValue(stream);
  const capture = vi.fn<(file: File) => void>();
  await using screen = await render(<Camera onCapture={capture} />);
  await vi.waitFor(() => expect(camera).toHaveBeenLastCalledWith({ video: true, audio: false }));
  context.fillStyle = "white";
  context.fillRect(0, 0, 80, 90);
  context.fillStyle = "black";
  context.fillRect(80, 0, 80, 90);
  await expect.element(screen.getByRole("button", { name: "Attach photo" })).toBeEnabled();
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(capture).toHaveBeenCalledOnce());
  const photo = capture.mock.calls[0]![0];
  expect(photo.type).toBe("image/png");
  const image = await createImageBitmap(photo);
  expect([image.width, image.height]).toEqual([160, 90]);
  context.drawImage(image, 0, 0);
  image.close();
  expect(context.getImageData(20, 20, 1, 1).data[0]).toBeGreaterThan(240);
  expect(context.getImageData(120, 20, 1, 1).data[0]).toBeLessThan(15);
  await vi.waitFor(() => expect(stream.getTracks()[0]?.readyState).toBe("ended"));
});
