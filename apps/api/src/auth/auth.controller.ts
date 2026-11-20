import { messages } from '../locales/fa-IR.js';
import { Body, Controller, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ZodError } from 'zod';
import { emailVerificationRequestSchema } from '@tender/contracts';
import { PasswordResetService } from './password-reset.service.js';
import { PasswordRecoveryService } from './password-recovery.service.js';
import { EmailVerificationService } from './email-verification.service.js';
import { RegistrationService, AuthRateLimit } from './registration.service.js';

@Controller('auth')
export class AuthController {
  constructor(
    @Inject(RegistrationService) private readonly registration: RegistrationService,
    @Inject(EmailVerificationService) private readonly verification: EmailVerificationService,
    @Inject(PasswordRecoveryService) private readonly recovery: PasswordRecoveryService,
    @Inject(PasswordResetService) private readonly reset: PasswordResetService,
  ) {}
  private async respond(req: Request, res: Response, action: () => Promise<unknown>) {
    res.setHeader('Cache-Control', 'no-store');
    // Same-origin JSON requests only. Proxy trust is limited centrally to explicitly configured proxy IPs.
    if (req.headers.origin !== process.env.PUBLIC_APP_ORIGIN || !req.is('application/json')) {
      return res.status(403).json({ message: messages.forbidden });
    }
    try {
      return res.status(202).json(await action());
    } catch (error) {
      if (error instanceof ZodError)
        return res
          .status(400)
          .json({ message: messages.invalidInput, fields: error.flatten().fieldErrors });
      if (error instanceof AuthRateLimit) {
        res.setHeader('Retry-After', String(error.retryAfter));
        return res.status(429).json({ message: messages.retryLater, retryAfter: error.retryAfter });
      }
      // Never log request bodies, addresses, credentials, SQL parameters, or mail URLs.
      console.error('Authentication operation failed. Check database/service availability.');
      return res.status(503).json({ message: messages.connectionFailed });
    }
  }
  @Post('password-reset-checks')
  checkReset(@Body() body: unknown, @Req() req: Request, @Res() res: Response) {
    return this.respond(req, res, () => this.reset.inspect(body));
  }
  @Post('password-resets')
  resetPassword(@Body() body: unknown, @Req() req: Request, @Res() res: Response) {
    return this.respond(req, res, async () => {
      const result = await this.reset.submit(
        body,
        new Headers({ cookie: req.headers.cookie ?? '' }),
      );
      if (result.cookies.length) res.setHeader('Set-Cookie', result.cookies);
      return result.data;
    });
  }
  @Post('sign-up')
  @HttpCode(202)
  signup(@Body() body: unknown, @Req() req: Request, @Res() res: Response) {
    return this.respond(req, res, () =>
      this.registration.submit(body, req.ip ?? req.socket.remoteAddress ?? 'unknown'),
    );
  }
  @Post('verification-requests')
  @HttpCode(202)
  resend(@Body() body: unknown, @Req() req: Request, @Res() res: Response) {
    return this.respond(req, res, () =>
      this.registration.submit(body, req.ip ?? req.socket.remoteAddress ?? 'unknown', true),
    );
  }
  @Post('password-recovery-requests')
  @HttpCode(202)
  recover(@Body() body: unknown, @Req() req: Request, @Res() res: Response) {
    return this.respond(req, res, () =>
      this.recovery.submit(body, req.ip ?? req.socket.remoteAddress ?? 'unknown'),
    );
  }
  @Post('verify-email')
  @HttpCode(202)
  verify(@Body() body: unknown, @Req() req: Request, @Res() res: Response) {
    return this.respond(req, res, async () => {
      const parsed = emailVerificationRequestSchema.safeParse(body);
      return {
        verified: await this.verification.verify(parsed.success ? parsed.data.token : undefined),
      };
    });
  }
}
