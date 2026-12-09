import { Inject, Injectable } from '@nestjs/common';
import {
  normalizeLocationSearch,
  catalogVenueSnapshotSchema,
  type CatalogVenue,
  type CatalogVenuePage,
  type CatalogVenueSnapshot,
  type VenueCatalogQuery,
} from '@tender/contracts';
import type { createDatabase, PoolClient } from '@tender/database';
import { DATABASE } from '../database.module.js';

type VenuePageRow = Pick<CatalogVenuePage, 'hasActiveVenues' | 'options'> & {
  validNeighborhood: boolean;
};
type VenueSelection =
  | { status: 'valid'; venue: CatalogVenueSnapshot }
  | { status: 'unknown-venue' | 'wrong-city' | 'retired' };

function selectionInCity(venue: CatalogVenue | undefined, cityId: string): VenueSelection {
  if (!venue) return { status: 'unknown-venue' };
  if (venue.city.id !== cityId) return { status: 'wrong-city' };
  if (venue.status === 'retired') return { status: 'retired' };
  return { status: 'valid', venue: catalogVenueSnapshotSchema.parse(venue) };
}

const venueSnapshot = `venue.id, venue.label,
  json_build_object('id', city.id, 'label', city.label) AS city,
  CASE WHEN neighborhood.id IS NOT NULL
    THEN json_build_object('id', neighborhood.id, 'label', neighborhood.label)
  END AS neighborhood`;

@Injectable()
export class VenueCatalogService {
  constructor(@Inject(DATABASE) private readonly database: ReturnType<typeof createDatabase>) {}

  async list(cityId: string, { q, after, limit = 20, neighborhoodId }: VenueCatalogQuery) {
    const {
      rows: [result],
    } = await this.database.pool.query<VenuePageRow>(
      `SELECT
         EXISTS (
           SELECT 1 FROM catalog_venue AS active
           WHERE active.city_id = city.id AND active.retired_at IS NULL
         ) AS "hasActiveVenues",
         ($2::text IS NULL OR EXISTS (
           SELECT 1 FROM catalog_neighborhood AS filter
           WHERE filter.id = $2 AND filter.city_id = city.id AND filter.retired_at IS NULL
         )) AS "validNeighborhood",
         COALESCE((
           SELECT json_agg(page ORDER BY page.id COLLATE "C")
           FROM (
             SELECT ${venueSnapshot}
             FROM catalog_venue AS venue
             LEFT JOIN catalog_neighborhood AS neighborhood
               ON neighborhood.id = venue.neighborhood_id
             WHERE venue.city_id = city.id AND venue.retired_at IS NULL
               AND ($2 IS NULL OR venue.neighborhood_id = $2)
               AND ($3 = '' OR strpos(venue.search_key, $3) > 0)
               AND ($4::text IS NULL OR venue.id COLLATE "C" > $4)
             ORDER BY venue.id COLLATE "C"
             LIMIT $5
           ) AS page
         ), '[]'::json) AS options
       FROM catalog_city AS city
       WHERE city.id = $1 AND city.retired_at IS NULL`,
      [cityId, neighborhoodId ?? null, normalizeLocationSearch(q ?? ''), after ?? null, limit + 1],
    );
    if (!result) return { status: 'unknown-city' } as const;
    if (!result.validNeighborhood) return { status: 'invalid-neighborhood' } as const;
    const options = result.options.slice(0, limit);
    const page: CatalogVenuePage = {
      cityId,
      hasActiveVenues: result.hasActiveVenues,
      options,
      nextCursor: result.options.length > limit ? (options.at(-1)?.id ?? null) : null,
    };
    return { status: 'found', page } as const;
  }

  async read(id: string) {
    const [venue] = await this.readMany([id]);
    return venue ?? null;
  }

  async validateSelection(
    cityId: string,
    venueId: string,
    transaction: PoolClient,
  ): Promise<VenueSelection> {
    const [venue] = await this.readMany([venueId], transaction, true);
    return selectionInCity(venue, cityId);
  }

  async validateSelections(cityId: string, ids: string[], transaction: PoolClient, lock: boolean) {
    const records = new Map(
      (await this.readMany(ids, transaction, lock)).map((venue) => [venue.id, venue]),
    );
    return new Map(ids.map((id) => [id, selectionInCity(records.get(id), cityId)]));
  }

  async readMany(ids: string[], transaction?: PoolClient, lock = false): Promise<CatalogVenue[]> {
    if (!ids.length) return [];
    const database = transaction ?? this.database.pool;
    const { rows } = await database.query<CatalogVenue>(
      `SELECT ${venueSnapshot},
         CASE WHEN venue.retired_at IS NULL AND city.retired_at IS NULL
           THEN 'active' ELSE 'retired' END AS status
       FROM catalog_venue AS venue
       JOIN catalog_city AS city ON city.id = venue.city_id
       LEFT JOIN catalog_neighborhood AS neighborhood ON neighborhood.id = venue.neighborhood_id
       WHERE venue.id = ANY($1::text[])
       ORDER BY city.id COLLATE "C", venue.id COLLATE "C"
       ${lock && transaction ? 'FOR SHARE OF city, venue' : ''}`,
      [ids],
    );
    return rows;
  }
}
