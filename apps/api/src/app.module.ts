import { Module, type DynamicModule } from '@nestjs/common';
import { HealthController } from './health.controller.js';
import { AuthModule } from './auth/auth.module.js';
import { CatalogModule } from './catalog/catalog.module.js';
import { ProfileModule } from './profile/profile.module.js';
import type { ProfileLocationCatalog } from './profile/profile-location-catalog.js';

@Module({ imports: [AuthModule, CatalogModule], controllers: [HealthController] })
export class AppModule {
  static withLocationCatalog(locationCatalog: ProfileLocationCatalog | null): DynamicModule {
    return { module: AppModule, imports: [ProfileModule.withLocationCatalog(locationCatalog)] };
  }
}
