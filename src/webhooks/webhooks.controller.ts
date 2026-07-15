import { Body, Controller, Headers, HttpCode, Inject, Param, Post, RawBodyRequest, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { SyncOrchestrator } from '../sync/sync-orchestrator.service.js';
import { WebhookAuthService } from './webhook-auth.service.js';
import { getYouGileTaskId, gitlabWebhookSchema, yougileWebhookSchema } from './webhook.schemas.js';

@Controller('webhooks')
export class WebhooksController {
  public constructor(
    @Inject(WebhookAuthService) private readonly auth: WebhookAuthService,
    @Inject(SyncOrchestrator) private readonly orchestrator: SyncOrchestrator,
  ) {}

  @Post('yougile/:secret')
  @HttpCode(200)
  public async yougile(@Param('secret') secret: string, @Body() body: unknown, @Res() response: Response): Promise<void> {
    this.auth.verifyYouGile(secret);
    const payload = yougileWebhookSchema.parse(body);
    const result = await this.orchestrator.syncFromYouGile(getYouGileTaskId(payload));
    response.status(result.result.startsWith('ignored_') ? 204 : 200).send();
  }

  @Post('gitlab')
  @HttpCode(200)
  public async gitlab(
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Req() request: RawBodyRequest<Request>,
    @Body() body: unknown,
    @Res() response: Response,
  ): Promise<void> {
    this.auth.verifyGitLab(headers, request.rawBody);
    const payload = gitlabWebhookSchema.parse(body);
    const result = await this.orchestrator.syncFromGitLab(payload.project.id, payload.object_attributes.iid);
    response.status(result.result.startsWith('ignored_') ? 204 : 200).send();
  }
}
