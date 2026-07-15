import { Controller, Get, Inject, NotFoundException, Param, Res } from '@nestjs/common';
import type { Response } from 'express';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { APP_CONFIG, type AppConfig } from '../config/app-config.js';

@Controller()
export class UiShellController {
  private readonly indexPath = join(process.cwd(), 'frontend', 'dist', 'index.html');

  public constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  @Get()
  public root(@Res() response: Response): void {
    this.sendIndex(response);
  }

  @Get('projects')
  public projects(@Res() response: Response): void {
    this.sendIndex(response);
  }

  @Get('projects/:projectId/boards')
  public boards(@Param('projectId') _projectId: string, @Res() response: Response): void {
    this.sendIndex(response);
  }

  @Get('projects/:projectId/boards/:boardId')
  public board(@Param('projectId') _projectId: string, @Param('boardId') _boardId: string, @Res() response: Response): void {
    this.sendIndex(response);
  }

  @Get('tasks/:taskId')
  public task(@Param('taskId') _taskId: string, @Res() response: Response): void {
    this.sendIndex(response);
  }

  private sendIndex(response: Response): void {
    if (!this.config.ui.enabled || !existsSync(this.indexPath)) throw new NotFoundException();
    response.setHeader('Cache-Control', 'no-cache');
    response.sendFile(this.indexPath);
  }
}
