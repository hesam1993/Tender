import type { PoolClient } from '@tender/database';
import type { LocationChoice } from '@tender/contracts';

type CatalogLocation = LocationChoice & { active: boolean };
export type CatalogCity = CatalogLocation & { neighborhoods: CatalogLocation[] };

export interface ProfileLocationCatalog {
  listCities(client: PoolClient): Promise<CatalogLocation[]>;
  // Return retired IDs and complete city coverage. A persistent provider must keep the selection
  // facts stable through the caller's transaction so a concurrent retirement cannot invalidate a save.
  readCity(client: PoolClient, id: string): Promise<CatalogCity | null>;
}

export const PROFILE_LOCATION_CATALOG = Symbol('profile-location-catalog');

export class ProfileLocationError extends Error {
  constructor(
    readonly code: 'invalid-location' | 'location-confirmation-required' | 'unavailable',
  ) {
    super(code);
  }
}
