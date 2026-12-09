import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  profileLocationUpdateSchema,
  profilePreferredVenuesUpdateSchema,
  sameVenueIds,
  profileAboutMeUpdateSchema,
  profilePlayingGoalsUpdateSchema,
  profilePlayingLevelUpdateSchema,
  profileUpdateSchema,
  profileWeeklyAvailabilityUpdateSchema,
  weeklyAvailabilityTimeZone,
  type PlayerProfile,
  type CatalogVenueSnapshot,
  type PreferredVenue,
  type PlayingGoal,
  type PlayingLevel,
  type ProfileLocationUpdate,
  type SavedProfileLocation,
  type WeeklyAvailability,
} from '@tender/contracts';
import type { PoolClient } from '@tender/database';
import { SessionService } from '../auth/session.service.js';
import { profileCompleteness } from './profile-completeness.js';
import { ProfileVenueError, ProfileVenuePreferences } from './profile-venue-preferences.js';
import {
  PROFILE_LOCATION_CATALOG,
  ProfileLocationError,
  type ProfileLocationCatalog,
} from './profile-location-catalog.js';

type ProfileRow = {
  display_name: string | null;
  playing_level: PlayingLevel | null;
  playing_goals: PlayingGoal[] | null;
  weekly_availability: WeeklyAvailability | null;
  preferred_venues: CatalogVenueSnapshot[] | null;
  about_me: string | null;
  version: number;
  city_id: string | null;
  city_label: string | null;
  neighborhood_id: string | null;
  neighborhood_label: string | null;
};
const profileColumns =
  'display_name, playing_level, playing_goals, weekly_availability, preferred_venues, about_me, version, city_id, city_label, neighborhood_id, neighborhood_label';

export class ProfileSessionChanged extends Error {}

async function readProfile(client: PoolClient, userId: string) {
  const { rows } = await client.query<ProfileRow>(
    `SELECT ${profileColumns} FROM player_profile WHERE user_id = $1`,
    [userId],
  );
  return rows[0];
}

@Injectable()
export class ProfileService {
  private readonly logger = new Logger(ProfileService.name);

  constructor(
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(PROFILE_LOCATION_CATALOG)
    private readonly locationCatalog: ProfileLocationCatalog,
    @Inject(ProfileVenuePreferences) private readonly venues: ProfileVenuePreferences,
  ) {}

  async read(headers: Headers, expectedSessionId?: string) {
    const { data } = await this.withProfileSession(
      headers,
      expectedSessionId,
      async (client, userId) => this.describeProfile(client, await readProfile(client, userId)),
    );
    return data;
  }

  async update(headers: Headers, expectedSessionId: string | undefined, input: unknown) {
    const { data } = await this.withProfileSession(
      headers,
      expectedSessionId,
      async (client, userId) => {
        const { displayName, version } = profileUpdateSchema.parse(input);
        return this.saveField(client, userId, 'display_name', displayName, version);
      },
    );
    return data;
  }

  async updatePlayingLevel(
    headers: Headers,
    expectedSessionId: string | undefined,
    input: unknown,
  ) {
    const { data } = await this.withProfileSession(headers, expectedSessionId, (client, userId) => {
      const { playingLevel, version } = profilePlayingLevelUpdateSchema.parse(input);
      return this.saveField(client, userId, 'playing_level', playingLevel, version);
    });
    return data;
  }

  async updatePlayingGoals(
    headers: Headers,
    expectedSessionId: string | undefined,
    input: unknown,
  ) {
    const { data } = await this.withProfileSession(headers, expectedSessionId, (client, userId) => {
      const { playingGoals, version } = profilePlayingGoalsUpdateSchema.parse(input);
      return this.saveField(client, userId, 'playing_goals', playingGoals, version);
    });
    return data;
  }

  async updateAboutMe(headers: Headers, expectedSessionId: string | undefined, input: unknown) {
    const { data } = await this.withProfileSession(headers, expectedSessionId, (client, userId) => {
      const { aboutMe, version } = profileAboutMeUpdateSchema.parse(input);
      return this.saveField(client, userId, 'about_me', aboutMe, version);
    });
    return data;
  }

  async updateWeeklyAvailability(
    headers: Headers,
    expectedSessionId: string | undefined,
    input: unknown,
  ) {
    const { data } = await this.withProfileSession(headers, expectedSessionId, (client, userId) => {
      const { windows, version } = profileWeeklyAvailabilityUpdateSchema.parse(input);
      return this.saveField(
        client,
        userId,
        'weekly_availability',
        { windows, timeZone: weeklyAvailabilityTimeZone },
        version,
      );
    });
    return data;
  }

