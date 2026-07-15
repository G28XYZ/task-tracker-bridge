import { Module } from '@nestjs/common';
import { HttpClient } from './common/http-client.js';
import { APP_CONFIG, loadConfig } from './config/app-config.js';
import { GitLabGateway, GitLabRestGateway } from './gitlab/gitlab.gateway.js';
import { HealthController } from './health/health.controller.js';
import { KeyedMutex } from './sync/keyed-mutex.js';
import { SyncOrchestrator } from './sync/sync-orchestrator.service.js';
import { WebhookAuthService } from './webhooks/webhook-auth.service.js';
import { WebhooksController } from './webhooks/webhooks.controller.js';
import { YouGileGateway, YouGileRestGateway } from './yougile/yougile.gateway.js';

@Module({
  controllers: [WebhooksController, HealthController],
  providers: [
    { provide: APP_CONFIG, useFactory: () => loadConfig(process.env) },
    HttpClient,
    KeyedMutex,
    SyncOrchestrator,
    WebhookAuthService,
    { provide: GitLabGateway, useClass: GitLabRestGateway },
    { provide: YouGileGateway, useClass: YouGileRestGateway },
  ],
})
export class AppModule {}
