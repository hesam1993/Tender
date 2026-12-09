import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  catalogVenueSnapshotSchema,
  type CatalogVenueSnapshot,
  type PreferredVenue,
} from '@tender/contracts';
import type { PoolClient } from '@tender/database';
import { VenueCatalogService } from '../catalog/venue-catalog.service.js';

export class ProfileVenueError extends Error {
  constructor(
    readonly code: 'invalid-preferred-venues' | 'venue-removal-confirmation-required',
    readonly venueIds: string[],
  ) {
    super(code);
  }
}

@Injectable()
export class ProfileVenuePreferences {
  private readonly logger = new Logger(ProfileVenuePreferences.name);

  constructor(@Inject(VenueCatalogService) private readonly catalog: VenueCatalogService) {}

  async select(
    client: PoolClient,
    cityId: string | null,
    saved: CatalogVenueSnapshot[],
    ids: string[],
  ) {
    const snapshots = new Map(saved.map((venue) => [venue.id, venue]));
    const additions = ids.filter((id) => !snapshots.has(id));
    if (additions.length && !cityId) {
      throw new ProfileVenueError('invalid-preferred-venues', additions);
    }
    const available = new Map(
      (await this.catalog.readMany(additions, client, true))
        .filter((venue) => venue.status === 'active' && venue.city.id === cityId)
        .map((venue) => [venue.id, catalogVenueSnapshotSchema.parse(venue)]),
    );
    const selected: CatalogVenueSnapshot[] = [];
    const rejected: string[] = [];
    for (const id of [...ids].sort()) {
      const venue = snapshots.get(id) ?? available.get(id);
      if (venue) selected.push(venue);
      else rejected.push(id);
    }
    if (rejected.length) throw new ProfileVenueError('invalid-preferred-venues', rejected);
    return selected;
  }

  async describe(client: PoolClient, saved: CatalogVenueSnapshot[]): Promise<PreferredVenue[]> {
    if (!saved.length) return [];
    await client.query('SAVEPOINT profile_venue_status');
    try {
      const current = new Map(
        (
          await this.catalog.readMany(
            saved.map(({ id }) => id),
            client,
          )
        ).map((venue) => [venue.id, venue]),
      );
      return saved.map((snapshot) => {
        const venue = current.get(snapshot.id);
        const active = venue?.status === 'active' && venue.city.id === snapshot.city.id;
        return { ...snapshot, status: active ? 'active' : 'unavailable' };
      });
    } catch {
      await client.query('ROLLBACK TO SAVEPOINT profile_venue_status');
      this.logger.warn({ event: 'profile.venue_status_unavailable' });
      return saved.map((snapshot) => ({ ...snapshot, status: 'unknown' }));
    } finally {
      await client.query('RELEASE SAVEPOINT profile_venue_status');
    }
  }
}