  async updatePreferredVenues(
    headers: Headers,
    expectedSessionId: string | undefined,
    input: unknown,
  ) {
    const { data } = await this.withProfileSession(
      headers,
      expectedSessionId,
      async (client, userId) => {
        const { version, venueIds } = profilePreferredVenuesUpdateSchema.parse(input);
        const current = await readProfile(client, userId);
        if ((current?.version ?? 0) !== version) {
          return this.preferredVenueConflict(
            client,
            await this.describeProfile(client, current),
            venueIds,
          );
        }
        const selected = await this.venues.select(
          client,
          current?.city_id ?? null,
          current?.preferred_venues ?? [],
          venueIds,
          true,
        );
        const result = await this.saveField(
          client,
          userId,
          'preferred_venues',
          JSON.stringify(selected),
          version,
        );
        return result.status === 'profile-conflict'
          ? this.preferredVenueConflict(client, result.profile, venueIds)
          : result;
      },
    );
    return data;
  }

  private async preferredVenueConflict(
    client: PoolClient,
    profile: PlayerProfile,
    venueIds: string[],
  ) {
    const invalidPreferredVenueIds = await this.venues.conflictingAdditions(
      client,
      profile.location?.city.id ?? null,
      profile.preferredVenues ?? [],
      venueIds,
    );
    return {
      status: 'profile-conflict' as const,
      profile,
      ...(invalidPreferredVenueIds ? { invalidPreferredVenueIds } : {}),
    };
  }

  private async saveField(
    client: PoolClient,
    userId: string,
    column:
      | 'display_name'
      | 'playing_level'
      | 'playing_goals'
      | 'weekly_availability'
      | 'preferred_venues'
      | 'about_me',
    value: string | PlayingGoal[] | WeeklyAvailability | null,
    version: number,
  ) {
    const {
      rows: [saved],
    } =
      version === 0
        ? await client.query<ProfileRow>(
            `INSERT INTO player_profile (user_id, ${column}) VALUES ($1, $2)
             ON CONFLICT (user_id) DO NOTHING RETURNING ${profileColumns}`,
            [userId, value],
          )
        : await client.query<ProfileRow>(
            `UPDATE player_profile SET ${column} = $2, version = version + 1
             WHERE user_id = $1 AND version = $3 RETURNING ${profileColumns}`,
            [userId, value, version],
          );
    if (saved)
      return { status: 'saved' as const, profile: await this.describeProfile(client, saved) };
    return this.versionConflict(client, await readProfile(client, userId));
  }

  async locationChoices(
    headers: Headers,
    expectedSessionId: string | undefined,
    cityId: string | undefined,
  ) {
    const { data } = await this.withProfileSession(headers, expectedSessionId, async (client) => {
      if (cityId === undefined) {
        const cities = await this.locationCatalog.listCities(client);
        return {
          options: cities.filter(({ active }) => active).map(({ id, label }) => ({ id, label })),
        };
      }
      const city = await this.locationCatalog.readCity(client, cityId);
      if (!city?.active) throw new ProfileLocationError('invalid-location');
      return {
        options: city.neighborhoods
          .filter(({ active }) => active)
          .map(({ id, label }) => ({ id, label })),
      };
    });
    return data;
  }

  async updateLocation(headers: Headers, expectedSessionId: string | undefined, input: unknown) {
    const { data } = await this.withProfileSession(headers, expectedSessionId, (client, userId) =>
      this.saveLocationInTransaction(client, userId, profileLocationUpdateSchema.parse(input)),
    );
    return data;
  }

  // The caller owns the verified profile transaction and can reconcile dependent fields before commit.
  async saveLocationInTransaction(
    client: PoolClient,
    userId: string,
    update: ProfileLocationUpdate,
  ) {
    const current = await readProfile(client, userId);
    if ((current?.version ?? 0) !== update.version) return this.versionConflict(client, current);
    if (
      current?.neighborhood_id &&
      (current.city_id !== update.cityId || update.neighborhoodId === null) &&
      !update.confirmNeighborhoodRemoval
    ) {
      throw new ProfileLocationError('location-confirmation-required');
    }
    const city = await this.locationCatalog.readCity(client, update.cityId);
    if (!city?.active) throw new ProfileLocationError('invalid-location');
    const activeNeighborhoods = city.neighborhoods.filter(({ active }) => active);
    const neighborhood = activeNeighborhoods.find(({ id }) => id === update.neighborhoodId);
    if (!neighborhood && (activeNeighborhoods.length || update.neighborhoodId !== null)) {
      throw new ProfileLocationError('invalid-location');
    }

    const preferred = current?.preferred_venues ?? [];
    const cityChanged = current?.city_id !== update.cityId;
    const removals = cityChanged ? preferred.filter((venue) => venue.city.id !== city.id) : [];
    const removeIds = removals.map(({ id }) => id);
    if (removeIds.length && !sameVenueIds(removeIds, update.confirmVenueRemovals ?? [])) {
      throw new ProfileVenueError('venue-removal-confirmation-required', removeIds);
    }
    const kept = preferred.filter((venue) => !cityChanged || venue.city.id === city.id);
    const fields = [
      userId,
      city.id,
      city.label,
      neighborhood?.id ?? null,
      neighborhood?.label ?? null,
    ];
    const {
      rows: [saved],
    } = current
      ? await client.query<ProfileRow>(
          `UPDATE player_profile SET city_id = $2, city_label = $3, neighborhood_id = $4,
         neighborhood_label = $5, preferred_venues = $6, version = version + 1
         WHERE user_id = $1 AND version = $7 RETURNING ${profileColumns}`,
          [...fields, kept.length ? JSON.stringify(kept) : null, update.version],
        )
      : await client.query<ProfileRow>(
          `INSERT INTO player_profile (user_id, city_id, city_label, neighborhood_id, neighborhood_label)
         VALUES ($1, $2, $3, $4, $5) ON CONFLICT (user_id) DO NOTHING
         RETURNING ${profileColumns}`,
          fields,
        );
    if (!saved) return this.versionConflict(client, await readProfile(client, userId));
    const location: SavedProfileLocation = {
      city: { id: city.id, label: city.label },
      neighborhood: neighborhood ? { id: neighborhood.id, label: neighborhood.label } : null,
      status: 'current',
    };
    return {
      status: 'saved' as const,
      profile: this.profileResult(saved, await this.venues.describe(client, kept), location),
    };
  }

