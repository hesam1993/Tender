import {
  pgTable,
  text,
  boolean,
  timestamp,
  uniqueIndex,
  index,
  integer,
  primaryKey,
  uuid,
  check,
  jsonb,
  foreignKey,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
const dates = () => ({
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
export const user = pgTable('auth_user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  status: text('status').notNull().default('active'),
  ...dates(),
});
export const account = pgTable(
  'auth_account',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at', { withTimezone: true }),
    scope: text('scope'),
    password: text('password'),
    ...dates(),
  },
  (t) => [uniqueIndex('auth_account_provider_unique').on(t.providerId, t.accountId)],
);
export const session = pgTable(
  'auth_session',
  {
    id: text('id').primaryKey(),
    token: text('token').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    ...dates(),
  },
  (t) => [
    index('auth_session_owner_id').on(t.userId, t.id),
    index('auth_session_expiry').on(t.expiresAt),
    index('auth_session_revoked')
      .on(t.revokedAt)
      .where(sql`${t.revokedAt} is not null`),
  ],
);
export const sessionCleanupRun = pgTable('auth_session_cleanup_run', {
  day: text('day').primaryKey(),
  cutoffAt: timestamp('cutoff_at', { withTimezone: true }).notNull(),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
  completedAt: timestamp('completed_at', { withTimezone: true }),
  failedAt: timestamp('failed_at', { withTimezone: true }),
  status: text('status').notNull().default('running'),
  attempts: integer('attempts').notNull().default(0),
  deletedCount: integer('deleted_count').notNull().default(0),
  durationMs: integer('duration_ms').notNull().default(0),
});
export const verification = pgTable('auth_verification', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  ...dates(),
});
export const signInAttempt = pgTable(
  'auth_signin_attempt',
  {
    id: text('id').primaryKey(),
    scope: text('scope').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('auth_signin_attempt_scope_time').on(t.scope, t.createdAt)],
);
export const signInCooldown = pgTable('auth_signin_cooldown', {
  email: text('email').primaryKey(),
  until: timestamp('until', { withTimezone: true }).notNull(),
});
// No session FK: an authorized pending logout remains idempotent after session cleanup.
export const logoutBinding = pgTable(
  'auth_logout_binding',
  {
    installationId: text('installation_id').notNull(),
    rotatedFromSessionId: text('rotated_from_session_id'),
    sessionId: text('session_id').notNull(),
    userId: text('user_id').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    uniqueIndex('auth_logout_binding_target').on(t.sessionId, t.installationId),
    index('auth_logout_binding_predecessor').on(t.installationId, t.rotatedFromSessionId),
  ],
);
// Purpose is part of the key: later recovery links cannot replace verification links.
export const emailLink = pgTable(
  'auth_email_link',
  {
    email: text('email').notNull(),
    purpose: text('purpose').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [uniqueIndex('auth_email_link_purpose_unique').on(t.email, t.purpose)],
);
export const emailRequest = pgTable(
  'auth_email_request',
  {
    id: text('id').primaryKey(),
    scope: text('scope').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('auth_email_request_scope_time').on(t.scope, t.createdAt)],
);
export const mailOutbox = pgTable('auth_mail_outbox', {
  id: text('id').primaryKey(),
  version: integer('version').notNull().default(1),
  recipient: text('recipient').notNull(),
  url: text('url'),
  tokenHash: text('token_hash').notNull(),
  attempts: integer('attempts').notNull().default(0),
  availableAt: timestamp('available_at', { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  sentAt: timestamp('sent_at', { withTimezone: true }),
  ...dates(),
});

export const profilePhotoAsset = pgTable(
  'profile_photo_asset',
  {
    id: uuid('id').primaryKey(),
    cleanupAt: timestamp('cleanup_at', { withTimezone: true }).default(
      sql`now() + interval '24 hours'`,
    ),
  },
  (t) => [
    index('profile_photo_due')
      .on(t.cleanupAt)
      .where(sql`${t.cleanupAt} is not null`),
  ],
);

export const profilePhotoOperation = pgTable(
  'profile_photo_operation',
  {
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    id: uuid('id').notNull(),
    digest: text('digest').notNull(),
    resultPhotoId: uuid('result_photo_id'),
    expiresAt: timestamp('expires_at', { withTimezone: true })
      .notNull()
      .default(sql`now() + interval '24 hours'`),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.id] }),
    index('profile_photo_operation_expiry').on(t.expiresAt),
  ],
);

