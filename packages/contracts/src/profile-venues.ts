import { z } from 'zod';
import { catalogVenueIdSchema, catalogVenueSnapshotSchema } from './catalog.js';

export const preferredVenueIdsSchema = z
  .array(catalogVenueIdSchema)
  .refine((ids) => new Set(ids).size === ids.length);

export const profilePreferredVenuesUpdateSchema = z.strictObject({
  version: z.int().min(0).max(2147483647),
  venueIds: preferredVenueIdsSchema,
});

export const preferredVenueSchema = catalogVenueSnapshotSchema.extend({
  status: z.enum(['active', 'unavailable', 'unknown']),
});

export type PreferredVenue = z.infer<typeof preferredVenueSchema>;
export type ProfilePreferredVenuesUpdate = z.infer<typeof profilePreferredVenuesUpdateSchema>;

export function sameVenueIds(left: readonly string[], right: readonly string[]) {
  const expected = new Set(left);
  const actual = new Set(right);
  return expected.size === actual.size && [...actual].every((id) => expected.has(id));
}
