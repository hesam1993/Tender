import 'reflect-metadata';
import { isIP } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe, type NestApplicationOptions } from '@nestjs/common';
import helmet from 'helmet';
import { AppModule } from './app.module.js';
export async function createApplication(
  options?: NestApplicationOptions,
  lifecycle: { shutdownHooks?: boolean } = {},
) {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, options);
  const trustedProxies =
    process.env.TRUSTED_PROXY_IPS?.split(',')
      .map((value) => value.trim())
      .filter(Boolean) ?? [];
  if (trustedProxies.some((value) => !isIP(value)))
    throw new Error('TRUSTED_PROXY_IPS must contain explicit proxy IP addresses');
  app.set('trust proxy', trustedProxies.length ? trustedProxies : false);
  app.use(helmet());
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  if (lifecycle.shutdownHooks !== false) app.enableShutdownHooks();
  return app;
}
