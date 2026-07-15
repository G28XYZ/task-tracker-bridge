import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { HttpClient } from '../common/http-client.js';
import { APP_CONFIG, type AppConfig } from '../config/app-config.js';
import type {
  Page,
  WorkspaceBoard,
  WorkspaceColumn,
  WorkspaceProject,
  WorkspaceSticker,
  WorkspaceTask,
  WorkspaceUser,
} from './workspace.types.js';

const pagingSchema = z.object({
  count: z.number(),
  limit: z.number(),
  offset: z.number(),
  next: z.boolean(),
});

const optionalBoolean = z.boolean().nullish().transform((value) => value ?? undefined);
const optionalNumber = z.number().nullish().transform((value) => value ?? undefined);
const optionalString = z.string().nullish().transform((value) => value ?? undefined);

function pageSchema<T extends z.ZodTypeAny>(item: T): z.ZodObject<{
  paging: typeof pagingSchema;
  content: z.ZodArray<T>;
}> {
  return z.object({ paging: pagingSchema, content: z.array(item) });
}

const projectSchema = z.object({
  id: z.string(),
  title: z.string(),
  deleted: optionalBoolean,
}).passthrough();

const boardSchema = z.object({
  id: z.string(),
  title: z.string(),
  projectId: z.string(),
  deleted: optionalBoolean,
}).passthrough();

const columnSchema = z.object({
  id: z.string(),
  title: z.string(),
  boardId: z.string(),
  color: optionalNumber,
  deleted: optionalBoolean,
}).passthrough();

const userSchema = z.object({
  id: z.string(),
  realName: z.string(),
  email: z.string(),
  status: z.string(),
}).passthrough();

const stickerStateSchema = z.object({
  id: z.string(),
  name: z.string(),
  color: z.string().optional(),
}).passthrough();

const stickerSchema = z.object({
  id: z.string(),
  name: z.string(),
  deleted: optionalBoolean,
  states: z.array(stickerStateSchema).nullish().transform((value) => value ?? []),
}).passthrough();

const checklistSchema = z.object({
  title: z.string(),
  items: z.array(z.object({ title: z.string(), isCompleted: z.boolean() })).default([]),
});

const taskSchema = z.object({
  id: z.string(),
  title: z.string(),
  timestamp: z.number(),
  columnId: optionalString,
  description: optionalString,
  archived: optionalBoolean,
  archivedTimestamp: optionalNumber,
  completed: optionalBoolean,
  completedTimestamp: optionalNumber,
  deleted: optionalBoolean,
  subtasks: z.array(z.string()).nullish().transform((value) => value ?? undefined),
  assigned: z.array(z.string()).nullish().transform((value) => value ?? undefined),
  createdBy: optionalString,
  deadline: z.object({
    deadline: z.number(),
    startDate: optionalNumber,
    withTime: optionalBoolean,
  }).passthrough().nullish().transform((value) => value ?? undefined),
  timeTracking: z.object({ plan: z.number(), work: z.number() }).nullish().transform((value) => value ?? undefined),
  checklists: z.array(checklistSchema).nullish().transform((value) => value ?? undefined),
  stickers: z.record(z.string(), z.string()).nullish().transform((value) => value ?? undefined),
  color: optionalString,
  idTaskCommon: optionalString,
  idTaskProject: optionalString,
  stopwatch: z.object({ running: z.boolean(), seconds: z.number(), atMoment: z.number() }).nullish().transform((value) => value ?? undefined),
  timer: z.object({ running: z.boolean(), seconds: z.number(), since: z.number() }).nullish().transform((value) => value ?? undefined),
}).passthrough();

