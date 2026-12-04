import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { ProfileController } from './profile.controller.js';
import { PhotoController } from './photo/photo.controller.js';
import { PhotoService } from './photo/photo.service.js';
import { ProfileService } from './profile.service.js';

@Module({
  imports: [AuthModule],
  controllers: [ProfileController, PhotoController],
  providers: [ProfileService, PhotoService],
})
export class ProfileModule {}
