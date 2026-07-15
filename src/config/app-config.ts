import { z } from 'zod';

const uuid = z.string().uuid();

const environmentSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'log', 'debug', 'verbose']).default('log'),
    PUBLIC_BASE_URL: z.string().url(),
    YOUGILE_API_BASE_URL: z.string().url().default('https://yougile.com/api-v2'),
    YOUGILE_API_TOKEN: z.string().min(1),
    YOUGILE_WEBHOOK_SECRET: z.string().min(32),
    YOUGILE_LINK_STICKER_ID: uuid,
    YOUGILE_DEFAULT_COLUMN_ID: uuid,
    YOUGILE_ALLOWED_COLUMN_IDS: z.string().min(1),
    GITLAB_API_BASE_URL: z.string().url(),
    GITLAB_API_TOKEN: z.string().min(1),
    GITLAB_PROJECT_ID: z.coerce.number().int().positive(),
    GITLAB_WEBHOOK_AUTH_MODE: z.enum(['signing', 'legacy-token']),
    GITLAB_WEBHOOK_SIGNING_SECRET: z.string().regex(/^whsec_[A-Za-z0-9+/_=-]+$/).optional(),
    GITLAB_WEBHOOK_SECRET: z.string().optional(),
    GITLAB_WEBHOOK_MAX_AGE_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),
    SYNC_TIMEZONE: z.string().default('UTC'),
    USER_MAPPING_JSON: z.string().default('{}'),
    HTTP_TIMEOUT_MS: z.coerce.number().int().min(100).max(30_000).default(5000),
    RETRY_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(3),
    RETRY_BASE_DELAY_MS: z.coerce.number().int().min(10).max(10_000).default(200),
    IN_MEMORY_DEDUPE_TTL_SECONDS: z.coerce.number().int().min(1).max(3600).default(300),
    UI_ENABLED: z.enum(['true', 'false']).default('true').transform((value) => value === 'true'),
    UI_AUTH_MODE: z.enum(['disabled', 'trusted-proxy']).default('disabled'),
    UI_CACHE_TTL_SECONDS: z.coerce.number().int().min(1).max(300).default(15),
    UI_MAX_PAGE_SIZE: z.coerce.number().int().min(1).max(1000).default(200),
  })
  .superRefine((env, context) => {
    if (env.GITLAB_WEBHOOK_AUTH_MODE === 'signing' && !env.GITLAB_WEBHOOK_SIGNING_SECRET) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['GITLAB_WEBHOOK_SIGNING_SECRET'], message: 'required in signing mode' });
    }
    if (env.GITLAB_WEBHOOK_AUTH_MODE === 'legacy-token' && (!env.GITLAB_WEBHOOK_SECRET || env.GITLAB_WEBHOOK_SECRET.length < 32)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['GITLAB_WEBHOOK_SECRET'], message: 'must contain at least 32 characters in legacy-token mode' });
    }
    if (env.NODE_ENV === 'production' && env.UI_ENABLED && env.UI_AUTH_MODE === 'disabled') {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['UI_AUTH_MODE'], message: 'disabled UI auth is not allowed in production' });
    }
  });

export type AppConfig = Readonly<{
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  logLevel: string;
  publicBaseUrl: string;
  yougile: {
    apiBaseUrl: string;
    apiToken: string;
    webhookSecret: string;
    linkStickerId: string;
    defaultColumnId: string;
    allowedColumnIds: ReadonlySet<string>;
  };
  gitlab: {
    apiBaseUrl: string;
    apiToken: string;
    projectId: number;
    webhookAuthMode: 'signing' | 'legacy-token';
    webhookSigningSecret?: string;
    webhookSecret?: string;
    webhookMaxAgeSeconds: number;
  };
  sync: {
    timezone: string;
    userMapping: Readonly<Record<string, number>>;
    httpTimeoutMs: number;
    retryMaxAttempts: number;
    retryBaseDelayMs: number;
    dedupeTtlSeconds: number;
  };
  ui: {
    enabled: boolean;
    authMode: 'disabled' | 'trusted-proxy';
    cacheTtlSeconds: number;
    maxPageSize: number;
  };
}>;

const userMappingSchema = z.record(z.string().uuid(), z.number().int().positive());

export function loadConfig(environment: NodeJS.ProcessEnv): AppConfig {
  const env = environmentSchema.parse(environment);
  const allowedColumnIds = env.YOUGILE_ALLOWED_COLUMN_IDS.split(',').map((value) => uuid.parse(value.trim()));

  let rawUserMapping: unknown;
  try {
    rawUserMapping = JSON.parse(env.USER_MAPPING_JSON);
  } catch {
    throw new Error('USER_MAPPING_JSON must be valid JSON');
  }

  const userMapping = userMappingSchema.parse(rawUserMapping);

  return {
    nodeEnv: env.NODE_ENV,
    port: env.PORT,
    logLevel: env.LOG_LEVEL,
    publicBaseUrl: env.PUBLIC_BASE_URL.replace(/\/$/, ''),
    yougile: {
      apiBaseUrl: env.YOUGILE_API_BASE_URL.replace(/\/$/, ''),
      apiToken: env.YOUGILE_API_TOKEN,
      webhookSecret: env.YOUGILE_WEBHOOK_SECRET,
      linkStickerId: env.YOUGILE_LINK_STICKER_ID,
      defaultColumnId: env.YOUGILE_DEFAULT_COLUMN_ID,
      allowedColumnIds: new Set(allowedColumnIds),
    },
    gitlab: {
      apiBaseUrl: env.GITLAB_API_BASE_URL.replace(/\/$/, ''),
      apiToken: env.GITLAB_API_TOKEN,
      projectId: env.GITLAB_PROJECT_ID,
      webhookAuthMode: env.GITLAB_WEBHOOK_AUTH_MODE,
      ...(env.GITLAB_WEBHOOK_SIGNING_SECRET ? { webhookSigningSecret: env.GITLAB_WEBHOOK_SIGNING_SECRET } : {}),
      ...(env.GITLAB_WEBHOOK_SECRET ? { webhookSecret: env.GITLAB_WEBHOOK_SECRET } : {}),
      webhookMaxAgeSeconds: env.GITLAB_WEBHOOK_MAX_AGE_SECONDS,
    },
    sync: {
      timezone: env.SYNC_TIMEZONE,
      userMapping,
      httpTimeoutMs: env.HTTP_TIMEOUT_MS,
      retryMaxAttempts: env.RETRY_MAX_ATTEMPTS,
      retryBaseDelayMs: env.RETRY_BASE_DELAY_MS,
      dedupeTtlSeconds: env.IN_MEMORY_DEDUPE_TTL_SECONDS,
    },
    ui: {
      enabled: env.UI_ENABLED,
      authMode: env.UI_AUTH_MODE,
      cacheTtlSeconds: env.UI_CACHE_TTL_SECONDS,
      maxPageSize: env.UI_MAX_PAGE_SIZE,
    },
  };
}

export const APP_CONFIG = Symbol('APP_CONFIG');