  private async versionConflict(client: PoolClient, row: ProfileRow | undefined) {
    return {
      status: 'profile-conflict' as const,
      profile: await this.describeProfile(client, row),
    };
  }

  private async describeProfile(client: PoolClient, row: ProfileRow | undefined) {
    const preferred = await this.venues.describe(client, row?.preferred_venues ?? []);
    if (!row?.city_id || row.city_label === null) return this.profileResult(row, preferred);
    const saved: SavedProfileLocation = {
      city: { id: row.city_id, label: row.city_label },
      neighborhood:
        row.neighborhood_id && row.neighborhood_label !== null
          ? { id: row.neighborhood_id, label: row.neighborhood_label }
          : null,
      status: 'catalog-unavailable',
    };
    // A catalog read can fail inside PostgreSQL without invalidating the profile write.
    await client.query('SAVEPOINT profile_location_status');
    try {
      const city = await this.locationCatalog.readCity(client, saved.city.id);
      if (!city?.active)
        return this.profileResult(row, preferred, { ...saved, status: 'city-unavailable' });
      const neighborhood = city.neighborhoods.find(
        ({ id, active }) => active && id === saved.neighborhood?.id,
      );
      const needsRepair = saved.neighborhood
        ? !neighborhood
        : city.neighborhoods.some(({ active }) => active);
      return this.profileResult(row, preferred, {
        city: { id: city.id, label: city.label },
        neighborhood: neighborhood
          ? { id: neighborhood.id, label: neighborhood.label }
          : saved.neighborhood,
        status: needsRepair ? 'neighborhood-required' : 'current',
      });
    } catch {
      await client.query('ROLLBACK TO SAVEPOINT profile_location_status');
      this.logger.warn({ event: 'profile.location_status_unavailable' });
      return this.profileResult(row, preferred, saved);
    } finally {
      await client.query('RELEASE SAVEPOINT profile_location_status');
    }
  }

  private profileResult(
    row: ProfileRow | undefined,
    preferred: PreferredVenue[],
    location?: SavedProfileLocation,
  ): PlayerProfile {
    const displayName = row?.display_name ?? null;
    return {
      displayName,
      version: row?.version ?? 0,
      ...(location ? { location } : {}),
      ...(row?.playing_level ? { playingLevel: row.playing_level } : {}),
      ...(row?.playing_goals ? { playingGoals: row.playing_goals } : {}),
      ...(row?.weekly_availability ? { weeklyAvailability: row.weekly_availability } : {}),
      ...(preferred.length ? { preferredVenues: preferred } : {}),
      ...(row?.about_me ? { aboutMe: row.about_me } : {}),
      ...profileCompleteness({
        displayName,
        location:
          location?.status === 'current' || location?.status === 'neighborhood-required'
            ? {
                needsNeighborhood:
                  location.status === 'neighborhood-required' || !!location.neighborhood,
                hasNeighborhood: location.status === 'current' && !!location.neighborhood,
              }
            : null,
        hasPlayingLevel: !!row?.playing_level,
        hasPlayingGoals: !!row?.playing_goals?.length,
        hasWeeklyAvailability: !!row?.weekly_availability,
      }),
    };
  }

  withProfileSession<T>(
    headers: Headers,
    expectedSessionId: string | undefined,
    action: (client: PoolClient, userId: string) => Promise<T>,
  ) {
    return this.sessions.withCurrent(headers, false, (client, identity) => {
      if (identity.id !== expectedSessionId) throw new ProfileSessionChanged();
      return action(client, identity.userId);
    });
  }
}
