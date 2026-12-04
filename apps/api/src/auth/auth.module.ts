import { SessionManagementService } from './session-management.service.js';
import { Module } from '@nestjs/common';
import type { createDatabase } from '@tender/database';
import { DATABASE, DatabaseModule } from '../database.module.js';
import { PasswordRecoveryService } from './password-recovery.service.js';
import { AuthController } from './auth.controller.js';
import { EmailVerificationService } from './email-verification.service.js';
import { RegistrationService } from './registration.service.js';
import { SignInService } from './sign-in.service.js';
import { SessionService } from './session.service.js';
import { SessionController } from './session.controller.js';
import { PasswordChangeService } from './password-change.service.js';
import { PasswordResetService } from './password-reset.service.js';
import { SignOutService } from './sign-out.service.js';
@Module({
  imports: [DatabaseModule],
  controllers: [AuthController, SessionController],
  exports: [SessionService],
  providers: [
    {
      provide: RegistrationService,
      inject: [DATABASE],
      useFactory: (database: ReturnType<typeof createDatabase>) => {
        const secret = process.env.BETTER_AUTH_SECRET;
        const origin = process.env.PUBLIC_APP_ORIGIN;
        if (!secret || secret.length < 32 || !origin || new URL(origin).origin !== origin)
          throw new Error(
            'Configure BETTER_AUTH_SECRET (32+ characters) and PUBLIC_APP_ORIGIN (origin only)',
          );
        if (process.env.NODE_ENV === 'production' && !origin.startsWith('https://'))
          throw new Error('HTTPS is required');
        return new RegistrationService(database, secret, origin);
      },
    },
    {
      provide: EmailVerificationService,
      inject: [DATABASE],
      useFactory: (database: ReturnType<typeof createDatabase>) =>
        new EmailVerificationService(database),
    },
    {
      provide: PasswordRecoveryService,
      inject: [DATABASE, RegistrationService],
      useFactory: (database: ReturnType<typeof createDatabase>) =>
        new PasswordRecoveryService(database, process.env.PUBLIC_APP_ORIGIN!),
    },
    {
      provide: PasswordResetService,
      inject: [DATABASE, SessionService, RegistrationService],
      useFactory: (database: ReturnType<typeof createDatabase>, sessions: SessionService) =>
        new PasswordResetService(
          database,
          sessions,
          process.env.BETTER_AUTH_SECRET!,
          process.env.PUBLIC_APP_ORIGIN!,
        ),
    },
    {
      provide: PasswordChangeService,
      inject: [SessionService, RegistrationService],
      useFactory: (sessions: SessionService) =>
        new PasswordChangeService(
          sessions,
          process.env.BETTER_AUTH_SECRET!,
          process.env.PUBLIC_APP_ORIGIN!,
        ),
    },
    {
      provide: SessionManagementService,
      inject: [SessionService],
      useFactory: (sessions: SessionService) => new SessionManagementService(sessions),
    },
    ...[SignInService, SessionService].map((service) => ({
      provide: service,
      inject: [DATABASE, RegistrationService],
      useFactory: (database: ReturnType<typeof createDatabase>) =>
        new service(database, process.env.BETTER_AUTH_SECRET!, process.env.PUBLIC_APP_ORIGIN!),
    })),
    {
      provide: SignOutService,
      inject: [DATABASE, SessionService, RegistrationService],
      useFactory: (database: ReturnType<typeof createDatabase>, sessions: SessionService) =>
        new SignOutService(
          database,
          sessions,
          process.env.BETTER_AUTH_SECRET!,
          process.env.PUBLIC_APP_ORIGIN!,
        ),
    },
  ],
})
export class AuthModule {}
