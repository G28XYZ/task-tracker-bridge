import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { Response } from 'express';
import { ZodError } from 'zod';
import { LinkConflictError } from '../sync/link-metadata.js';
import { UpstreamHttpError } from './http-client.js';

@Catch()
export class SyncExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(SyncExceptionFilter.name);

  public catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const status = this.statusFor(exception);
    if (status >= 500) {
      this.logger.error({ event: 'request_failed', status, errorType: exception instanceof Error ? exception.name : 'UnknownError' });
    } else if (status === 409) {
      this.logger.warn({ event: 'link_conflict', status });
    }
    response.status(status).json({
      statusCode: status,
      ...(exception instanceof UpstreamHttpError ? { code: upstreamErrorCode(exception.status) } : {}),
      ...(exception instanceof ZodError ? {
        code: 'response_validation_failed',
        fields: exception.issues.slice(0, 10).map((issue) => issue.path.join('.')),
      } : {}),
    });
  }

  private statusFor(exception: unknown): number {
    if (exception instanceof HttpException) return exception.getStatus();
    if (exception instanceof ZodError) return 400;
    if (exception instanceof LinkConflictError) return 409;
    if (exception instanceof UpstreamHttpError) return exception.retryable ? 503 : 422;
    return 500;
  }
}

function upstreamErrorCode(status: number): string {
  if (status === 401 || status === 403) return 'upstream_auth_failed';
  if (status === 404) return 'upstream_not_found';
  if (status === 429) return 'upstream_rate_limited';
  if (status === 0) return 'upstream_unreachable';
  return `upstream_http_${status}`;
}
