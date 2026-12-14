import { T, useGT } from "gt-react";
import { CameraIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogAction,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";

function hasFrame(video: HTMLVideoElement) {
  return (
    video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
    video.videoWidth > 0 &&
    video.videoHeight > 0
  );
}

function stopStream(stream: MediaStream) {
  for (const track of stream.getTracks()) track.stop();
}

async function requestCamera(devices: MediaDevices, deviceId: string) {
  const camera = deviceId ? { deviceId: { exact: deviceId } } : undefined;
  try {
    return await devices.getUserMedia({
      video: { ...camera, width: { ideal: 1920 }, height: { ideal: 1080 } },
      audio: false,
    });
  } catch (error) {
    if (!(error instanceof Error) || error.name !== "OverconstrainedError") throw error;
    if (!camera) return devices.getUserMedia({ video: true, audio: false });
    try {
      return await devices.getUserMedia({ video: camera, audio: false });
    } catch (fallbackError) {
      if (fallbackError instanceof Error && fallbackError.name === "OverconstrainedError") {
        return devices.getUserMedia({ video: true, audio: false });
      }
      throw fallbackError;
    }
  }
}

function CameraError({ name }: { name: string }) {
  switch (name) {
    case "unavailable":
      return <T>Camera access requires HTTPS or localhost and a supported browser.</T>;
    case "NotAllowedError":
    case "PermissionDeniedError":
      return (
        <T>
          Allow camera access in your browser’s site settings or in System Settings → Privacy &amp;
          Security → Camera.
        </T>
      );
    case "NotFoundError":
      return <T>No camera found. Connect a camera and try again.</T>;
    case "NotReadableError":
      return <T>The camera may be in use. Close other apps using it and try again.</T>;
    default:
      return <T>Could not capture a photo. Try again.</T>;
  }
}

export function CameraCaptureDialog({
  open,
  onClose,
  onCapture,
}: {
  open: boolean;
  onClose: () => void;
  onCapture: (file: File) => void;
}) {
  const gt = useGT();
  const popup = useRef<HTMLDivElement>(null);
  const generation = useRef(0);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [request, setRequest] = useState({ deviceId: "" });
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [preview, setPreview] = useState<MediaStream | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [capturing, setCapturing] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Stop the camera on close even while the popup retains its video.
  useEffect(() => {
    if (!open) return;
    const devices = navigator.mediaDevices;
    const session = ++generation.current;
    let stream: MediaStream | undefined;

    function refreshDevices() {
      void devices
        .enumerateDevices()
        .then((list) => {
          if (session === generation.current) {
            setCameras(list.filter((device) => device.kind === "videoinput"));
          }
        })
        .catch(() => {});
    }

    async function start() {
      if (!devices?.getUserMedia) {
        setError("unavailable");
        return;
      }
      const media = await requestCamera(devices, request.deviceId);
      if (session !== generation.current) {
        stopStream(media);
        return;
      }
      stream = media;
      setPreview(media);
      refreshDevices();
      devices.addEventListener("devicechange", refreshDevices);
    }

    void start().catch((reason: unknown) => {
      if (session === generation.current)
        setError(reason instanceof Error ? reason.name : "unknown");
    });
    return () => {
      generation.current++;
      devices?.removeEventListener("devicechange", refreshDevices);
      if (stream) stopStream(stream);
      if (videoRef.current) videoRef.current.srcObject = null;
      setPreview(null);
      setReady(false);
      setCapturing(false);
      setError(null);
      setCameras([]);
    };
  }, [open, request]);

  function capture() {
    const video = videoRef.current;
    if (!open || !ready || capturing || error || !video || !hasFrame(video)) return;
    const session = generation.current;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext("2d");
    if (!context) {
      setError("capture");
      return;
    }
    context.drawImage(video, 0, 0);
    setCapturing(true);
    canvas.toBlob((blob) => {
      if (session !== generation.current) return;
      if (!blob) {
        setCapturing(false);
        setError("capture");
        return;
      }
      const stamp = new Date().toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-");
      onCapture(new File([blob], `camera-${stamp}.png`, { type: "image/png" }));
      onClose();
    }, "image/png");
  }

  function checkFrame() {
    const video = videoRef.current;
    if (video) setReady(hasFrame(video));
  }

  const items = cameras.map(({ deviceId, label }, index) => ({
    value: deviceId,
    label: label || gt`Camera ${{ number: index + 1 }}`,
  }));

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogPopup
        ref={popup}
        initialFocus={popup}
        className="max-w-3xl"
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.defaultPrevented) return;
          if (
            event.target instanceof Element &&
            event.target.closest(
              'select, [role="combobox"], [role="listbox"], button:not([data-slot="dialog-action"])',
            )
          )
            return;
          event.preventDefault();
          if (!event.repeat && !event.nativeEvent.isComposing) capture();
        }}
      >
        <DialogHeader>
          <DialogTitle>
            <T>Take a photo</T>
          </DialogTitle>
          <DialogDescription>
            <T>Frame your sketch as you want it to appear on the canvas.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="relative grid aspect-video max-h-[55dvh] place-items-center overflow-hidden rounded-lg bg-black">
            <video
              ref={(element) => {
                videoRef.current = element;
                if (element && element.srcObject !== preview) element.srcObject = preview;
              }}
              playsInline
              muted
              autoPlay
              className="absolute inset-0 size-full object-contain"
              onLoadedMetadata={checkFrame}
              onLoadedData={checkFrame}
              onPlaying={checkFrame}
            />
            {error ? (
              <div
                role="alert"
                className="relative flex size-full flex-col items-center justify-center gap-3 bg-black p-4 text-center text-sm text-white"
              >
                <CameraError name={error} />
                <Button variant="secondary" onClick={() => setRequest({ deviceId: "" })}>
                  <T>Retry</T>
                </Button>
              </div>
            ) : (
              !ready && (
                <span className="relative text-sm text-white">
                  <T>Starting camera…</T>
                </span>
              )
            )}
          </div>
          {items.length > 1 && (
            <Select
              items={items}
              value={preview?.getVideoTracks()[0]?.getSettings().deviceId ?? request.deviceId}
              disabled={capturing}
              onValueChange={(deviceId) => {
                if (deviceId) setRequest({ deviceId });
              }}
            >
              <SelectTrigger aria-label={gt`Camera`}>
                <SelectValue />
              </SelectTrigger>
              <SelectPopup>
                {items.map(({ value, label }) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          )}
        </DialogPanel>
        <DialogFooter>
          <span className="me-auto self-center text-xs text-muted-foreground">
            <T>Enter to attach · Esc to close</T>
          </span>
          <DialogAction disabled={!ready || capturing || !!error} onClick={capture}>
            <CameraIcon />
            <T>Attach photo</T>
          </DialogAction>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
