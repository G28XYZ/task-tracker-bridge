import { createHmac } from 'node:crypto';
import { UnauthorizedException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { WebhookAuthService } from '../src/webhooks/webhook-auth.service.js';
import { testConfig } from './fixtures/config.js';

describe('WebhookAuthService', () => {
  it('validates the legacy GitLab token', () => {
    const service = new WebhookAuthService(testConfig());
    expect(() => service.verifyGitLab({ 'x-gitlab-token': 'g'.repeat(32) }, Buffer.from('{}'))).not.toThrow();
    expect(() => service.verifyGitLab({ 'x-gitlab-token': 'bad' }, Buffer.from('{}'))).toThrow(UnauthorizedException);
  });

  it('validates a GitLab signing token over the raw body', () => {
    const key = Buffer.from('test signing key');
    const config = testConfig({
      webhookAuthMode: 'signing',
      webhookSigningSecret: `whsec_${key.toString('base64')}`,
    });
    const service = new WebhookAuthService(config);
    const body = Buffer.from('{"object_kind":"issue"}');
    const timestamp = String(Math.floor(Date.now() / 1000));
    const messageId = 'delivery-1';
    const signature = `v1,${createHmac('sha256', key).update(Buffer.concat([Buffer.from(`${messageId}.${timestamp}.`), body])).digest('base64')}`;

    expect(() => service.verifyGitLab({
      'webhook-id': messageId,
      'webhook-timestamp': timestamp,
      'webhook-signature': signature,
    }, body)).not.toThrow();
    expect(() => service.verifyGitLab({
      'webhook-id': messageId,
      'webhook-timestamp': timestamp,
      'webhook-signature': signature,
    }, Buffer.from('changed'))).toThrow(UnauthorizedException);
  });
});
