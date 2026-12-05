import { Inject, Injectable } from '@nestjs/common';
import {
  normalizeLocationSearch,
  type CatalogCity,
  type CatalogCityChoice,
  type CatalogCityPage,
  type CityCatalogQuery,
} from '@tender/contracts';
import type { createDatabase, PoolClient } from '@tender/database';
import { DATABASE } from '../database.module.js';

type CityRow = CatalogCityChoice & {
  neighborhoodsReviewed: boolean;
  retiredAt: Date | null;
};

@Injectable()
export class CityCatalogService {
  constructor(@Inject(DATABASE) private readonly database: ReturnType<typeof createDatabase>) {}

  async list(
    { q, after, limit = 20 }: CityCatalogQuery,
    transaction?: PoolClient,
  ): Promise<CatalogCityPage> {
    const searchKey = normalizeLocationSearch(q ?? '');
    const { rows } = await (transaction ?? this.database.pool).query<CatalogCityChoice>(
      `SELECT id, label FROM catalog_city
       WHERE retired_at IS NULL
         AND ($1::text IS NULL OR id COLLATE "C" > $1)
         AND ($2 = '' OR strpos(search_key, $2) > 0 OR strpos(id, $2) > 0)
       ORDER BY id COLLATE "C"
       LIMIT $3`,
      [after ?? null, searchKey, limit + 1],
    );
    const options = rows.slice(0, limit);
    return { options, nextCursor: rows.length > limit ? (options.at(-1)?.id ?? null) : null };
  }

  async read(id: string): Promise<CatalogCity | null> {
    const {
      rows: [city],
    } = await this.database.pool.query<CityRow>(
      `SELECT id, label, neighborhoods_reviewed AS "neighborhoodsReviewed", retired_at AS "retiredAt"
       FROM catalog_city WHERE id = $1`,
      [id],
    );
    return city
      ? {
          id: city.id,
          label: city.label,
          status: city.retiredAt ? 'retired' : 'active',
          neighborhoodCoverage: city.neighborhoodsReviewed ? 'reviewed' : 'pending-review',
        }
      : null;
  }
}
