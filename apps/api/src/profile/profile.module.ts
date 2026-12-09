import { Module, type DynamicModule } from '@nestjs/common';
import { createProfilePhotoStorage } from '@tender/photo-storage';
import { AuthModule } from '../auth/auth.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { DatabaseProfileLocationCatalog } from './database-profile-location-catalog.js';
import { ProfileController } from './profile.controller.js';
import { PhotoController } from './photo/photo.controller.js';
import { PhotoService, PROFILE_PHOTO_STORAGE } from './photo/photo.service.js';
import { ProfileService } from './profile.service.js';
import { ProfileVenuePreferences } from './profile-venue-preferences.js';
import {
  PROFILE_LOCATION_CATALOG,
  type ProfileLocationCatalog,
} from './profile-location-catalog.js';

@Module({
  imports: [AuthModule, CatalogModule],
  controllers: [ProfileController, PhotoController],
  providers: [
    ProfileService,
    ProfileVenuePreferences,
    PhotoService,
    {
      provide: PROFILE_PHOTO_STORAGE,
      useFactory: () => createProfilePhotoStorage(process.env) ?? null,
    },
  ],
})
export class ProfileModule {
  static withLocationCatalog(locationCatalog?: ProfileLocationCatalog): DynamicModule {
    return {
      module: ProfileModule,
      providers: [
        locationCatalog
          ? { provide: PROFILE_LOCATION_CATALOG, useValue: locationCatalog }
          : { provide: PROFILE_LOCATION_CATALOG, useClass: DatabaseProfileLocationCatalog },
      ],
    };
  }
}
