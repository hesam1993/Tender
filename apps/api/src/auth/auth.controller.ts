import { Body, Controller, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ZodError } from 'zod';
import { emailVerificationRequestSchema } from '@tender/contracts';
import { EmailVerificationService } from './email-verification.service.js';
import { RegistrationService, AuthRateLimit } from './registration.service.js';

@Controller('auth')
export class AuthController {
  constructor(
    @Inject(RegistrationService) private readonly registration: RegistrationService,
    @Inject(EmailVerificationService) private readonly verification: EmailVerificationService,
  ) {}
  private async respond(req: Request, res: Response, action: () => Promise<unknown>) {
    res.setHeader('Cache-Control', 'no-store');
    // Same-origin JSON requests only. Proxy trust is limited centrally to explicitly configured proxy IPs.
    if (req.headers.origin !== process.env.PUBLIC_APP_ORIGIN || !req.is('application/json')) {
      return res.status(403).json({ message: 'درخواست مجاز نیست.' });
    }
    try {
      return res.status(202).json(await action());
    } catch (error) {
      if (error instanceof ZodError)
        return res
          .status(400)
          .json({ message: 'اطلاعات را بررسی کنید.', fields: error.flatten().fieldErrors });
      if (error instanceof AuthRateLimit) {
        res.setHeader('Retry-After', String(error.retryAfter));
        return res
          .status(429)
          .json({ message: 'لطفاً کمی بعد دوباره تلاش کنید.', retryAfter: error.retryAfter });
      }
      // Never log request bodies, addresses, credentials, SQL parameters, or mail URLs.
      console.error('Authentication operation failed. Check database/service availability.');
      return res.status(503).json({ message: 'ارتباط برقرار نشد. دوباره تلاش کنید.' });
    }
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