export const catalogCity = pgTable('catalog_city', {
  id: text('id').primaryKey(),
  label: text('label').notNull(),
  searchKey: text('search_key').notNull(),
  neighborhoodsReviewed: boolean('neighborhoods_reviewed').notNull().default(false),
  retiredAt: timestamp('retired_at', { withTimezone: true }),
});

export const catalogNeighborhood = pgTable(
  'catalog_neighborhood',
  {
    id: text('id').primaryKey(),
    cityId: text('city_id')
      .notNull()
      .references(() => catalogCity.id, { onDelete: 'restrict' }),
    label: text('label').notNull(),
    searchKey: text('search_key').notNull(),
    retiredAt: timestamp('retired_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('catalog_neighborhood_city_id_id').on(t.cityId, t.id)],
);

export const catalogVenue = pgTable(
  'catalog_venue',
  {
    id: text('id').primaryKey(),
    cityId: text('city_id')
      .notNull()
      .references(() => catalogCity.id, { onDelete: 'restrict' }),
    neighborhoodId: text('neighborhood_id'),
    label: text('label').notNull(),
    searchKey: text('search_key').notNull(),
    retiredAt: timestamp('retired_at', { withTimezone: true }),
  },
  (t) => [
    check('catalog_venue_id_format', sql`${t.id} COLLATE "C" ~ '^[a-z][a-z0-9-]{0,62}[a-z0-9]$'`),
    check('catalog_venue_label_present', sql`${t.label} ~ '[^[:space:]]'`),
    check('catalog_venue_search_key_present', sql`${t.searchKey} <> ''`),
    foreignKey({
      columns: [t.cityId, t.neighborhoodId],
      foreignColumns: [catalogNeighborhood.cityId, catalogNeighborhood.id],
      name: 'catalog_venue_city_neighborhood_fk',
    }).onDelete('restrict'),
    index('catalog_venue_city_neighborhood_idx').on(t.cityId, t.neighborhoodId),
    index('catalog_venue_active_city_cursor_idx')
      .on(t.cityId, sql`${t.id} COLLATE "C"`)
      .where(sql`${t.retiredAt} IS NULL`),
  ],
);

export const playerProfile = pgTable(
  'player_profile',
  {
    userId: text('user_id')
      .primaryKey()
      .references(() => user.id, { onDelete: 'cascade' }),
    displayName: text('display_name'),
    playingLevel: text('playing_level'),
    playingGoals: text('playing_goals').array(),
    weeklyAvailability: jsonb('weekly_availability'),
    preferredVenues: jsonb('preferred_venues'),
    aboutMe: text('about_me'),
    cityId: text('city_id'),
    cityLabel: text('city_label'),
    neighborhoodId: text('neighborhood_id'),
    neighborhoodLabel: text('neighborhood_label'),
    photoId: uuid('photo_id')
      .unique()
      .references(() => profilePhotoAsset.id),
    version: integer('version').notNull().default(1),
  },
  (t) => [
    check(
      'player_profile_playing_level',
      sql`${t.playingLevel} IN ('beginner', 'intermediate', 'advanced')`,
    ),
    check(
      'player_profile_playing_goals',
      sql`cardinality(${t.playingGoals}) BETWEEN 1 AND 4 AND
          ${t.playingGoals} <@ ARRAY['friendly_practice', 'technique_practice', 'singles', 'doubles']::text[]`,
    ),
    check(
      'player_profile_weekly_availability',
      sql`${t.weeklyAvailability} IS NULL OR (
          jsonb_typeof(${t.weeklyAvailability}) = 'object' AND
          ${t.weeklyAvailability}->>'timeZone' = 'Asia/Tehran' AND
          jsonb_typeof(${t.weeklyAvailability}->'windows') = 'array' AND
          (${t.weeklyAvailability}->'windows') <@ '["morning", "afternoon", "evening"]'::jsonb AND
          (${t.weeklyAvailability}->'windows') <> '[]'::jsonb
        ) IS TRUE`,
    ),
    check(
      'player_profile_preferred_venues_city',
      sql`${t.preferredVenues} IS NULL OR (
          jsonb_typeof(${t.preferredVenues}) = 'array' AND (
            ${t.cityId} IS NULL OR NOT jsonb_path_exists(
              ${t.preferredVenues}, '$[*] ? (@.city.id != $city)', jsonb_build_object('city', ${t.cityId})
            )
          )
        )`,
    ),
    check(
      'player_profile_location_labels',
      sql`(${t.cityId} IS NULL) = (${t.cityLabel} IS NULL) AND
          (${t.neighborhoodId} IS NULL) = (${t.neighborhoodLabel} IS NULL) AND
          (${t.neighborhoodId} IS NULL OR ${t.cityId} IS NOT NULL)`,
    ),
  ],
);
