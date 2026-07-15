import { createHmac, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../config/app-config.js';

@Injectable()
export class WebhookAuthService {
  public constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  public verifyYouGile(providedSecret: string): void {
    if (!constantTimeEqual(providedSecret, this.config.yougile.webhookSecret)) throw new UnauthorizedException('Invalid webhook credentials');
  }

  public verifyGitLab(headers: Readonly<Record<string, string | string[] | undefined>>, rawBody: Buffer | undefined): void {
    if (this.config.gitlab.webhookAuthMode === 'legacy-token') {
      const token = firstHeader(headers['x-gitlab-token']);
      if (!token || !this.config.gitlab.webhookSecret || !constantTimeEqual(token, this.config.gitlab.webhookSecret)) {
        throw new UnauthorizedException('Invalid webhook credentials');
      }
      return;
    }

    if (!rawBody || !this.config.gitlab.webhookSigningSecret) throw new UnauthorizedException('Missing signed webhook body');
    const messageId = firstHeader(headers['webhook-id']);
    const timestamp = firstHeader(headers['webhook-timestamp']);
    const signatures = firstHeader(headers['webhook-signature']);
    if (!messageId || !timestamp || !signatures) throw new UnauthorizedException('Missing webhook signature headers');

    const timestampSeconds = Number(timestamp);
    const nowSeconds = Math.floor(Date.now() / 1000);
    if (!Number.isFinite(timestampSeconds) || Math.abs(nowSeconds - timestampSeconds) > this.config.gitlab.webhookMaxAgeSeconds) {
      throw new UnauthorizedException('Webhook timestamp is outside the allowed window');
    }

    const encodedSecret = this.config.gitlab.webhookSigningSecret.replace(/^whsec_/, '');
    const secret = Buffer.from(encodedSecret, 'base64');
    if (secret.length < 16) {
      throw new UnauthorizedException('Invalid signing secret configuration');
    }
    const signedContent = Buffer.concat([Buffer.from(`${messageId}.${timestamp}.`), rawBody]);
    const expected = `v1,${createHmac('sha256', secret).update(signedContent).digest('base64')}`;
    if (!signatures.split(' ').some((signature) => constantTimeEqual(signature, expected))) {
      throw new UnauthorizedException('Invalid webhook signature');
    }
  }
}

function firstHeader(value: string | readonly string[] | undefined): string | undefined {
  return typeof value === 'string' ? value : value?.[0];
}

function constantTimeEqual(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}
