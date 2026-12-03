import { Inject, Injectable } from '@nestjs/common';
import { profileUpdateSchema, type PlayerProfile } from '@tender/contracts';
import type { PoolClient } from '@tender/database';
import { SessionService } from '../auth/session.service.js';
import { profileCompleteness } from './profile-completeness.js';

type ProfileRow = { display_name: string; version: number };
export class ProfileSessionChanged extends Error {}

function describeProfile(row?: ProfileRow): PlayerProfile {
  const displayName = row?.display_name ?? null;
  return {
    displayName,
    version: row?.version ?? 0,
    ...profileCompleteness({
      displayName,
      location: null,
      hasPlayingLevel: false,
      hasPlayingGoals: false,
      hasWeeklyAvailability: false,
    }),
  };
}

async function readProfile(client: PoolClient, userId: string) {
  const { rows } = await client.query<ProfileRow>(
    'SELECT display_name, version FROM player_profile WHERE user_id = $1',
    [userId],
  );
  return describeProfile(rows[0]);
}

@Injectable()
export class ProfileService {
  constructor(@Inject(SessionService) private readonly sessions: SessionService) {}

  async read(headers: Headers, expectedSessionId?: string) {
    const { data } = await this.withProfileSession(headers, expectedSessionId, readProfile);
    return data;
  }

  async update(headers: Headers, expectedSessionId: string | undefined, input: unknown) {
    const { data } = await this.withProfileSession(
      headers,
      expectedSessionId,
      async (client, userId) => {
        const { displayName, version } = profileUpdateSchema.parse(input);
        const {
          rows: [saved],
        } =
          version === 0
            ? await client.query<ProfileRow>(
                `INSERT INTO player_profile (user_id, display_name) VALUES ($1, $2)
           ON CONFLICT (user_id) DO NOTHING RETURNING display_name, version`,
                [userId, displayName],
              )
            : await client.query<ProfileRow>(
                `UPDATE player_profile SET display_name = $2, version = version + 1
           WHERE user_id = $1 AND version = $3 RETURNING display_name, version`,
                [userId, displayName, version],
              );
        if (saved) return { status: 'saved' as const, profile: describeProfile(saved) };
        return { status: 'profile-conflict' as const, profile: await readProfile(client, userId) };
      },
    );
    return data;
  }

  private withProfileSession<T>(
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
