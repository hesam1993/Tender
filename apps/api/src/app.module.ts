import { Module } from '@nestjs/common';
import { HealthController } from './health.controller.js';
import { AuthModule } from './auth/auth.module.js';
import { ProfileModule } from './profile/profile.module.js';
@Module({ imports: [AuthModule, ProfileModule], controllers: [HealthController] })
export class AppModule {}
