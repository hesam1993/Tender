import { z } from 'zod';
import { savedProfileLocationSchema } from './profile-location.js';
import { preferredVenueSchema } from './profile-venues.js';
import { profileMessages } from './locales/fa-IR.js';

export const profileSessionHeader = 'X-Tender-Session-Id';

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const nameCharacters =
  /^(?:(?=\p{Script=Latin})\p{L}(?:(?=\p{Script_Extensions=Latin})\p{M})*|(?=\p{Script=Arabic})\p{L}(?:(?=\p{Script_Extensions=Arabic})\p{M})*|[0-9۰-۹٠-٩ '\u2019\u200C-])+$/u;
const halfSpaceTouchesNonArabic = /(?<!\p{Script=Arabic})\u200C|\u200C(?!\p{Script=Arabic})/u;
const halfSpaceTouchesNonLetter = /(?<!\p{L})\u200C|\u200C(?!\p{L})/u;
const invisible = /(?!\u200C)\p{Default_Ignorable_Code_Point}/u;

export const displayNameSchema = z
  .string()
  .trim()
  .normalize()
  .refine((value) => {
    const unmarked = value.replace(/\p{M}/gu, '');
    if (
      !nameCharacters.test(value) ||
      !/\p{L}/u.test(value) ||
      invisible.test(value) ||
      halfSpaceTouchesNonArabic.test(unmarked) ||
      halfSpaceTouchesNonLetter.test(unmarked)
    )
      return false;
    let length = 0;
    const segments = segmenter.segment(value)[Symbol.iterator]();
    while (!segments.next().done) {
      if (++length > 40) return false;
    }
    return length >= 2;
  }, profileMessages.displayNameRequirements);

export const profileUpdateSchema = z.strictObject({
  version: z.int().min(0).max(2147483647),
  displayName: displayNameSchema,
});

export const playingLevelSchema = z.enum(['beginner', 'intermediate', 'advanced']);
export type PlayingLevel = z.infer<typeof playingLevelSchema>;

export const profilePlayingLevelUpdateSchema = profileUpdateSchema
  .pick({ version: true })
  .extend({ playingLevel: playingLevelSchema });
export type ProfilePlayingLevelUpdate = z.infer<typeof profilePlayingLevelUpdateSchema>;

const playingGoalSchema = z.enum(['friendly_practice', 'technique_practice', 'singles', 'doubles']);
export const playingGoalIds = playingGoalSchema.options;
export type PlayingGoal = z.infer<typeof playingGoalSchema>;

const playingGoalsSchema = z
  .array(playingGoalSchema)
  .min(1)
  .transform((values) => {
    const selected = new Set(values);
    return playingGoalIds.filter((goal) => selected.has(goal));
  });

export const profilePlayingGoalsUpdateSchema = profileUpdateSchema
  .pick({ version: true })
  .extend({ playingGoals: playingGoalsSchema });
export type ProfilePlayingGoalsUpdate = z.infer<typeof profilePlayingGoalsUpdateSchema>;

const availabilityWindowSchema = z.enum(['morning', 'afternoon', 'evening']);
export const availabilityWindowIds = availabilityWindowSchema.options;
export type AvailabilityWindow = z.infer<typeof availabilityWindowSchema>;

const availabilityWindowsSchema = z
  .array(availabilityWindowSchema)
  .min(1)
  .transform((values) => {
    const selected = new Set(values);
    return availabilityWindowIds.filter((window) => selected.has(window));
  });

export const weeklyAvailabilityTimeZone = 'Asia/Tehran';
const weeklyAvailabilitySchema = z.object({
  windows: availabilityWindowsSchema,
  timeZone: z.literal(weeklyAvailabilityTimeZone),
});
export type WeeklyAvailability = z.infer<typeof weeklyAvailabilitySchema>;

export const profileWeeklyAvailabilityUpdateSchema = profileUpdateSchema
  .pick({ version: true })
  .extend({ windows: availabilityWindowsSchema });
export type ProfileWeeklyAvailabilityUpdate = z.infer<typeof profileWeeklyAvailabilityUpdateSchema>;

export const aboutMeLimit = 300;

export function normalizeAboutMe(draft: string): string {
  return draft.replace(/\r\n?/g, '\n').trim().normalize();
}

export function aboutMeLength(text: string): number {
  let length = 0;
  const segments = segmenter.segment(text)[Symbol.iterator]();
  while (!segments.next().done) length++;
  return length;
}

const profileAboutMeSchema = z
  .string()
  .transform(normalizeAboutMe)
  .refine(
    (text) =>
      !text.includes('\0') && !/\p{Surrogate}/u.test(text) && aboutMeLength(text) <= aboutMeLimit,
    profileMessages.aboutMeRequirements,
  )
  .transform((text) => text || null);

export const profileAboutMeUpdateSchema = profileUpdateSchema
  .pick({ version: true })
  .extend({ aboutMe: profileAboutMeSchema });
export type ProfileAboutMeUpdate = z.input<typeof profileAboutMeUpdateSchema>;

export const profileFieldSchema = z.enum([
  'displayName',
  'city',
  'neighborhood',
  'playingLevel',
  'playingGoals',
  'weeklyAvailability',
]);

export type ProfileField = z.infer<typeof profileFieldSchema>;

export const playerProfileSchema = z.object({
  version: z.int().nonnegative(),
  displayName: z.string().nullable(),
  location: savedProfileLocationSchema.optional(),
  playingLevel: playingLevelSchema.optional(),
  playingGoals: playingGoalsSchema.optional(),
  weeklyAvailability: weeklyAvailabilitySchema.optional(),
  preferredVenues: z.array(preferredVenueSchema).optional(),
  aboutMe: z.string().optional(),
  complete: z.boolean(),
  missingFields: z.array(z.string()),
});

export type PlayerProfile = z.infer<typeof playerProfileSchema>;
