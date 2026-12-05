import { Inject, Injectable } from '@nestjs/common';
import {
  normalizeLocationSearch,
  type CatalogCityChoice,
  type CatalogLocation,
  type CatalogNeighborhood,
  type CatalogNeighborhoodPage,
  type NeighborhoodCatalogQuery,
  type NeighborhoodCoverage,
} from '@tender/contracts';
import type { createDatabase, PoolClient } from '@tender/database';
import { DATABASE } from '../database.module.js';

type CoverageFacts = { neighborhoodsReviewed: boolean; hasActiveNeighborhoods: boolean };
type NeighborhoodPageRow = CoverageFacts & { options: CatalogCityChoice[] };
type InventoryChoice = CatalogCityChoice & { active: boolean };
type InventoryCity = InventoryChoice & Pick<CoverageFacts, 'neighborhoodsReviewed'>;
type SelectionRow = CoverageFacts & {
  cityLabel: string;
  neighborhoodId: string | null;
  neighborhoodLabel: string | null;
};
type LocationSelection =
  | { status: 'valid'; location: CatalogLocation }
  | { status: 'unknown-city' | 'pending-review' | 'invalid-neighborhood' };

function coverage({
  neighborhoodsReviewed,
  hasActiveNeighborhoods,
}: CoverageFacts): NeighborhoodCoverage {
  if (!neighborhoodsReviewed) return 'pending-review';
  return hasActiveNeighborhoods ? 'neighborhoods' : 'city-only';
}

const cityCoverage = `city.neighborhoods_reviewed AS "neighborhoodsReviewed",
  EXISTS (
    SELECT 1 FROM catalog_neighborhood AS available
    WHERE available.city_id = city.id AND available.retired_at IS NULL
  ) AS "hasActiveNeighborhoods"`;

@Injectable()
export class NeighborhoodCatalogService {
  constructor(@Inject(DATABASE) private readonly database: ReturnType<typeof createDatabase>) {}

  async readCityInventory(cityId: string, transaction: PoolClient) {
    const city = await this.lockCityInventory(cityId, transaction);
    if (!city) return null;
    if (!city.active || !city.neighborhoodsReviewed) return { ...city, neighborhoods: [] };
    const { rows: neighborhoods } = await transaction.query<InventoryChoice>(
      `SELECT id, label, retired_at IS NULL AS active
       FROM catalog_neighborhood WHERE city_id = $1 ORDER BY id COLLATE "C"`,
      [cityId],
    );
    return { ...city, neighborhoods };
  }

  private async lockCityInventory(cityId: string, transaction: PoolClient) {
    // Inventory writers acquire the parent city's exclusive lock before editing neighborhoods.
    // Readers retain a shared lock until the caller's profile transaction completes.
    const {
      rows: [city],
    } = await transaction.query<InventoryCity>(
      `SELECT id, label, retired_at IS NULL AS active,
         neighborhoods_reviewed AS "neighborhoodsReviewed"
       FROM catalog_city WHERE id = $1 FOR SHARE`,
      [cityId],
    );
    return city;
  }

  async list(
    cityId: string,
    { q, after, limit = 20 }: NeighborhoodCatalogQuery,
  ): Promise<CatalogNeighborhoodPage | null> {
    const {
      rows: [result],
    } = await this.database.pool.query<NeighborhoodPageRow>(
      `SELECT ${cityCoverage},
         COALESCE((
           SELECT json_agg(page ORDER BY page.id COLLATE "C")
           FROM (
             SELECT neighborhood.id, neighborhood.label
             FROM catalog_neighborhood AS neighborhood
             WHERE city.neighborhoods_reviewed
               AND neighborhood.city_id = city.id
               AND neighborhood.retired_at IS NULL
               AND ($3::text IS NULL OR neighborhood.id COLLATE "C" > $3)
               AND ($2 = '' OR strpos(neighborhood.search_key, $2) > 0)
             ORDER BY neighborhood.id COLLATE "C"
             LIMIT $4
           ) AS page
         ), '[]'::json) AS options
       FROM catalog_city AS city
       WHERE city.id = $1 AND city.retired_at IS NULL`,
      [cityId, normalizeLocationSearch(q ?? ''), after ?? null, limit + 1],
    );
    if (!result) return null;
    const options = result.options.slice(0, limit);
    return {
      cityId,
      coverage: coverage(result),
      options,
      nextCursor: result.options.length > limit ? (options.at(-1)?.id ?? null) : null,
    };
  }

  async read(cityId: string, neighborhoodId: string): Promise<CatalogNeighborhood | null> {
    const {
      rows: [neighborhood],
    } = await this.database.pool.query<CatalogNeighborhood>(
      `SELECT neighborhood.id, neighborhood.label, city.id AS "cityId",
         CASE WHEN neighborhood.retired_at IS NULL AND city.retired_at IS NULL
           THEN 'active' ELSE 'retired' END AS status
       FROM catalog_neighborhood AS neighborhood
       JOIN catalog_city AS city ON city.id = neighborhood.city_id
       WHERE city.id = $1 AND neighborhood.id = $2
         AND (city.neighborhoods_reviewed OR neighborhood.retired_at IS NOT NULL)`,
      [cityId, neighborhoodId],
    );
    return neighborhood ?? null;
  }

  async validateSelection(
    cityId: string,
    neighborhoodId: string | null,
    transaction?: PoolClient,
  ): Promise<LocationSelection> {
    const db = transaction ?? this.database.pool;
    if (transaction) await this.lockCityInventory(cityId, transaction);
    const {
      rows: [result],
    } = await db.query<SelectionRow>(
      `SELECT ${cityCoverage}, city.label AS "cityLabel",
         chosen.id AS "neighborhoodId", chosen.label AS "neighborhoodLabel"
       FROM catalog_city AS city
       LEFT JOIN catalog_neighborhood AS chosen
         ON chosen.city_id = city.id AND chosen.id = $2 AND chosen.retired_at IS NULL
       WHERE city.id = $1 AND city.retired_at IS NULL`,
      [cityId, neighborhoodId],
    );
    if (!result) return { status: 'unknown-city' };
    const mode = coverage(result);
    if (mode === 'pending-review') return { status: 'pending-review' };
    const neighborhood =
      result.neighborhoodId && result.neighborhoodLabel !== null
        ? { id: result.neighborhoodId, label: result.neighborhoodLabel }
        : null;
    if (mode === 'city-only' ? neighborhoodId !== null : !neighborhood)
      return { status: 'invalid-neighborhood' };
    return {
      status: 'valid',
      location: { city: { id: cityId, label: result.cityLabel }, neighborhood },
    };
  }
}
