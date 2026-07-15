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
import { UiAccessGuard } from './ui/ui-access.guard.js';
import { UiController } from './ui/ui.controller.js';
import { UiShellController } from './ui/ui-shell.controller.js';
import { YouGileRestWorkspaceGateway, YouGileWorkspaceGateway } from './workspace/yougile-workspace.gateway.js';
import { WorkspaceReadModel } from './workspace/workspace-read-model.service.js';

@Module({
  controllers: [WebhooksController, HealthController, UiController, UiShellController],
  providers: [
    { provide: APP_CONFIG, useFactory: () => loadConfig(process.env) },
    HttpClient,
    KeyedMutex,
    SyncOrchestrator,
    WebhookAuthService,
    UiAccessGuard,
    WorkspaceReadModel,
    { provide: GitLabGateway, useClass: GitLabRestGateway },
    { provide: YouGileGateway, useClass: YouGileRestGateway },
    { provide: YouGileWorkspaceGateway, useClass: YouGileRestWorkspaceGateway },
  ],
})
export class AppModule {}
