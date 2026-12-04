import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { messages } from '@/locales/fa-IR';

export function ProfilePhotoCamera({
  disabled,
  onPhoto,
}: {
  disabled: boolean;
  onPhoto: (file: File) => void;
}) {
  const [supported, setSupported] = useState(false);
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const generation = useRef(0);

  function releaseCamera() {
    generation.current++;
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
  }

  function closeCamera() {
    releaseCamera();
    setOpen(false);
    setReady(false);
  }

  useEffect(() => {
    setSupported(typeof navigator.mediaDevices?.getUserMedia === 'function');
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') closeCamera();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', closeCamera);
    return () => {
      releaseCamera();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', closeCamera);
    };
  }, []);

  useEffect(() => {
    if (disabled) closeCamera();
  }, [disabled]);

  async function startCamera() {
    if (open || disabled) return;
    setFailed(false);
    setOpen(true);
    const requested = ++generation.current;
    try {
      const device = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      if (generation.current !== requested || !video.current) {
        device.getTracks().forEach((track) => track.stop());
        return;
      }
      stream.current = device;
      video.current.srcObject = device;
      await video.current.play();
    } catch {
      if (generation.current !== requested) return;
      closeCamera();
      setFailed(true);
      button.current?.focus();
    }
  }

  function capture() {
    const preview = video.current;
    if (!preview?.videoWidth || !preview.videoHeight) return;
    const requested = generation.current;
    const frame = document.createElement('canvas');
    const scale = Math.min(1, 1600 / Math.max(preview.videoWidth, preview.videoHeight));
    frame.width = Math.round(preview.videoWidth * scale);
    frame.height = Math.round(preview.videoHeight * scale);
    const context = frame.getContext('2d');
    if (!context) {
      closeCamera();
      setFailed(true);
      return;
    }
    context.drawImage(preview, 0, 0, frame.width, frame.height);
    frame.toBlob(
      (blob) => {
        if (generation.current !== requested) return;
        closeCamera();
        button.current?.focus();
        if (blob) onPhoto(new File([blob], 'camera.jpg', { type: blob.type }));
        else setFailed(true);
      },
      'image/jpeg',
      0.9,
    );
  }

  if (!supported) return null;
  return (
    <div className="flex flex-col gap-3">
      <Button
        ref={button}
        type="button"
        variant="outline"
        disabled={disabled}
        aria-disabled={open || disabled}
        onClick={() => void startCamera()}
      >
        {messages.profilePhotoOpenCamera}
      </Button>
      {open && (
        <>
          <video
            ref={video}
            muted
            playsInline
            aria-label={messages.profilePhotoCameraPreview}
            onLoadedData={() => setReady(true)}
            className="w-full rounded-lg bg-muted"
          />
          {!ready && <p role="status">{messages.profilePhotoOpeningCamera}</p>}
          <Button type="button" disabled={!ready} onClick={capture}>
            {messages.profilePhotoCamera}
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              closeCamera();
              button.current?.focus();
            }}
          >
            {messages.profilePhotoCloseCamera}
          </Button>
        </>
      )}
      {failed && (
        <p role="alert" className="text-destructive">
          {messages.profilePhotoCameraUnavailable}
        </p>
      )}
    </div>
  );
}
