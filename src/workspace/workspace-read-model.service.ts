import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../config/app-config.js';
import { GitLabGateway } from '../gitlab/gitlab.gateway.js';
import { LinkConflictError, parseYouGileLink } from '../sync/link-metadata.js';
import { YouGileWorkspaceGateway } from './yougile-workspace.gateway.js';
import type {
  BoardSnapshot,
  Page,
  UiTask,
  UiTaskDetails,
  WorkspaceBoard,
  WorkspaceProject,
  WorkspaceSticker,
  WorkspaceTask,
  WorkspaceUser,
} from './workspace.types.js';

type SnapshotCursor = Readonly<{ columnIndex: number; offset: number }>;

@Injectable()
export class WorkspaceReadModel {
  private readonly cache = new Map<string, { expiresAt: number; value: unknown }>();

  public constructor(
    @Inject(YouGileWorkspaceGateway) private readonly yougile: YouGileWorkspaceGateway,
    @Inject(GitLabGateway) private readonly gitlab: GitLabGateway,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  public listProjects(): Promise<readonly WorkspaceProject[]> {
    return this.cached('projects', () => this.collect((limit, offset) => this.yougile.listProjects(limit, offset)));
  }

  public async listBoards(projectId: string): Promise<readonly WorkspaceBoard[]> {
    await this.yougile.getProject(projectId);
    return this.cached(`boards:${projectId}`, () => this.collect((limit, offset) => this.yougile.listBoards(projectId, limit, offset)));
  }

  public getBoardSnapshot(boardId: string, limit: number, encodedCursor?: string): Promise<BoardSnapshot> {
    const cursor = decodeCursor(encodedCursor);
    const normalizedLimit = Math.min(Math.max(limit, 1), this.config.ui.maxPageSize);
    const cacheKey = `snapshot:${boardId}:${normalizedLimit}:${encodedCursor ?? ''}`;
    return this.cached(cacheKey, () => this.buildBoardSnapshot(boardId, normalizedLimit, cursor));
  }

  public async getTaskDetails(taskId: string): Promise<UiTaskDetails> {
    const rawTask = await this.yougile.getTask(taskId);
    if (!rawTask.columnId) throw new NotFoundException();
    const column = await this.yougile.getColumn(rawTask.columnId);
    const board = await this.yougile.getBoard(column.boardId);
    const [project, stickers] = await Promise.all([
      this.yougile.getProject(board.projectId),
      this.getStickers(board.id),
    ]);
    const task = this.mapTask(rawTask, stickers);
    let gitlabWebUrl: string | null = null;
    if (task.gitlab) {
      try {
        const issue = await this.gitlab.getIssue(task.gitlab.projectId, task.gitlab.issueIid);
        gitlabWebUrl = issue.web_url ?? null;
      } catch {
        gitlabWebUrl = null;
      }
    }
    return {
      task,
      project: { id: project.id, title: project.title },
      board: { id: board.id, title: board.title },
      column: { id: column.id, title: column.title },
      checklists: rawTask.checklists ?? [],
      subtasks: rawTask.subtasks ?? [],
      timeTracking: rawTask.timeTracking ?? null,
      stopwatch: rawTask.stopwatch ?? null,
      timer: rawTask.timer ?? null,
      gitlabWebUrl,
    };
  }

  private async buildBoardSnapshot(boardId: string, limit: number, cursor: SnapshotCursor): Promise<BoardSnapshot> {
    const board = await this.yougile.getBoard(boardId);
    const [project, columns, users, stickers] = await Promise.all([
      this.yougile.getProject(board.projectId),
      this.collect((pageLimit, offset) => this.yougile.listColumns(board.id, pageLimit, offset)),
      this.collect((pageLimit, offset) => this.yougile.listUsers(board.projectId, pageLimit, offset)),
      this.getStickers(board.id),
    ]);

    const tasks: WorkspaceTask[] = [];
    let nextCursor: SnapshotCursor | null = null;
    for (let columnIndex = cursor.columnIndex; columnIndex < columns.length && tasks.length < limit; columnIndex += 1) {
      const column = columns[columnIndex];
      if (!column) continue;
      const offset = columnIndex === cursor.columnIndex ? cursor.offset : 0;
      const page = await this.yougile.listTasks(column.id, limit - tasks.length, offset);
      tasks.push(...page.content);
      if (page.paging.next) {
        nextCursor = { columnIndex, offset: offset + page.content.length };
        break;
      }
      if (columnIndex + 1 < columns.length && tasks.length >= limit) {
        nextCursor = { columnIndex: columnIndex + 1, offset: 0 };
      }
    }

    const items = tasks.map((task) => this.mapTask(task, stickers));
    return {
      version: 'v1',
      generatedAt: new Date().toISOString(),
      timezone: this.config.sync.timezone,
      project: { id: project.id, title: project.title },
      board: { id: board.id, title: board.title },
      columns: columns.map((column, position) => ({
        id: column.id,
        title: column.title,
        position,
        color: column.color ?? null,
      })),
      tasks: { items, nextCursor: nextCursor ? encodeCursor(nextCursor) : null, total: items.length },
      users: users.map((user) => ({ id: user.id, displayName: displayName(user), avatarUrl: null })),
      stickers: stickers.map((sticker) => ({ id: sticker.id, title: sticker.name, type: sticker.type, states: sticker.states })),
      aggregates: buildAggregates(items),
    };
  }

  private async getStickers(boardId: string): Promise<readonly WorkspaceSticker[]> {
    return this.cached(`stickers:${boardId}`, async () => {
      const [strings, sprints] = await Promise.all([
        this.collect((limit, offset) => this.yougile.listStickers(boardId, 'string', limit, offset)),
        this.collect((limit, offset) => this.yougile.listStickers(boardId, 'sprint', limit, offset)),
      ]);
      return [...strings, ...sprints];
    });
  }

  private mapTask(task: WorkspaceTask, stickerDefinitions: readonly WorkspaceSticker[]): UiTask {
    const definitions = new Map(stickerDefinitions.map((sticker) => [sticker.id, sticker]));
    const stickers = Object.entries(task.stickers ?? {})
      .filter(([id]) => id !== this.config.yougile.linkStickerId)
      .map(([id, value]) => {
        const definition = definitions.get(id);
        const state = definition?.states.find((candidate) => candidate.id === value);
        return {
          id,
          title: definition?.name ?? id,
          value,
          label: state?.name ?? value,
          color: state?.color ?? null,
        };
      });
    const link = safeParseLink(task.stickers?.[this.config.yougile.linkStickerId]);
    return {
      id: task.id,
      title: task.title,
      description: task.description ?? null,
      columnId: task.columnId ?? null,
      completed: task.completed ?? false,
      archived: task.archived ?? false,
      deleted: task.deleted ?? false,
      assigned: task.assigned ?? [],
      deadline: task.deadline ? {
        deadline: task.deadline.deadline,
        startDate: task.deadline.startDate ?? null,
        withTime: task.deadline.withTime ?? false,
      } : null,
      stickers,
      idTaskCommon: task.idTaskCommon ?? null,
      idTaskProject: task.idTaskProject ?? null,
      createdAt: task.timestamp,
      completedAt: task.completedTimestamp ?? null,
      archivedAt: task.archivedTimestamp ?? null,
      color: task.color ?? null,
      gitlab: link ? { projectId: Number(link.gitlabProjectId), issueIid: link.gitlabIssueIid } : null,
    };
  }

  private async collect<T>(fetchPage: (limit: number, offset: number) => Promise<Page<T>>): Promise<readonly T[]> {
    const result: T[] = [];
    let offset = 0;
    for (let pageNumber = 0; pageNumber < 100; pageNumber += 1) {
      const page = await fetchPage(1000, offset);
      result.push(...page.content);
      if (!page.paging.next || page.content.length === 0) return result;
      offset += page.content.length;
    }
    return result;
  }

  private async cached<T>(key: string, load: () => Promise<T>): Promise<T> {
    const current = this.cache.get(key);
    if (current && current.expiresAt > Date.now()) return current.value as T;
    const value = await load();
    this.cache.set(key, { expiresAt: Date.now() + this.config.ui.cacheTtlSeconds * 1000, value });
    return value;
  }
}

function displayName(user: WorkspaceUser): string {
  return user.realName.trim() || user.email;
}

function buildAggregates(items: readonly UiTask[]): BoardSnapshot['aggregates'] {
  const now = Date.now();
  const byColumn: Record<string, number> = {};
  const byAssignee: Record<string, number> = {};
  for (const task of items) {
    if (task.columnId) byColumn[task.columnId] = (byColumn[task.columnId] ?? 0) + 1;
    for (const assignee of task.assigned) byAssignee[assignee] = (byAssignee[assignee] ?? 0) + 1;
  }
  return {
    scope: 'loadedPage',
    total: items.length,
    active: items.filter((task) => !task.completed).length,
    completed: items.filter((task) => task.completed).length,
    overdue: items.filter((task) => !task.completed && task.deadline && task.deadline.deadline < now).length,
    unassigned: items.filter((task) => task.assigned.length === 0).length,
    withoutDates: items.filter((task) => !task.deadline).length,
    byColumn,
    byAssignee,
  };
}

function safeParseLink(value: string | undefined): ReturnType<typeof parseYouGileLink> {
  try {
    return parseYouGileLink(value);
  } catch (error) {
    if (error instanceof LinkConflictError) return null;
    throw error;
  }
}

function encodeCursor(cursor: SnapshotCursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

function decodeCursor(encoded: string | undefined): SnapshotCursor {
  if (!encoded) return { columnIndex: 0, offset: 0 };
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as Partial<SnapshotCursor>;
    if (!Number.isInteger(parsed.columnIndex) || !Number.isInteger(parsed.offset) || (parsed.columnIndex ?? -1) < 0 || (parsed.offset ?? -1) < 0) {
      throw new Error('invalid cursor');
    }
    return { columnIndex: parsed.columnIndex as number, offset: parsed.offset as number };
  } catch {
    throw new NotFoundException();
  }
}
