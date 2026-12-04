import {
  BadRequestException,
  Body,
  Catch,
  Controller,
  ConflictException,
  Delete,
  Get,
  ForbiddenException,
  Inject,
  Logger,
  Param,
  PayloadTooLargeException,
  Put,
  Req,
  Res,
  UploadedFile,
  UnauthorizedException,
  UseFilters,
  UseGuards,
  UseInterceptors,
  type ArgumentsHost,
  type CanActivate,
  type ExecutionContext,
  type ExceptionFilter,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import { z, ZodError } from 'zod';
import {
  photoOperationSchema,
  photoUploadSchema,
  profilePhotoLimits,
  profilePhotoVariantSchema,
  profileSessionHeader,
  type ProfilePhotoError,
} from '@tender/contracts';
import { SessionUnauthorized } from '../../auth/session.service.js';
import { ProfileService, ProfileSessionChanged } from '../profile.service.js';
import { PhotoError } from './photo-image.js';
import { PhotoService } from './photo.service.js';

function noCache(res: Response) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Vary', `Cookie, ${profileSessionHeader}`);
}

function session(req: Request) {
  return {
    headers: new Headers({ cookie: req.headers.cookie ?? '' }),
    expectedSessionId: req.get(profileSessionHeader),
  };
}

function allowedOrigin(req: Request, type: string) {
  return req.headers.origin === process.env.PUBLIC_APP_ORIGIN && req.is(type);
}

class PhotoUploadGuard implements CanActivate {
  constructor(@Inject(ProfileService) private readonly profiles: ProfileService) {}

  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<Request>();
    if (!allowedOrigin(req, 'multipart/form-data')) throw new ForbiddenException();
    const actor = session(req);
    try {
      await this.profiles.withProfileSession(
        actor.headers,
        actor.expectedSessionId,
        async () => true,
      );
      return true;
    } catch (error) {
      if (error instanceof SessionUnauthorized) throw new UnauthorizedException();
      if (error instanceof ProfileSessionChanged) throw new ConflictException();
      throw error;
    }
  }
}

@Catch(
  PayloadTooLargeException,
  BadRequestException,
  ForbiddenException,
  UnauthorizedException,
  ConflictException,
)
class PhotoMultipartErrors implements ExceptionFilter {
  catch(
    error:
      | PayloadTooLargeException
      | BadRequestException
      | ForbiddenException
      | UnauthorizedException
      | ConflictException,
    host: ArgumentsHost,
  ) {
    const response = host.switchToHttp().getResponse<Response>();
    noCache(response);
    response.status(error.getStatus()).json({
      code:
        error instanceof UnauthorizedException || error instanceof ConflictException
          ? 'session-changed'
          : error instanceof ForbiddenException
            ? 'forbidden'
            : error instanceof PayloadTooLargeException
              ? 'too-large'
              : 'invalid-request',
    });
  }
}

const httpStatus: Record<ProfilePhotoError, number> = {
  'too-large': 413,
  'too-small': 422,
  dimensions: 422,
  'invalid-image': 422,
  'unsupported-format': 415,
  'invalid-request': 400,
  forbidden: 403,
  unavailable: 503,
  'session-changed': 409,
};

@Controller('profile/photo')
export class PhotoController {
  private readonly logger = new Logger(PhotoController.name);
  constructor(@Inject(PhotoService) private readonly photos: PhotoService) {}

  private async respond(res: Response, run: () => Promise<unknown>) {
    noCache(res);
    try {
      return await run();
    } catch (error) {
      if (error instanceof SessionUnauthorized)
        return res.status(401).json({ code: 'session-changed' });
      if (error instanceof ProfileSessionChanged)
        return res.status(409).json({ code: 'session-changed' });
      if (error instanceof PhotoError)
        return res.status(httpStatus[error.code]).json({ code: error.code });
      if (error instanceof ZodError || error instanceof SyntaxError)
        return res.status(400).json({ code: 'invalid-request' });
      this.logger.error({ event: 'profile_photo.operation_failed' });
      return res.status(503).json({ code: 'unavailable' });
    }
  }

  @Get()
  state(@Req() req: Request, @Res() res: Response) {
    return this.respond(res, async () => res.json(await this.photos.state(session(req))));
  }

  @Get('operations/:id')
  operation(@Req() req: Request, @Res() res: Response, @Param('id') id: string) {
    return this.respond(res, async () =>
      res.json(await this.photos.operation(session(req), z.uuid().parse(id))),
    );
  }

  @Get(':id/:variant')
  image(
    @Req() req: Request,
    @Res() res: Response,
    @Param('id') id: string,
    @Param('variant') variant: string,
  ) {
    return this.respond(res, async () => {
      const bytes = await this.photos.image(
        session(req),
        z.uuid().parse(id),
        profilePhotoVariantSchema.parse(variant),
      );
      if (!bytes) return res.sendStatus(404);
      res.setHeader('Content-Security-Policy', "default-src 'none'");
      return res.type('image/webp').send(bytes);
    });
  }

  @Put()
  @UseFilters(PhotoMultipartErrors)
  @UseGuards(PhotoUploadGuard)
  @UseInterceptors(
    FileInterceptor('image', {
      limits: {
        fileSize: profilePhotoLimits.bytes + 1,
        files: 1,
        fields: 1,
        parts: 3,
        fieldSize: 512,
      },
    }),
  )
  upload(
    @Req() req: Request,
    @Res() res: Response,
    @Body() form: unknown,
    @UploadedFile() file?: { buffer: Buffer },
  ) {
    return this.respond(res, async () => {
      const fields = z.strictObject({ operation: z.string() }).parse(form);
      const operation = photoUploadSchema.parse(JSON.parse(fields.operation));
      if (!file) throw new PhotoError('invalid-image');
      if (file.buffer.length > profilePhotoLimits.bytes) throw new PhotoError('too-large');
      const result = await this.photos.upload(session(req), {
        ...operation,
        bytes: file.buffer,
      });
      return res.status(result.status === 'profile-conflict' ? 409 : 200).json(result);
    });
  }

  @Delete()
  remove(@Req() req: Request, @Res() res: Response, @Body() input: unknown) {
    return this.respond(res, async () => {
      if (!allowedOrigin(req, 'application/json')) throw new PhotoError('forbidden');
      const result = await this.photos.remove(session(req), photoOperationSchema.parse(input));
      return res.status(result.status === 'profile-conflict' ? 409 : 200).json(result);
    });
  }
}
