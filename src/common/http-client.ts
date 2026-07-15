import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../config/app-config.js';

export class UpstreamHttpError extends Error {
  public constructor(
    public readonly status: number,
    public readonly retryable: boolean,
    message: string,
  ) {
    super(message);
    this.name = 'UpstreamHttpError';
  }
}

export type HttpRequest = Readonly<{
  method: 'GET' | 'POST' | 'PUT';
  url: string;
  headers?: Readonly<Record<string, string>>;
  body?: unknown;
}>;

@Injectable()
export class HttpClient {
  public constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  public async request<T>(request: HttpRequest): Promise<T> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= this.config.sync.retryMaxAttempts; attempt += 1) {
      try {
        return await this.execute<T>(request);
      } catch (error) {
        lastError = error;
        if (!(error instanceof UpstreamHttpError) || !error.retryable || attempt === this.config.sync.retryMaxAttempts) throw error;
        const delay = this.config.sync.retryBaseDelayMs * 2 ** (attempt - 1) * (0.5 + Math.random());
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
    throw lastError;
  }

  private async execute<T>(request: HttpRequest): Promise<T> {
    const abortController = new AbortController();
    const timeout = setTimeout(() => abortController.abort(), this.config.sync.httpTimeoutMs);
    try {
      const response = await fetch(request.url, {
        method: request.method,
        headers: {
          Accept: 'application/json',
          ...(request.body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...request.headers,
        },
        ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
        signal: abortController.signal,
      });

      if (!response.ok) {
        const sanitizedMessage = `Upstream returned HTTP ${response.status}`;
        throw new UpstreamHttpError(response.status, response.status === 429 || [502, 503, 504].includes(response.status), sanitizedMessage);
      }
      if (response.status === 204) return undefined as T;
      return await response.json() as T;
    } catch (error) {
      if (error instanceof UpstreamHttpError) throw error;
      const message = error instanceof Error && error.name === 'AbortError' ? 'Upstream request timed out' : 'Upstream network request failed';
      throw new UpstreamHttpError(0, true, message);
    } finally {
      clearTimeout(timeout);
    }
  }
}
