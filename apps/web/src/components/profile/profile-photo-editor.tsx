import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  cropProfilePhoto,
  profilePhotoLimits,
  type PhotoFocalPoint,
  type ProfilePhotoError,
  type ProfilePhotoState,
  type ProfilePhotoVariant,
} from '@tender/contracts';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import {
  PhotoRequestError,
  readPhotoAvatar,
  readPhotoOperation,
  readPhotoState,
  submitPhoto,
  type PhotoSubmission,
} from '@/lib/profile-photo-client';
import { ProfilePhotoCamera } from './profile-photo-camera';
import { messages } from '@/locales/fa-IR';

type Draft = { file: File; url: string; width: number; height: number; version: number };
type Notice = 'saved' | 'removed' | 'superseded' | 'conflict' | 'unconfirmed';
type Props = {
  sessionId: string;
  visible: boolean;
  nameVersion: number | null;
  onAvatar: (sessionId: string, url: string | null) => void;
  onSessionChanged: () => void;
  onSavedVersion: (from: number, to: number) => void;
};

const center: PhotoFocalPoint = { x: 0.5, y: 0.5 };
const supportedMimes = ['image/jpeg', 'image/png', 'image/webp'];

function CropPreview({
  draft,
  focal,
  variant,
}: {
  draft: Draft;
  focal: PhotoFocalPoint;
  variant: ProfilePhotoVariant;
}) {
  const crop = cropProfilePhoto(draft.width, draft.height, focal, variant);
  const title =
    variant === 'avatar'
      ? messages.profilePhotoAvatarPreview
      : messages.profilePhotoDiscoveryPreview;
  return (
    <figure className="flex min-w-0 flex-col gap-1">
      <div
        className="relative overflow-hidden rounded-lg bg-muted"
        style={{ aspectRatio: crop.width / crop.height }}
      >
        {/* The loaded blob supplies the same oriented dimensions as the preview math. */}
        <img
          src={draft.url}
          alt={title}
          className="absolute max-w-none"
          style={{
            width: `${(100 * draft.width) / crop.width}%`,
            height: `${(100 * draft.height) / crop.height}%`,
            left: `${(-100 * crop.left) / crop.width}%`,
            top: `${(-100 * crop.top) / crop.height}%`,
          }}
        />
      </div>
      <figcaption className="text-sm text-muted-foreground">{title}</figcaption>
    </figure>
  );
}

