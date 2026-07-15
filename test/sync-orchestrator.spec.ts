import { describe, expect, it } from 'vitest';
import { GitLabGateway } from '../src/gitlab/gitlab.gateway.js';
import type { CreateGitLabIssue, GitLabIssue, UpdateGitLabIssue } from '../src/gitlab/gitlab.types.js';
import { KeyedMutex } from '../src/sync/keyed-mutex.js';
import { SyncOrchestrator } from '../src/sync/sync-orchestrator.service.js';
import { YouGileGateway } from '../src/yougile/yougile.gateway.js';
import type { CreateYouGileTask, UpdateYouGileTask, YouGileTask } from '../src/yougile/yougile.types.js';
import { COLUMN_ID, STICKER_ID, TASK_ID, testConfig } from './fixtures/config.js';

describe('SyncOrchestrator', () => {
  it('creates one GitLab issue for repeated YouGile delivery and stops the loop by hash', async () => {
    const yougile = new FakeYouGile({ id: TASK_ID, title: 'Task', description: 'Body', columnId: COLUMN_ID, completed: false, stickers: {} });
    const gitlab = new FakeGitLab();
    const service = new SyncOrchestrator(gitlab, yougile, new KeyedMutex(), testConfig());

    expect((await service.syncFromYouGile(TASK_ID)).result).toBe('created');
    expect((await service.syncFromYouGile(TASK_ID)).result).toBe('ignored_already_applied');
    expect(gitlab.createCalls).toBe(1);
    expect(yougile.task.stickers?.[STICKER_ID]).toContain('"gitlabIssueIid":7');
  });

  it('creates one YouGile task for repeated GitLab delivery and stops the reverse loop', async () => {
    const gitlab = new FakeGitLab({
      id: 99,
      iid: 8,
      project_id: 123,
      title: 'Issue',
      description: 'Body',
      state: 'opened',
      due_date: null,
      assignees: [],
    });
    const yougile = new FakeYouGile();
    const service = new SyncOrchestrator(gitlab, yougile, new KeyedMutex(), testConfig());

    expect((await service.syncFromGitLab(123, 8)).result).toBe('created');
    expect((await service.syncFromGitLab(123, 8)).result).toBe('ignored_already_applied');
    expect(yougile.createCalls).toBe(1);
    expect(gitlab.issue?.description ?? '').toContain(`"yougileTaskId":"${TASK_ID}"`);
  });
});

class FakeGitLab extends GitLabGateway {
  public createCalls = 0;
  public issue: GitLabIssue | null;

  public constructor(issue: GitLabIssue | null = null) {
    super();
    this.issue = issue;
  }

  public async getIssue(): Promise<GitLabIssue> {
    if (!this.issue) throw new Error('Issue not found');
    return this.issue;
  }

  public async searchIssuesByDescription(_projectId: number, query: string): Promise<readonly GitLabIssue[]> {
    const issue = this.issue;
    return issue?.description?.includes(query) ? [issue] : [];
  }

  public async createIssue(projectId: number, input: CreateGitLabIssue): Promise<GitLabIssue> {
    this.createCalls += 1;
    this.issue = { id: 70, iid: 7, project_id: projectId, title: input.title, description: input.description, state: 'opened', due_date: input.due_date ?? null, assignees: (input.assignee_ids ?? []).map((id) => ({ id })) };
    return this.issue;
  }

  public async updateIssue(_projectId: number, _issueIid: number, input: UpdateGitLabIssue): Promise<GitLabIssue> {
    if (!this.issue) throw new Error('Issue not found');
    this.issue = {
      ...this.issue,
      ...(input.title === undefined ? {} : { title: input.title }),
      ...(input.description === undefined ? {} : { description: input.description }),
      ...(input.due_date === undefined ? {} : { due_date: input.due_date }),
      ...(input.assignee_ids === undefined ? {} : { assignees: input.assignee_ids.map((id) => ({ id })) }),
      ...(input.state_event === undefined ? {} : { state: input.state_event === 'close' ? 'closed' : 'opened' }),
    };
    return this.issue;
  }
}

class FakeYouGile extends YouGileGateway {
  public createCalls = 0;
  public task: YouGileTask;

  public constructor(task: YouGileTask = { id: TASK_ID, title: 'unset', columnId: COLUMN_ID, completed: false, stickers: {} }) {
    super();
    this.task = task;
  }

  public async getTask(): Promise<YouGileTask> {
    return this.task;
  }

  public async createTask(input: CreateYouGileTask): Promise<{ id: string }> {
    this.createCalls += 1;
    this.task = {
      id: TASK_ID,
      title: input.title,
      columnId: input.columnId,
      completed: input.completed,
      stickers: input.stickers,
      ...(input.description === undefined ? {} : { description: input.description }),
      ...(input.assigned === undefined ? {} : { assigned: input.assigned }),
      ...(input.deadline === undefined ? {} : { deadline: input.deadline }),
    };
    return { id: TASK_ID };
  }

  public async updateTask(_id: string, input: UpdateYouGileTask): Promise<void> {
    this.task = {
      ...this.task,
      ...input,
      stickers: { ...this.task.stickers, ...input.stickers },
    };
  }
}
