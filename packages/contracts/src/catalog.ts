import { z } from 'zod';

export const catalogCityIdSchema = z.string().regex(/^[a-z][a-z0-9-]{0,62}[a-z0-9]$/);

const persianYeh = String.fromCodePoint(0x06cc);
const persianKaf = String.fromCodePoint(0x06a9);

export function normalizeLocationSearch(value: string) {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u064A\u0649]/g, persianYeh)
    .replace(/\u0643/g, persianKaf)
    .replace(/[\p{M}\p{Default_Ignorable_Code_Point}\sـ]/gu, '');
}

export const cityCatalogQuerySchema = z.strictObject({
  q: z.string().max(120).optional(),
  after: catalogCityIdSchema.optional(),
  limit: z
    .string()
    .regex(/^(?:[1-9]|[12][0-9]|30)$/)
    .transform(Number)
    .optional(),
});

export const catalogCityChoiceSchema = z.object({
  id: catalogCityIdSchema,
  label: z.string().min(1),
});
export const catalogCityPageSchema = z.object({
  options: z.array(catalogCityChoiceSchema),
  nextCursor: catalogCityIdSchema.nullable(),
});
export const catalogCitySchema = catalogCityChoiceSchema.extend({
  status: z.enum(['active', 'retired']),
  neighborhoodCoverage: z.enum(['pending-review', 'reviewed']),
});

export type CityCatalogQuery = z.infer<typeof cityCatalogQuerySchema>;
export type CatalogCityChoice = z.infer<typeof catalogCityChoiceSchema>;
export type CatalogCityPage = z.infer<typeof catalogCityPageSchema>;
export type CatalogCity = z.infer<typeof catalogCitySchema>;
