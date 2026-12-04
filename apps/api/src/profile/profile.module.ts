import { Module, type DynamicModule } from '@nestjs/common';
import { createProfilePhotoStorage } from '@tender/photo-storage';
import { AuthModule } from '../auth/auth.module.js';
import { ProfileController } from './profile.controller.js';
import { PhotoController } from './photo/photo.controller.js';
import { PhotoService, PROFILE_PHOTO_STORAGE } from './photo/photo.service.js';
import { ProfileService } from './profile.service.js';
import {
  PROFILE_LOCATION_CATALOG,
  type ProfileLocationCatalog,
} from './profile-location-catalog.js';

@Module({
  imports: [AuthModule],
  controllers: [ProfileController, PhotoController],
  providers: [
    ProfileService,
    PhotoService,
    {
      provide: PROFILE_PHOTO_STORAGE,
      useFactory: () => createProfilePhotoStorage(process.env) ?? null,
    },
  ],
})
export class ProfileModule {
  static withLocationCatalog(locationCatalog: ProfileLocationCatalog | null): DynamicModule {
    return {
      module: ProfileModule,
      providers: [{ provide: PROFILE_LOCATION_CATALOG, useValue: locationCatalog }],
    };
  }
}