export abstract class YouGileWorkspaceGateway {
  public abstract listProjects(limit: number, offset: number): Promise<Page<WorkspaceProject>>;
  public abstract getProject(id: string): Promise<WorkspaceProject>;
  public abstract listBoards(projectId: string, limit: number, offset: number): Promise<Page<WorkspaceBoard>>;
  public abstract getBoard(id: string): Promise<WorkspaceBoard>;
  public abstract listColumns(boardId: string, limit: number, offset: number): Promise<Page<WorkspaceColumn>>;
  public abstract getColumn(id: string): Promise<WorkspaceColumn>;
  public abstract listTasks(columnId: string, limit: number, offset: number): Promise<Page<WorkspaceTask>>;
  public abstract getTask(id: string): Promise<WorkspaceTask>;
  public abstract listUsers(projectId: string, limit: number, offset: number): Promise<Page<WorkspaceUser>>;
  public abstract listStickers(boardId: string, type: 'string' | 'sprint', limit: number, offset: number): Promise<Page<WorkspaceSticker>>;
}

@Injectable()
export class YouGileRestWorkspaceGateway extends YouGileWorkspaceGateway {
  public constructor(
    @Inject(HttpClient) private readonly http: HttpClient,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) { super(); }

  public listProjects(limit: number, offset: number): Promise<Page<WorkspaceProject>> {
    return this.getPage('/projects', { limit, offset }, projectSchema);
  }

  public getProject(id: string): Promise<WorkspaceProject> {
    return this.getOne<WorkspaceProject>(`/projects/${encodeURIComponent(id)}`, projectSchema);
  }

  public listBoards(projectId: string, limit: number, offset: number): Promise<Page<WorkspaceBoard>> {
    return this.getPage('/boards', { projectId, limit, offset }, boardSchema);
  }

  public getBoard(id: string): Promise<WorkspaceBoard> {
    return this.getOne<WorkspaceBoard>(`/boards/${encodeURIComponent(id)}`, boardSchema);
  }

  public listColumns(boardId: string, limit: number, offset: number): Promise<Page<WorkspaceColumn>> {
    return this.getPage('/columns', { boardId, limit, offset }, columnSchema);
  }

  public getColumn(id: string): Promise<WorkspaceColumn> {
    return this.getOne<WorkspaceColumn>(`/columns/${encodeURIComponent(id)}`, columnSchema);
  }

  public listTasks(columnId: string, limit: number, offset: number): Promise<Page<WorkspaceTask>> {
    return this.getPage('/task-list', { columnId, limit, offset }, taskSchema);
  }

  public getTask(id: string): Promise<WorkspaceTask> {
    return this.getOne<WorkspaceTask>(`/tasks/${encodeURIComponent(id)}`, taskSchema);
  }

  public listUsers(projectId: string, limit: number, offset: number): Promise<Page<WorkspaceUser>> {
    return this.getPage('/users', { projectId, limit, offset }, userSchema);
  }

  public listStickers(boardId: string, type: 'string' | 'sprint', limit: number, offset: number): Promise<Page<WorkspaceSticker>> {
    const path = type === 'string' ? '/string-stickers' : '/sprint-stickers';
    return this.getPage(path, { boardId, limit, offset }, stickerSchema, type);
  }

  private async getOne<T>(path: string, schema: z.ZodTypeAny): Promise<T> {
    const response = await this.http.request<unknown>({ method: 'GET', url: this.url(path), headers: this.headers });
    return schema.parse(response) as T;
  }

  private async getPage<T>(
    path: string,
    parameters: Readonly<Record<string, string | number>>,
    itemSchema: z.ZodTypeAny,
    stickerType?: 'string' | 'sprint',
  ): Promise<Page<T>> {
    const search = new URLSearchParams(Object.entries(parameters).map(([key, value]): [string, string] => [key, String(value)]));
    const response = await this.http.request<unknown>({ method: 'GET', url: `${this.url(path)}?${search.toString()}`, headers: this.headers });
    const parsed = pageSchema(itemSchema).parse(response) as Page<T>;
    if (!stickerType) return parsed;
    return { ...parsed, content: parsed.content.map((item) => ({ ...(item as object), type: stickerType }) as T) };
  }

  private url(path: string): string {
    return `${this.config.yougile.apiBaseUrl}${path}`;
  }

  private get headers(): Readonly<Record<string, string>> {
    return { Authorization: `Bearer ${this.config.yougile.apiToken}` };
  }
}
