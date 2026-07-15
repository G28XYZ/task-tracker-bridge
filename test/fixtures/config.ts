import type { AppConfig } from '../../src/config/app-config.js';

export const TASK_ID = '11111111-1111-4111-8111-111111111111';
export const COLUMN_ID = '22222222-2222-4222-8222-222222222222';
export const STICKER_ID = '33333333-3333-4333-8333-333333333333';

export function testConfig(overrides: Partial<AppConfig['gitlab']> = {}): AppConfig {
  return {
    nodeEnv: 'test',
    port: 3000,
    logLevel: 'error',
    publicBaseUrl: 'https://bridge.example.com',
    yougile: {
      apiBaseUrl: 'https://yougile.example/api-v2',
      apiToken: 'yougile-token',
      webhookSecret: 'y'.repeat(32),
      linkStickerId: STICKER_ID,
      defaultColumnId: COLUMN_ID,
      allowedColumnIds: new Set([COLUMN_ID]),
    },
    gitlab: {
      apiBaseUrl: 'https://gitlab.example/api/v4',
      apiToken: 'gitlab-token',
      projectId: 123,
      webhookAuthMode: 'legacy-token',
      webhookSecret: 'g'.repeat(32),
      webhookMaxAgeSeconds: 300,
      ...overrides,
    },
    sync: {
      timezone: 'UTC',
      userMapping: {},
      httpTimeoutMs: 1000,
      retryMaxAttempts: 1,
      retryBaseDelayMs: 10,
      dedupeTtlSeconds: 300,
    },
    ui: {
      enabled: true,
      authMode: 'disabled',
      cacheTtlSeconds: 15,
      maxPageSize: 200,
    },
  };
}
