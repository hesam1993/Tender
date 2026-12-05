import { Injectable } from '@nestjs/common';
import type { PoolClient } from '@tender/database';
import { CityCatalogService } from '../catalog/city-catalog.service.js';
import { NeighborhoodCatalogService } from '../catalog/neighborhood-catalog.service.js';
import {
  ProfileLocationError,
  type CatalogCity,
  type ProfileLocationCatalog,
} from './profile-location-catalog.js';

@Injectable()
export class DatabaseProfileLocationCatalog implements ProfileLocationCatalog {
  constructor(
    private readonly cities: CityCatalogService,
    private readonly neighborhoods: NeighborhoodCatalogService,
  ) {}

  async listCities(client: PoolClient) {
    const cities = [];
    let after: string | undefined;
    do {
      const { options, nextCursor } = await this.cities.list({ after, limit: 30 }, client);
      cities.push(...options);
      after = nextCursor ?? undefined;
    } while (after);
    return cities.map((city) => ({ ...city, active: true }));
  }

  async readCity(client: PoolClient, id: string): Promise<CatalogCity | null> {
    const city = await this.neighborhoods.readCityInventory(id, client);
    if (!city) return null;
    const { neighborhoodsReviewed, ...inventory } = city;
    if (inventory.active && !neighborhoodsReviewed) throw new ProfileLocationError('unavailable');
    return inventory;
  }
}
