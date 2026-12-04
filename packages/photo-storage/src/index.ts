import { addAbortSignal, Readable } from 'node:stream';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import type { ProfilePhotoVariant } from '@tender/contracts';

export function createProfilePhotoStorage(env: NodeJS.ProcessEnv) {
  const { S3_ENDPOINT, S3_REGION, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, S3_BUCKET } = env;
  if (!S3_BUCKET) return undefined;
  if (!S3_ENDPOINT || !S3_ACCESS_KEY_ID || !S3_SECRET_ACCESS_KEY)
    throw new Error('Configure the private profile photo storage endpoint and credentials.');
  const client = new S3Client({
    endpoint: S3_ENDPOINT,
    region: S3_REGION || 'us-east-1',
    credentials: { accessKeyId: S3_ACCESS_KEY_ID, secretAccessKey: S3_SECRET_ACCESS_KEY },
    forcePathStyle: true,
    maxAttempts: 2,
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
  const object = (id: string, variant: ProfilePhotoVariant) => ({
    Bucket: S3_BUCKET,
    Key: `profile-photos/${id}/${variant}.webp`,
  });
  return {
    async put(id: string, variant: ProfilePhotoVariant, bytes: Buffer) {
      await client.send(
        new PutObjectCommand({ ...object(id, variant), Body: bytes, ContentType: 'image/webp' }),
        { abortSignal: AbortSignal.timeout(10000) },
      );
    },
    async read(id: string, variant: ProfilePhotoVariant) {
      const timeout = AbortSignal.timeout(5000);
      const result = await client.send(new GetObjectCommand(object(id, variant)), {
        abortSignal: timeout,
      });
      if (!(result.Body instanceof Readable)) throw new Error('Photo object is empty.');
      addAbortSignal(timeout, result.Body);
      return Buffer.from(await result.Body.transformToByteArray());
    },
    async remove(id: string) {
      await Promise.all(
        (['avatar', 'discovery'] as const).map((variant) =>
          client.send(new DeleteObjectCommand(object(id, variant)), {
            abortSignal: AbortSignal.timeout(5000),
          }),
        ),
      );
    },
    close: () => client.destroy(),
  };
}

export type ProfilePhotoStorage = NonNullable<ReturnType<typeof createProfilePhotoStorage>>;
