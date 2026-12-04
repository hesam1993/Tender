import {
  profilePhotoErrorSchema,
  profilePhotoResultSchema,
  profilePhotoStateSchema,
  profileSessionHeader,
  type PhotoFocalPoint,
  type ProfilePhotoError,
} from '@tender/contracts';
import { SignOutBlocked, signOutCoordinator } from './sign-out-coordinator';

export type PhotoSubmission = {
  operationId: string;
  version: number;
} & ({ file: File; focal: PhotoFocalPoint } | { remove: true });

export class PhotoRequestError extends Error {
  constructor(readonly code: ProfilePhotoError) {
    super(code);
  }
}

async function photoRequest<T>(
  sessionId: string,
  signal: AbortSignal,
  suffix: string,
  parse: (response: Response) => Promise<T>,
  init?: RequestInit,
) {
  try {
    return await signOutCoordinator.access(async () => {
      const headers = new Headers(init?.headers);
      headers.set(profileSessionHeader, sessionId);
      const response = await fetch(`/api/v1/profile/photo${suffix}`, {
        ...init,
        headers,
        cache: 'no-store',
        signal: AbortSignal.any([signal, AbortSignal.timeout(init ? 25000 : 10000)]),
      });
      if (response.status === 401) throw new PhotoRequestError('session-changed');
      return parse(response);
    });
  } catch (error) {
    if (error instanceof PhotoRequestError) throw error;
    if (error instanceof SignOutBlocked) throw new PhotoRequestError('session-changed');
    throw new PhotoRequestError('unavailable');
  }
}

async function json(response: Response, allowConflict = false) {
  const body: unknown = await response.json().catch(() => undefined);
  const code = profilePhotoErrorSchema.safeParse(
    body && typeof body === 'object' && 'code' in body ? body.code : undefined,
  );
  if (code.success) throw new PhotoRequestError(code.data);
  if (!response.ok && (!allowConflict || response.status !== 409))
    throw new PhotoRequestError('unavailable');
  return body;
}

export function readPhotoState(sessionId: string, signal: AbortSignal) {
  return photoRequest(sessionId, signal, '', async (response) =>
    profilePhotoStateSchema.parse(await json(response)),
  );
}

export function readPhotoAvatar(sessionId: string, id: string, signal: AbortSignal) {
  return photoRequest(sessionId, signal, `/${id}/avatar`, async (response) => {
    if (!response.ok) await json(response);
    if (response.headers.get('Content-Type') !== 'image/webp')
      throw new PhotoRequestError('unavailable');
    return response.blob();
  });
}

export function readPhotoOperation(sessionId: string, signal: AbortSignal, id: string) {
  return photoRequest(sessionId, signal, `/operations/${id}`, async (response) =>
    profilePhotoResultSchema.parse(await json(response)),
  );
}

export function submitPhoto(sessionId: string, signal: AbortSignal, submission: PhotoSubmission) {
  const { operationId, version } = submission;
  let init: RequestInit;
  if ('file' in submission) {
    const body = new FormData();
    body.set('operation', JSON.stringify({ operationId, version, focal: submission.focal }));
    body.set('image', submission.file);
    init = { method: 'PUT', body };
  } else {
    init = {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ operationId, version }),
    };
  }
  return photoRequest(
    sessionId,
    signal,
    '',
    async (response) => profilePhotoResultSchema.parse(await json(response, true)),
    init,
  );
}
