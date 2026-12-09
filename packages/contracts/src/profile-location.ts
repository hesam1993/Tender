import { z } from 'zod';
import { preferredVenueIdsSchema } from './profile-venues.js';

export const locationIdSchema = z.string().min(1).max(128);

const locationChoiceSchema = z.object({ id: locationIdSchema, label: z.string().min(1) });
export const locationChoicesSchema = z.object({ options: z.array(locationChoiceSchema) });
export type LocationChoice = z.infer<typeof locationChoiceSchema>;

export const savedProfileLocationSchema = z.object({
  city: locationChoiceSchema,
  neighborhood: locationChoiceSchema.nullable(),
  status: z.enum(['current', 'city-unavailable', 'neighborhood-required', 'catalog-unavailable']),
});
export type SavedProfileLocation = z.infer<typeof savedProfileLocationSchema>;

export const profileLocationUpdateSchema = z.strictObject({
  version: z.int().min(0).max(2147483647),
  cityId: locationIdSchema,
  neighborhoodId: locationIdSchema.nullable(),
  confirmNeighborhoodRemoval: z.literal(true).optional(),
  confirmVenueRemovals: preferredVenueIdsSchema.optional(),
});
export type ProfileLocationUpdate = z.infer<typeof profileLocationUpdateSchema>;
