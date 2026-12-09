import { Inject, Injectable, Logger } from '@nestjs/common';
import type { CatalogVenueSnapshot, PreferredVenue } from '@tender/contracts';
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
    lock: boolean,
  ) {
    const snapshots = new Map(saved.map((venue) => [venue.id, venue]));
    const additions = ids.filter((id) => !snapshots.has(id));
    if (additions.length && !cityId) {
      throw new ProfileVenueError('invalid-preferred-venues', additions);
    }
    const available = cityId
      ? await this.catalog.validateSelections(cityId, additions, client, lock)
      : undefined;
    const selected: CatalogVenueSnapshot[] = [];
    const rejected: string[] = [];
    for (const id of [...ids].sort()) {
      const result = available?.get(id);
      const venue = snapshots.get(id) ?? (result?.status === 'valid' ? result.venue : undefined);
      if (venue) selected.push(venue);
      else rejected.push(id);
    }
    if (rejected.length) throw new ProfileVenueError('invalid-preferred-venues', rejected);
    return selected;
  }

  async conflictingAdditions(
    client: PoolClient,
    cityId: string | null,
    saved: CatalogVenueSnapshot[],
    ids: string[],
  ): Promise<string[] | undefined> {
    await client.query('SAVEPOINT profile_venue_conflict');
    try {
      await this.select(client, cityId, saved, ids, false);
      return [];
    } catch (error) {
      if (error instanceof ProfileVenueError) return error.venueIds;
      await client.query('ROLLBACK TO SAVEPOINT profile_venue_conflict');
      this.logger.warn({ event: 'profile.venue_conflict_lookup_unavailable' });
      return undefined;
    } finally {
      await client.query('RELEASE SAVEPOINT profile_venue_conflict');
    }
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
