import { normalizeLocationSearch } from '@tender/contracts';

const venues = [
  ['mock-venue-a', 'باشگاه آزمایشی کوی تنیس', 'ir-tehran-r8321845', null],
  ['mock-venue-b', 'باشگاه آزمایشی کوی تنیس', 'ir-tehran-r8321845', null],
  ['mock-venue-c', 'باشگاه آزمایشی سرو', 'ir-tehran-r8321834', null],
  ['mock-venue-d', 'باشگاه آزمایشی نارون', null, null],
  ['mock-venue-e', 'باشگاه آزمایشی قدیمی', null, '2026-01-01T00:00:00Z'],
].map(([id, label, neighborhoodId, retiredAt]) => ({
  id,
  label,
  neighborhood_id: neighborhoodId,
  retired_at: retiredAt,
  search_key: normalizeLocationSearch(label),
}));

export async function insertMockVenues(database) {
  await database.pool.query(
    `INSERT INTO catalog_venue (id, city_id, neighborhood_id, label, search_key, retired_at)
     SELECT id, 'ir-tehran', neighborhood_id, label, search_key, retired_at
     FROM jsonb_to_recordset($1::jsonb) AS fixture(
       id text, neighborhood_id text, label text, search_key text, retired_at timestamptz
     )
     ON CONFLICT (id) DO NOTHING`,
    [JSON.stringify(venues)],
  );
}
