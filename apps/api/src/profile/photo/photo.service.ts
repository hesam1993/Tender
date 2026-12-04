import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import type { PoolClient } from '@tender/database';
import type { ProfilePhotoState, ProfilePhotoVariant } from '@tender/contracts';
import type { ProfilePhotoStorage } from '@tender/photo-storage';
import { ProfileService } from '../profile.service.js';
import { PhotoError, processProfilePhoto } from './photo-image.js';

type Operation = { operationId: string; version: number };
type Upload = Operation & { focal: { x: number; y: number }; bytes: Buffer };
type OperationRow = { digest: string; result_photo_id: string | null };
type Session = { headers: Headers; expectedSessionId: string | undefined };

async function currentPhoto(client: PoolClient, userId: string): Promise<ProfilePhotoState> {
  const { rows } = await client.query<ProfilePhotoState>(
    'SELECT version, photo_id AS "photoId" FROM player_profile WHERE user_id = $1 AND display_name IS NOT NULL',
    [userId],
  );
  return rows[0] ?? { version: 0, photoId: null };
}

async function savedOperation(client: PoolClient, userId: string, operationId: string) {
  const { rows } = await client.query<OperationRow>(
    `SELECT digest, result_photo_id FROM profile_photo_operation
     WHERE user_id = $1 AND id = $2 AND expires_at > clock_timestamp()`,
    [userId, operationId],
  );
  return rows[0];
}

function knownOperation(op: OperationRow, current: ProfilePhotoState) {
  return {
    status: op.result_photo_id === current.photoId ? ('saved' as const) : ('superseded' as const),
    current,
  };
}

const conflict = (current: ProfilePhotoState) => ({ status: 'profile-conflict' as const, current });

export const PROFILE_PHOTO_STORAGE = Symbol('profile-photo-storage');

@Injectable()
export class PhotoService implements OnModuleDestroy {
  private processing = 0;

  constructor(
    @Inject(ProfileService) private readonly profiles: ProfileService,
    @Inject(PROFILE_PHOTO_STORAGE) private readonly storage: ProfilePhotoStorage | null,
  ) {}

  onModuleDestroy() {
    this.storage?.close();
  }

  private async withSession<T>(
    session: Session,
    action: (client: PoolClient, userId: string) => Promise<T>,
  ) {
    return (
      await this.profiles.withProfileSession(session.headers, session.expectedSessionId, action)
    ).data;
  }

  private objectStore() {
    if (!this.storage) throw new PhotoError('unavailable');
    return this.storage;
  }

  state(session: Session) {
    return this.withSession(session, currentPhoto);
  }

  async image(session: Session, id: string, variant: ProfilePhotoVariant) {
    const isCurrent = () =>
      this.withSession(
        session,
        async (client, userId) => (await currentPhoto(client, userId)).photoId === id,
      );
    if (!(await isCurrent())) return null;
    const bytes = await this.objectStore()
      .read(id, variant)
      .catch(async (error: unknown) => {
        if (!(await isCurrent())) return null;
        throw error;
      });
    // Storage I/O runs without holding auth locks. Recheck before releasing any bytes.
    return bytes && (await isCurrent()) ? bytes : null;
  }

  operation(session: Session, operationId: string) {
    return this.withSession(session, async (client, userId) => {
      const current = await currentPhoto(client, userId);
      const op = await savedOperation(client, userId, operationId);
      return op ? knownOperation(op, current) : { status: 'unknown' as const, current };
    });
  }

  async upload(session: Session, { bytes, focal, ...operation }: Upload) {
    const digest = createHash('sha256')
      .update(JSON.stringify(['upload', operation.version, focal.x, focal.y]))
      .update(bytes)
      .digest('hex');
    const before = await this.withSession(session, (client, userId) =>
      this.checkOperation(client, userId, operation, digest),
    );
    if (before.result) return before.result;

    const storage = this.objectStore();
    if (this.processing >= 2) throw new PhotoError('unavailable');
    this.processing++;
    const images = await processProfilePhoto(bytes, focal).finally(() => {
      this.processing--;
    });
    const id = randomUUID();
    const staged = await this.withSession(session, async (client, userId) => {
      const checked = await this.checkOperation(client, userId, operation, digest);
      if (checked.result) return checked.result;
      await client.query('INSERT INTO profile_photo_asset (id) VALUES ($1)', [id]);
      return null;
    });
    if (staged) return staged;

    // The durable staging row predates object writes so crashes can leave only tracked orphans.
    await storage.put(id, 'avatar', images.avatar);
    await storage.put(id, 'discovery', images.discovery);
    return this.withSession(session, (client, userId) =>
      this.commit(client, userId, operation, digest, id),
    );
  }

  remove(session: Session, operation: Operation) {
    const digest = `remove:${operation.version}`;
    return this.withSession(session, (client, userId) =>
      this.commit(client, userId, operation, digest, null),
    );
  }

  private async checkOperation(
    client: PoolClient,
    userId: string,
    operation: Operation,
    digest: string,
  ) {
    const current = await currentPhoto(client, userId);
    const previous = await savedOperation(client, userId, operation.operationId);
    if (previous) {
      if (previous.digest !== digest) throw new PhotoError('invalid-request');
      return { current, result: knownOperation(previous, current) };
    }
    if (current.version === 0 || current.version !== operation.version)
      return { current, result: conflict(current) };
    return { current, result: null };
  }

  private async commit(
    client: PoolClient,
    userId: string,
    operation: Operation,
    digest: string,
    id: string | null,
  ) {
    const { current, result } = await this.checkOperation(client, userId, operation, digest);
    if (result) return result;
    if (id) {
      const asset = await client.query(
        'UPDATE profile_photo_asset SET cleanup_at = NULL WHERE id = $1 AND cleanup_at > clock_timestamp()',
        [id],
      );
      if (!asset.rowCount) throw new PhotoError('unavailable');
    }

    const { rows } = await client.query<ProfilePhotoState>(
      `UPDATE player_profile SET photo_id = $2, version = version + 1
       WHERE user_id = $1 AND version = $3
       RETURNING version, photo_id AS "photoId"`,
      [userId, id, operation.version],
    );
    if (!rows[0]) throw new PhotoError('unavailable');
    if (current.photoId) {
      await client.query(
        'UPDATE profile_photo_asset SET cleanup_at = clock_timestamp() WHERE id = $1',
        [current.photoId],
      );
    }
    await client.query(
      `INSERT INTO profile_photo_operation (user_id, id, digest, result_photo_id)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id, id) DO UPDATE SET digest = excluded.digest,
         result_photo_id = excluded.result_photo_id, expires_at = excluded.expires_at`,
      [userId, operation.operationId, digest, id],
    );
    return { status: 'saved' as const, current: rows[0] };
  }
}
