import { Controller, Get, Inject, Param, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { APP_CONFIG, type AppConfig } from '../config/app-config.js';
import { WorkspaceReadModel } from '../workspace/workspace-read-model.service.js';
import type { BoardSnapshot, UiTaskDetails, WorkspaceBoard, WorkspaceProject } from '../workspace/workspace.types.js';
import { UiAccessGuard } from './ui-access.guard.js';

const uuid = z.string().uuid();
const snapshotQuerySchema = z.object({
  limit: z.coerce.number().int().positive().optional(),
  cursor: z.string().min(1).optional(),
});

@Controller('api/ui')
@UseGuards(UiAccessGuard)
export class UiController {
  public constructor(
    @Inject(WorkspaceReadModel) private readonly workspace: WorkspaceReadModel,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Get('bootstrap')
  public bootstrap(): object {
    return {
      version: 'v1',
      user: { displayName: this.config.ui.authMode === 'disabled' ? 'Local workspace' : 'SSO user' },
      timezone: this.config.sync.timezone,
      capabilities: { kanban: true, list: true, gantt: true, analytics: true, mutations: false },
    };
  }

  @Get('projects')
  public projects(): Promise<readonly WorkspaceProject[]> {
    return this.workspace.listProjects();
  }

  @Get('projects/:projectId/boards')
  public boards(@Param('projectId') projectId: string): Promise<readonly WorkspaceBoard[]> {
    return this.workspace.listBoards(uuid.parse(projectId));
  }

  @Get('boards/:boardId/snapshot')
  public snapshot(@Param('boardId') boardId: string, @Query() query: unknown): Promise<BoardSnapshot> {
    const parsed = snapshotQuerySchema.parse(query);
    return this.workspace.getBoardSnapshot(uuid.parse(boardId), parsed.limit ?? this.config.ui.maxPageSize, parsed.cursor);
  }

  @Get('tasks/:taskId')
  public task(@Param('taskId') taskId: string): Promise<UiTaskDetails> {
    return this.workspace.getTaskDetails(uuid.parse(taskId));
  }
}