export function ProfilePhotoEditor({
  sessionId,
  visible,
  nameVersion,
  onAvatar,
  onSessionChanged,
  onSavedVersion,
}: Props) {
  const [current, setCurrent] = useState<ProfilePhotoState | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [focal, setFocal] = useState(center);
  const [removeVersion, setRemoveVersion] = useState<number | null>(null);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [error, setError] = useState<ProfilePhotoError | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [avatarReadyId, setAvatarReadyId] = useState<string | null>(null);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [nativeCapture, setNativeCapture] = useState(false);
  const lifetime = useRef<AbortController | null>(null);
  const selection = useRef<string | null>(null);
  const attempt = useRef<PhotoSubmission | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const focusFile = useRef(false);
  const removalPrompt = useRef<HTMLParagraphElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);

  function releaseSelection() {
    if (selection.current) URL.revokeObjectURL(selection.current);
    selection.current = null;
  }

  function discard() {
    releaseSelection();
    setDraft(null);
    setRemoveVersion(null);
    setNotice(null);
    setError(null);
    attempt.current = null;
  }

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    setNativeCapture(
      'capture' in HTMLInputElement.prototype && matchMedia('(pointer: coarse)').matches,
    );
    window.addEventListener('pagehide', discard);
    return () => {
      controller.abort();
      releaseSelection();
      window.removeEventListener('pagehide', discard);
    };
  }, []);

  useEffect(() => {
    if (!visible || nameVersion === null) return;
    const controller = new AbortController();
    setLoadFailed(false);
    void readPhotoState(sessionId, controller.signal).then(
      (photo) => {
        if (!controller.signal.aborted)
          setCurrent((prior) => (prior && prior.version > photo.version ? prior : photo));
      },
      (failure: unknown) => {
        if (controller.signal.aborted) return;
        if (failure instanceof PhotoRequestError && failure.code === 'session-changed')
          onSessionChanged();
        else setLoadFailed(true);
      },
    );
    return () => controller.abort();
  }, [nameVersion, sessionId, refresh, visible]);

  const photoId = current?.photoId;
  useEffect(() => {
    const controller = new AbortController();
    let avatarUrl: string | undefined;
    onAvatar(sessionId, null);
    setAvatarReadyId(null);
    setAvatarFailed(false);
    if (photoId) {
      void readPhotoAvatar(sessionId, photoId, controller.signal).then(
        (blob) => {
          if (controller.signal.aborted) return;
          avatarUrl = URL.createObjectURL(blob);
          onAvatar(sessionId, avatarUrl);
          setAvatarReadyId(photoId);
        },
        (failure: unknown) => {
          if (controller.signal.aborted) return;
          if (failure instanceof PhotoRequestError && failure.code === 'session-changed')
            onSessionChanged();
          else setAvatarFailed(true);
        },
      );
    }
    return () => {
      controller.abort();
      if (avatarUrl) URL.revokeObjectURL(avatarUrl);
    };
  }, [photoId, sessionId, refresh]);

  useEffect(() => {
    if (pending) return;
    if (removeVersion !== null) removalPrompt.current?.focus();
    else if (focusFile.current) {
      focusFile.current = false;
      fileInput.current?.focus();
    }
  }, [pending, removeVersion, draft]);

  function pick(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) void previewPhoto(file);
  }

  async function previewPhoto(file: File) {
    if (!current?.version || pending) return;
    discard();
    if (file.size > profilePhotoLimits.bytes) return setError('too-large');
    if (file.type && !supportedMimes.includes(file.type)) return setError('unsupported-format');
    const url = URL.createObjectURL(file);
    selection.current = url;
    const image = new Image();
    image.src = url;
    try {
      await image.decode();
      if (selection.current !== url) return;
      const width = image.naturalWidth;
      const height = image.naturalHeight;
      if (
        width > profilePhotoLimits.side ||
        height > profilePhotoLimits.side ||
        width * height > profilePhotoLimits.pixels
      )
        throw new PhotoRequestError('dimensions');
      const crop = cropProfilePhoto(width, height, center, 'discovery');
      if (
        crop.width < profilePhotoLimits.minimumPortraitWidth ||
        crop.height < profilePhotoLimits.minimumPortraitHeight
      )
        throw new PhotoRequestError('too-small');
      setFocal(center);
      setDraft({ file, url, width, height, version: current.version });
    } catch (failure) {
      if (selection.current !== url) return;
      releaseSelection();
      setError(failure instanceof PhotoRequestError ? failure.code : 'invalid-image');
    }
  }

  async function save(removing: boolean) {
    const signal = lifetime.current?.signal;
    if (!signal || signal.aborted || !current || pending) return;
    const rebasing = notice === 'conflict';
    if (removing && (!current.photoId || current.photoId !== avatarReadyId)) return;
    const version = removing ? removeVersion : rebasing ? current.version : draft?.version;
    if (!version || (!removing && !draft)) return;
    const submission = attempt.current ?? {
      operationId: crypto.randomUUID(),
      version,
      ...(removing ? { remove: true as const } : { file: draft!.file, focal }),
    };
    if (rebasing && !removing && draft) setDraft({ ...draft, version });
    attempt.current = submission;
    setError(null);
    setPending(true);
    function settle(result: Awaited<ReturnType<typeof submitPhoto>>) {
      setCurrent((prior) =>
        prior && prior.version > result.current.version ? prior : result.current,
      );
      if (
        result.status === 'profile-conflict' ||
        (result.status === 'unknown' && result.current.version !== submission.version)
      ) {
        attempt.current = null;
        if (removing && !result.current.photoId) {
          focusFile.current = true;
          discard();
          setNotice('removed');
        } else {
          if (removing) setRemoveVersion(result.current.version);
          setNotice('conflict');
        }
      } else if (result.status === 'unknown') {
        setNotice('unconfirmed');
      } else {
        if (result.status === 'saved' && result.current.version === submission.version + 1)
          onSavedVersion(submission.version, result.current.version);
        focusFile.current = true;
        discard();
        setNotice(result.status === 'superseded' ? 'superseded' : removing ? 'removed' : 'saved');
      }
    }
    try {
      const result = await submitPhoto(sessionId, signal, submission);
      if (!signal.aborted && attempt.current === submission) settle(result);
    } catch (failure) {
      if (signal.aborted || attempt.current !== submission) return;
      const code = failure instanceof PhotoRequestError ? failure.code : 'unavailable';
      if (code === 'session-changed') {
        onSessionChanged();
      } else if (code === 'unavailable') {
        try {
          const result = await readPhotoOperation(sessionId, signal, submission.operationId);
          if (!signal.aborted && attempt.current === submission) settle(result);
        } catch (recovery) {
          if (signal.aborted || attempt.current !== submission) return;
          if (recovery instanceof PhotoRequestError && recovery.code === 'session-changed')
            onSessionChanged();
          else setNotice('unconfirmed');
        }
      } else {
        attempt.current = null;
        setNotice(null);
        setError(code);
      }
    } finally {
      if (!signal.aborted) setPending(false);
    }
  }

  function moveFocal(axis: keyof PhotoFocalPoint, value: string) {
    // An unsettled attempt can still succeed. Preserve its exact submission until reconciled.
    if (notice === 'unconfirmed') return;
    setFocal({ ...focal, [axis]: Number(value) / 100 });
  }

  // The native picker may restore focus before delivering its file to this input.
  const ready = Boolean(current?.version) && nameVersion !== 0;
  const confirmation = removeVersion !== null;
  const feedback = {
    saved: messages.profilePhotoSaved,
    removed: messages.profilePhotoRemoved,
    superseded: messages.profilePhotoSuperseded,
    conflict: messages.profilePhotoConflict,
    unconfirmed: messages.profilePhotoUnconfirmed,
  };

  return (
    <section
      aria-labelledby="profile-photo-title"
      className={visible ? 'flex flex-col gap-3' : 'hidden'}
      aria-busy={pending}
    >
      <h2 id="profile-photo-title" className="text-xl font-semibold">
        {messages.profilePhotoTitle}
      </h2>
      {nameVersion === 0 ? <p>{messages.profilePhotoNameFirst}</p> : null}
      {(loadFailed || avatarFailed) && (
        <Alert role="status">
          <AlertDescription>
            {messages.profilePhotoLoadFailed}
            <Button type="button" variant="outline" onClick={() => setRefresh(refresh + 1)}>
              {messages.profilePhotoRetry}
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {!current && nameVersion !== null && nameVersion > 0 && !loadFailed && (
        <p role="status">{messages.profilePhotoLoading}</p>
      )}
      {ready && (
        <Field>
          <FieldLabel htmlFor="profile-photo-file">{messages.profilePhotoChoose}</FieldLabel>
          <Input
            ref={fileInput}
            id="profile-photo-file"
            type="file"
            accept="image/*"
            aria-describedby="profile-photo-help"
            disabled={pending || confirmation}
            onChange={(event) => void pick(event)}
          />
          <FieldDescription id="profile-photo-help">{messages.profilePhotoHelp}</FieldDescription>
          {nativeCapture ? (
            <>
              <input
                ref={cameraInput}
                type="file"
                accept="image/*"
                capture="environment"
                hidden
                onChange={(event) => void pick(event)}
              />
              <Button
                type="button"
                variant="outline"
                disabled={pending || confirmation}
                onClick={() => cameraInput.current?.click()}
              >
                {messages.profilePhotoCamera}
              </Button>
            </>
          ) : (
            <ProfilePhotoCamera
              disabled={pending || confirmation}
              onPhoto={(photo) => void previewPhoto(photo)}
            />
          )}
        </Field>
      )}
      {draft && (
        <>
          <div className="grid grid-cols-2 items-start gap-3">
            <CropPreview draft={draft} focal={focal} variant="avatar" />
            <CropPreview draft={draft} focal={focal} variant="discovery" />
          </div>
          {(['x', 'y'] as const).map((axis) => (
            <Field key={axis}>
              <FieldLabel htmlFor={`profile-photo-focal-${axis}`}>
                {axis === 'x' ? messages.profilePhotoHorizontal : messages.profilePhotoVertical}
              </FieldLabel>
              <input
                id={`profile-photo-focal-${axis}`}
                type="range"
                dir="ltr"
                min={0}
                max={100}
                value={Math.round(focal[axis] * 100)}
                disabled={pending || notice === 'unconfirmed'}
                onChange={(event) => moveFocal(axis, event.target.value)}
                className="min-h-11 w-full accent-primary"
              />
            </Field>
          ))}
          <Button type="button" disabled={pending} onClick={() => void save(false)}>
            {notice === 'conflict' ? messages.profilePhotoConfirmSave : messages.profilePhotoSave}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => {
              fileInput.current?.focus();
              discard();
            }}
          >
            {messages.cancel}
          </Button>
        </>
      )}
      {current?.photoId && !draft && !confirmation && (
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            discard();
            setRemoveVersion(current.version);
          }}
        >
          {messages.profilePhotoRemove}
        </Button>
      )}
      {confirmation && (
        <>
          <p ref={removalPrompt} tabIndex={-1} role="status">
            {messages.profilePhotoRemoveWarning}
          </p>
          <Button
            type="button"
            variant="destructive"
            disabled={pending || !photoId || photoId !== avatarReadyId}
            onClick={() => void save(true)}
          >
            {messages.profilePhotoConfirmRemove}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => {
              focusFile.current = true;
              discard();
            }}
          >
            {messages.cancel}
          </Button>
        </>
      )}
      {pending && <p role="status">{messages.profilePhotoSaving}</p>}
      {notice && !pending && (
        <p role={notice === 'unconfirmed' || notice === 'conflict' ? 'alert' : 'status'}>
          {feedback[notice]}
        </p>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {messages.profilePhotoErrors[error]}
        </p>
      )}
    </section>
  );
}
