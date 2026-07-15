import { CanActivate, ExecutionContext, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import { APP_CONFIG, type AppConfig } from '../config/app-config.js';

@Injectable()
export class UiAccessGuard implements CanActivate {
  public constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  public canActivate(context: ExecutionContext): boolean {
    if (!this.config.ui.enabled) throw new UnauthorizedException();
    if (this.config.ui.authMode === 'disabled') return true;
    const request = context.switchToHttp().getRequest<Request>();
    const identity = request.header('x-forwarded-user');
    if (!identity) throw new UnauthorizedException();
    return true;
  }
}
