import { SessionManagementService, SessionChanged } from './session-management.service.js';
import { Body, Controller, Get, Inject, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { messages } from '../locales/fa-IR.js';
import { SignInService } from './sign-in.service.js';
import { SessionService, SessionUnauthorized } from './session.service.js';
import { AuthRateLimit } from './registration.service.js';
import { ZodError } from 'zod';
import { PasswordChangeService } from './password-change.service.js';
import { SignOutService } from './sign-out.service.js';

@Controller('auth')
export class SessionController {
  constructor(
    @Inject(SignInService) private readonly signIn: SignInService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(SignOutService) private readonly signOut: SignOutService,
    @Inject(PasswordChangeService) private readonly passwordChange: PasswordChangeService,
    @Inject(SessionManagementService) private readonly management: SessionManagementService,
  ) {}
  private headers(req: Request) {
    return new Headers({ cookie: req.headers.cookie ?? '' });
  }
  private async respond(res: Response, action: () => Promise<unknown>) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Vary', 'Cookie');
    try {
      return await action();
    } catch (error) {
      if (error instanceof ZodError)
        return res.status(400).json({ message: messages.invalidInput });
      if (error instanceof SessionChanged)
        return res.status(409).json({ status: 'session-changed' });
      if (error instanceof SessionUnauthorized)
        return res.status(401).json({ message: messages.sessionRequired });
      if (error instanceof AuthRateLimit) {
        res.setHeader('Retry-After', String(error.retryAfter));
        return res.status(429).json({ message: messages.retryLater, retryAfter: error.retryAfter });
      }
      console.error('Session operation failed. Check database/service availability.');
      return res.status(503).json({ message: messages.connectionFailed });
    }
  }
  private allowed(req: Request, res: Response) {
    if (req.headers.origin !== process.env.PUBLIC_APP_ORIGIN || !req.is('application/json')) {
      res.status(403).json({ message: messages.forbidden });
      return false;
    }
    return true;
  }
  @Post('sign-in')
  signin(@Body() body: unknown, @Req() req: Request, @Res() res: Response) {
    return this.respond(res, async () => {
      if (!this.allowed(req, res)) return;
      const result = await this.signIn.submit(
        body,
        req.ip ?? req.socket.remoteAddress ?? 'unknown',
        req.headers['user-agent'],
      );
      if (result.status === 'invalid')
        return res.status(401).json({ message: messages.invalidCredentials });
      if (result.cookies.length) res.setHeader('Set-Cookie', result.cookies);
      return res.status(200).json({
        status: result.status,
        destination: result.status === 'signed-in' ? result.destination : '/verification-request',
      });
    });
  }
  @Post('password-changes')
  changePassword(@Body() body: unknown, @Req() req: Request, @Res() res: Response) {
    return this.respond(res, async () => {
      if (!this.allowed(req, res)) return;
      const result = await this.passwordChange.submit(
        body,
        this.headers(req),
        req.ip ?? req.socket.remoteAddress ?? 'unknown',
        req.headers['user-agent'],
      );
      if (result.cookies.length) res.setHeader('Set-Cookie', result.cookies);
      return res.status(result.data.status === 'session-changed' ? 409 : 200).json(result.data);
    });
  }
  @Post('sign-out-context')
  logoutContext(@Req() req: Request, @Res() res: Response) {
    return this.respond(res, async () => {
      if (!this.allowed(req, res)) return;
      const result = await this.signOut.context(this.headers(req));
      res.setHeader('Set-Cookie', result.cookies);
      return res.status(200).json(result.context);
    });
  }
  @Post('sign-out')
  logout(@Body() body: unknown, @Req() req: Request, @Res() res: Response) {
    return this.respond(res, async () => {
      if (!this.allowed(req, res)) return;
      const result = await this.signOut.submit(body, this.headers(req));
      if (result.cookies.length) res.setHeader('Set-Cookie', result.cookies);
      return res.status(200).json(result.data);
    });
  }
  @Post('session-revocations')
  revokeSessions(@Body() body: unknown, @Req() req: Request, @Res() res: Response) {
    return this.respond(res, async () => {
      if (!this.allowed(req, res)) return;
      return res.status(200).json(await this.management.revoke(body, this.headers(req)));
    });
  }
  @Get('sessions')
  inventory(@Query() query: unknown, @Req() req: Request, @Res() res: Response) {
    return this.respond(res, async () =>
      res.status(200).json(await this.management.list(query, this.headers(req))),
    );
  }
  @Get('current-session')
  current(@Req() req: Request, @Res() res: Response) {
    return this.respond(res, async () => {
      const result = await this.sessions.withCurrent(this.headers(req));
      return res.status(200).json(result.data);
    });
  }
  @Post('session-activity')
  activity(@Req() req: Request, @Res() res: Response) {
    return this.respond(res, async () => {
      if (!this.allowed(req, res)) return;
      const result = await this.sessions.withCurrent(this.headers(req), true);
      if (result.cookies.length) res.setHeader('Set-Cookie', result.cookies);
      return res.status(200).json(result.data);
    });
  }
}
