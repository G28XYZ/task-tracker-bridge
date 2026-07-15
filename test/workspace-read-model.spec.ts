import { describe, expect, it } from 'vitest';
import { GitLabGateway } from '../src/gitlab/gitlab.gateway.js';
import type { CreateGitLabIssue, GitLabIssue, UpdateGitLabIssue } from '../src/gitlab/gitlab.types.js';
import { YouGileWorkspaceGateway } from '../src/workspace/yougile-workspace.gateway.js';
import { WorkspaceReadModel } from '../src/workspace/workspace-read-model.service.js';
import type { Page, WorkspaceBoard, WorkspaceColumn, WorkspaceProject, WorkspaceSticker, WorkspaceTask, WorkspaceUser } from '../src/workspace/workspace.types.js';
import { testConfig } from './fixtures/config.js';

const PROJECT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const BOARD_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const COLUMN_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const USER_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const STICKER_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

describe('WorkspaceReadModel', () => {
  it('normalizes a board snapshot and calculates current-page aggregates', async () => {
    const gateway = new FakeWorkspaceGateway();
    const service = new WorkspaceReadModel(gateway, new FakeGitLab(), testConfig());

    const snapshot = await service.getBoardSnapshot(BOARD_ID, 200);

    expect(snapshot.project.title).toBe('Bridge project');
    expect(snapshot.columns.map(({ title }) => title)).toEqual(['In progress']);
    expect(snapshot.tasks.items[0]?.stickers[0]).toMatchObject({ title: 'Priority', label: 'High' });
    expect(snapshot.users).toEqual([{ id: USER_ID, displayName: 'Ada Lovelace', avatarUrl: null }]);
    expect(snapshot.aggregates).toMatchObject({ total: 1, active: 1, overdue: 1, unassigned: 0 });
  });

  it('returns an opaque cursor when a column has another task page', async () => {
    const gateway = new FakeWorkspaceGateway([
      gatewayTask('First'),
      gatewayTask('Second', '22222222-2222-4222-8222-222222222222'),
    ]);
    const service = new WorkspaceReadModel(gateway, new FakeGitLab(), testConfig());

    const first = await service.getBoardSnapshot(BOARD_ID, 1);
    const second = await service.getBoardSnapshot(BOARD_ID, 1, first.tasks.nextCursor ?? undefined);

    expect(first.tasks.items.map(({ title }) => title)).toEqual(['First']);
    expect(first.tasks.nextCursor).not.toBeNull();
    expect(second.tasks.items.map(({ title }) => title)).toEqual(['Second']);
  });
});

class FakeWorkspaceGateway extends YouGileWorkspaceGateway {
  public constructor(private readonly tasks: readonly WorkspaceTask[] = [gatewayTask('Important task')]) { super(); }

  public async listProjects(limit: number, offset: number): Promise<Page<WorkspaceProject>> {
    return page([{ id: PROJECT_ID, title: 'Bridge project' }], limit, offset);
  }

  public async getProject(): Promise<WorkspaceProject> {
    return { id: PROJECT_ID, title: 'Bridge project' };
  }

  public async listBoards(_projectId: string, limit: number, offset: number): Promise<Page<WorkspaceBoard>> {
    return page([{ id: BOARD_ID, title: 'Delivery', projectId: PROJECT_ID }], limit, offset);
  }

  public async getBoard(): Promise<WorkspaceBoard> {
    return { id: BOARD_ID, title: 'Delivery', projectId: PROJECT_ID };
  }

  public async listColumns(_boardId: string, limit: number, offset: number): Promise<Page<WorkspaceColumn>> {
    return page([{ id: COLUMN_ID, title: 'In progress', boardId: BOARD_ID, color: 5 }], limit, offset);
  }

  public async getColumn(): Promise<WorkspaceColumn> {
    return { id: COLUMN_ID, title: 'In progress', boardId: BOARD_ID, color: 5 };
  }

  public async listTasks(_columnId: string, limit: number, offset: number): Promise<Page<WorkspaceTask>> {
    return page(this.tasks, limit, offset);
  }

  public async getTask(): Promise<WorkspaceTask> {
    const task = this.tasks[0];
    if (!task) throw new Error('Task not found');
    return task;
  }

  public async listUsers(_projectId: string, limit: number, offset: number): Promise<Page<WorkspaceUser>> {
    return page([{ id: USER_ID, realName: 'Ada Lovelace', email: 'ada@example.test', status: 'online' }], limit, offset);
  }

  public async listStickers(_boardId: string, type: 'string' | 'sprint', limit: number, offset: number): Promise<Page<WorkspaceSticker>> {
    const stickers: readonly WorkspaceSticker[] = type === 'string'
      ? [{ id: STICKER_ID, name: 'Priority', type: 'string', states: [{ id: 'high', name: 'High', color: '#d44' }] }]
      : [];
    return page(stickers, limit, offset);
  }
}

class FakeGitLab extends GitLabGateway {
  public getIssue(): Promise<GitLabIssue> { throw new Error('not used'); }
  public searchIssuesByDescription(): Promise<readonly GitLabIssue[]> { throw new Error('not used'); }
  public createIssue(_projectId: number, _input: CreateGitLabIssue): Promise<GitLabIssue> { throw new Error('not used'); }
  public updateIssue(_projectId: number, _issueIid: number, _input: UpdateGitLabIssue): Promise<GitLabIssue> { throw new Error('not used'); }
}

function gatewayTask(title: string, id = '11111111-1111-4111-8111-111111111111'): WorkspaceTask {
  return {
    id,
    title,
    timestamp: Date.now() - 86_400_000,
    columnId: COLUMN_ID,
    completed: false,
    assigned: [USER_ID],
    deadline: { deadline: Date.now() - 3_600_000 },
    stickers: { [STICKER_ID]: 'high' },
  };
}

function page<T>(items: readonly T[], limit: number, offset: number): Page<T> {
  const content = items.slice(offset, offset + limit);
  return { paging: { count: content.length, limit, offset, next: offset + content.length < items.length }, content };
}
