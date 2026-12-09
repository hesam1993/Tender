import { Body, Controller, Get, Inject, Logger, Patch, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ZodError } from 'zod';
import { locationIdSchema, profileMessages, profileSessionHeader } from '@tender/contracts';
import { SessionUnauthorized } from '../auth/session.service.js';
import { messages } from '../locales/fa-IR.js';
import { ProfileLocationError } from './profile-location-catalog.js';
import { ProfileVenueError } from './profile-venue-preferences.js';
import { ProfileService, ProfileSessionChanged } from './profile.service.js';

@Controller('profile')
export class ProfileController {
  private readonly logger = new Logger(ProfileController.name);

  constructor(@Inject(ProfileService) private readonly profile: ProfileService) {}

  @Get()
  read(@Req() req: Request, @Res() res: Response) {
    return this.respond(res, async () =>
      res.json(await this.profile.read(this.cookies(req), req.get(profileSessionHeader))),
    );
  }

  @Patch()
  update(@Body() body: unknown, @Req() req: Request, @Res() res: Response) {
    return this.respondToUpdate(req, res, () =>
      this.profile.update(this.cookies(req), req.get(profileSessionHeader), body),
    );
  }

  @Get('location/options')
  locationOptions(@Req() req: Request, @Res() res: Response, @Query('cityId') cityId: unknown) {
    return this.respond(res, async () =>
      res.json(
        await this.profile.locationChoices(
          this.cookies(req),
          req.get(profileSessionHeader),
          locationIdSchema.optional().parse(cityId),
        ),
      ),
    );
  }

  @Patch('location')
  updateLocation(@Body() body: unknown, @Req() req: Request, @Res() res: Response) {
    return this.respondToUpdate(req, res, () =>
      this.profile.updateLocation(this.cookies(req), req.get(profileSessionHeader), body),
    );
  }

  @Patch('playing-level')
  updatePlayingLevel(@Body() body: unknown, @Req() req: Request, @Res() res: Response) {
    return this.respondToUpdate(req, res, () =>
      this.profile.updatePlayingLevel(this.cookies(req), req.get(profileSessionHeader), body),
    );
  }

  @Patch('playing-goals')
  updatePlayingGoals(@Body() body: unknown, @Req() req: Request, @Res() res: Response) {
    return this.respondToUpdate(req, res, () =>
      this.profile.updatePlayingGoals(this.cookies(req), req.get(profileSessionHeader), body),
    );
  }

  @Patch('weekly-availability')
  updateWeeklyAvailability(@Body() body: unknown, @Req() req: Request, @Res() res: Response) {
    return this.respondToUpdate(req, res, () =>
      this.profile.updateWeeklyAvailability(this.cookies(req), req.get(profileSessionHeader), body),
    );
  }

  @Patch('preferred-venues')
  updatePreferredVenues(@Body() body: unknown, @Req() req: Request, @Res() res: Response) {
    return this.respondToUpdate(req, res, () =>
      this.profile.updatePreferredVenues(this.cookies(req), req.get(profileSessionHeader), body),
    );
  }

  @Patch('about-me')
  updateAboutMe(@Body() body: unknown, @Req() req: Request, @Res() res: Response) {
    return this.respondToUpdate(req, res, () =>
      this.profile.updateAboutMe(this.cookies(req), req.get(profileSessionHeader), body),
    );
  }

  private respondToUpdate(
    req: Request,
    res: Response,
    update: () => ReturnType<ProfileService['update']>,
  ) {
    return this.respond(res, async () => {
      if (req.headers.origin !== process.env.PUBLIC_APP_ORIGIN || !req.is('application/json'))
        return res.status(403).json({ message: messages.forbidden });
      const result = await update();
      return result.status === 'saved' ? res.json(result.profile) : res.status(409).json(result);
    });
  }

  private cookies(req: Request) {
    return new Headers({ cookie: req.headers.cookie ?? '' });
  }

  private async respond(res: Response, action: () => Promise<unknown>) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Vary', 'Cookie, X-Tender-Session-Id');
    try {
      return await action();
    } catch (error) {
      if (error instanceof SessionUnauthorized)
        return res.status(401).json({ message: messages.sessionRequired });
      if (error instanceof ProfileSessionChanged)
        return res.status(409).json({ status: 'session-changed' });
      if (error instanceof ProfileLocationError) {
        const status = {
          'invalid-location': 400,
          'location-confirmation-required': 409,
          unavailable: 503,
        }[error.code];
        return res.status(status).json({ code: error.code });
      }
      if (error instanceof ProfileVenueError) {
        if (error.code === 'invalid-preferred-venues')
          return res.status(400).json({ code: error.code, venueIds: error.venueIds });
        return res.status(409).json({
          code: error.code,
          venueIds: error.venueIds,
          message: messages.profileVenueRemovalConfirmation,
        });
      }
      if (error instanceof ZodError) {
        if (error.issues.some((issue) => issue.path[0] === 'aboutMe'))
          return res
            .status(400)
            .json({ field: 'aboutMe', message: profileMessages.aboutMeRequirements });
        const nameError = error.issues.some((issue) => issue.path[0] === 'displayName');
        return res
          .status(400)
          .json(
            nameError
              ? { field: 'displayName', message: profileMessages.displayNameRequirements }
              : { message: messages.invalidInput },
          );
      }
      this.logger.error({ event: 'profile.operation_failed' });
      return res.status(503).json({ message: messages.connectionFailed });
    }
  }
}
