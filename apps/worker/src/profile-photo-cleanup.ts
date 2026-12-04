import type { createDatabase } from '@tender/database';
import type { ProfilePhotoStorage } from '@tender/photo-storage';

type Database = ReturnType<typeof createDatabase>;

export async function sweepProfilePhotos(
  database: Database,
  storage: Pick<ProfilePhotoStorage, 'remove'>,
) {
  const client = await database.pool.connect();
  let deleted = 0;
  let retried = 0;
  try {
    await client.query(
      `DELETE FROM profile_photo_operation WHERE (user_id, id) IN (
         SELECT user_id, id FROM profile_photo_operation WHERE expires_at <= clock_timestamp()
         ORDER BY expires_at LIMIT 1000 FOR UPDATE SKIP LOCKED
       )`,
    );
    for (let count = 0; count < 30; count++) {
      await client.query('BEGIN');
      try {
        const { rows } = await client.query<{ id: string }>(
          `SELECT asset.id FROM profile_photo_asset asset
           WHERE cleanup_at <= clock_timestamp()
           AND NOT EXISTS (SELECT 1 FROM player_profile WHERE photo_id = asset.id)
           ORDER BY cleanup_at LIMIT 1 FOR UPDATE OF asset SKIP LOCKED`,
        );
        const asset = rows[0];
        if (!asset) {
          await client.query('COMMIT');
          break;
        }
        try {
          await storage.remove(asset.id);
        } catch {
          await client.query(
            "UPDATE profile_photo_asset SET cleanup_at = clock_timestamp() + interval '5 minutes' WHERE id = $1",
            [asset.id],
          );
          await client.query('COMMIT');
          retried++;
          continue;
        }
        await client.query('DELETE FROM profile_photo_asset WHERE id = $1', [asset.id]);
        await client.query('COMMIT');
        deleted++;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }
    return { deleted, retried };
  } finally {
    client.release();
  }
}
