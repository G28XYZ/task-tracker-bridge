import 'reflect-metadata';
import { ConsoleLogger } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { APP_CONFIG, type AppConfig } from './config/app-config.js';
import { SyncExceptionFilter } from './common/sync-exception.filter.js';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true,
    logger: new ConsoleLogger({ json: true }),
  });
  app.useGlobalFilters(new SyncExceptionFilter());
  app.enableShutdownHooks();
  const config = app.get<AppConfig>(APP_CONFIG);
  app.use((_request: Request, response: Response, next: NextFunction) => {
    response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'same-origin');
    next();
  });
  const uiDist = join(process.cwd(), 'frontend', 'dist');
  if (config.ui.enabled && existsSync(uiDist)) {
    app.useStaticAssets(uiDist, {
      index: false,
      setHeaders: (response, path) => {
        if (path.includes(`${join('frontend', 'dist', 'assets')}`)) {
          response.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
      },
    });
  }
  await app.listen(config.port, '0.0.0.0');
}

void bootstrap();
