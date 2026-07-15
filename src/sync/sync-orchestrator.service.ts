import { Inject, Injectable, Logger } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../config/app-config.js';
import { GitLabGateway } from '../gitlab/gitlab.gateway.js';
import type { CreateGitLabIssue, GitLabIssue, UpdateGitLabIssue } from '../gitlab/gitlab.types.js';
import { YouGileGateway } from '../yougile/yougile.gateway.js';
import type { CreateYouGileTask, UpdateYouGileTask, YouGileTask } from '../yougile/yougile.types.js';
import { hashWorkItem } from './content-hash.js';
import { KeyedMutex } from './keyed-mutex.js';
import {
  LinkConflictError,
  parseYouGileLink,
  renderGitLabDescription,
  renderYouGileLink,
  splitGitLabDescription,
  type GitLabLink,
  type YouGileLink,
} from './link-metadata.js';
import type { SyncResult } from './sync.types.js';
import { dueDateToYouGile, fromGitLab, fromYouGile, gitLabAssigneeIds } from './work-item-mapper.js';

@Injectable()
export class SyncOrchestrator {
  private readonly logger = new Logger(SyncOrchestrator.name);

  public constructor(
    @Inject(GitLabGateway) private readonly gitlab: GitLabGateway,
    @Inject(YouGileGateway) private readonly yougile: YouGileGateway,
    @Inject(KeyedMutex) private readonly mutex: KeyedMutex,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  public async syncFromYouGile(taskId: string): Promise<SyncResult> {
    const initialTask = await this.yougile.getTask(taskId);
    const initialLink = parseYouGileLink(initialTask.stickers?.[this.config.yougile.linkStickerId]);
    const lockKeys = [
      `yougile:${taskId}`,
      ...(initialLink ? [`gitlab:${initialLink.gitlabProjectId}:${initialLink.gitlabIssueIid}`] : []),
    ];
    return this.mutex.runExclusive(lockKeys, async () => {
      const task = await this.yougile.getTask(taskId);
      if (!task.columnId || !this.config.yougile.allowedColumnIds.has(task.columnId) || task.deleted) {
        return { direction: 'yougile_to_gitlab', result: 'ignored_out_of_scope', sourceRef: `yougile:${taskId}` };
      }

      const source = fromYouGile(task, this.config);
      const sourceHash = hashWorkItem(source);
      const currentLink = parseYouGileLink(task.stickers?.[this.config.yougile.linkStickerId]);
      if (currentLink?.appliedHash === sourceHash) {
        return { direction: 'yougile_to_gitlab', result: 'ignored_already_applied', sourceRef: `yougile:${taskId}`, targetRef: `gitlab:${currentLink.gitlabProjectId}:${currentLink.gitlabIssueIid}` };
      }

      const located = currentLink
        ? { issue: await this.gitlab.getIssue(Number(currentLink.gitlabProjectId), currentLink.gitlabIssueIid), recovered: false }
        : await this.findGitLabIssue(taskId);

      let issue: GitLabIssue;
      let result: SyncResult['result'];
      if (!located) {
        issue = await this.createGitLabIssue(task, sourceHash);
        result = 'created';
      } else {
        issue = located.issue;
        this.assertGitLabBacklink(issue, taskId);
        const patch = this.gitLabPatch(issue, task);
        if (Object.keys(patch).length > 0) {
          issue = await this.gitlab.updateIssue(issue.project_id, issue.iid, patch);
          result = 'updated';
        } else {
          result = located.recovered ? 'linked' : 'updated';
        }
      }

      const nextLink: YouGileLink = { gitlabProjectId: String(issue.project_id), gitlabIssueIid: issue.iid, appliedHash: sourceHash };
      if (!currentLink || renderYouGileLink(currentLink) !== renderYouGileLink(nextLink)) {
        await this.yougile.updateTask(task.id, { stickers: { [this.config.yougile.linkStickerId]: renderYouGileLink(nextLink) } });
      }
      this.logResult('yougile_to_gitlab', result, `yougile:${task.id}`, `gitlab:${issue.project_id}:${issue.iid}`);
      return { direction: 'yougile_to_gitlab', result, sourceRef: `yougile:${task.id}`, targetRef: `gitlab:${issue.project_id}:${issue.iid}` };
    });
  }

  public async syncFromGitLab(projectId: number, issueIid: number): Promise<SyncResult> {
    if (projectId !== this.config.gitlab.projectId) {
      return { direction: 'gitlab_to_yougile', result: 'ignored_out_of_scope', sourceRef: `gitlab:${projectId}:${issueIid}` };
    }
    const initialIssue = await this.gitlab.getIssue(projectId, issueIid);
    const initialLink = splitGitLabDescription(initialIssue.description).link;
    const lockKeys = [
      `gitlab:${projectId}:${issueIid}`,
      ...(initialLink ? [`yougile:${initialLink.yougileTaskId}`] : []),
    ];
    return this.mutex.runExclusive(lockKeys, async () => {
      let issue = await this.gitlab.getIssue(projectId, issueIid);
      const source = fromGitLab(issue, this.config);
      const sourceHash = hashWorkItem(source);
      const currentLink = splitGitLabDescription(issue.description).link;
      if (currentLink?.appliedHash === sourceHash) {
        return { direction: 'gitlab_to_yougile', result: 'ignored_already_applied', sourceRef: `gitlab:${projectId}:${issueIid}`, targetRef: `yougile:${currentLink.yougileTaskId}` };
      }

      let task: YouGileTask;
      let result: SyncResult['result'];
      if (!currentLink) {
        task = await this.createYouGileTask(issue);
        result = 'created';
      } else {
        task = await this.yougile.getTask(currentLink.yougileTaskId);
        this.assertYouGileBacklink(task, issue);
        const patch = this.youGilePatch(task, issue);
        if (Object.keys(patch).length > 0) {
          await this.yougile.updateTask(task.id, patch);
          task = await this.yougile.getTask(task.id);
          result = 'updated';
        } else {
          result = 'updated';
        }
      }

      const nextDescription = renderGitLabDescription(splitGitLabDescription(issue.description).userDescription, { yougileTaskId: task.id, appliedHash: sourceHash });
      if (issue.description !== nextDescription) {
        issue = await this.gitlab.updateIssue(issue.project_id, issue.iid, { description: nextDescription });
      }
      this.logResult('gitlab_to_yougile', result, `gitlab:${issue.project_id}:${issue.iid}`, `yougile:${task.id}`);
      return { direction: 'gitlab_to_yougile', result, sourceRef: `gitlab:${issue.project_id}:${issue.iid}`, targetRef: `yougile:${task.id}` };
    });
  }

  private async findGitLabIssue(taskId: string): Promise<{ issue: GitLabIssue; recovered: true } | null> {
    const candidates = await this.gitlab.searchIssuesByDescription(this.config.gitlab.projectId, taskId);
    const exact = candidates.filter((issue) => splitGitLabDescription(issue.description).link?.yougileTaskId === taskId);
    if (exact.length > 1) throw new LinkConflictError(`Multiple GitLab issues link to YouGile task ${taskId}`);
    return exact[0] ? { issue: exact[0], recovered: true } : null;
  }

  private async createGitLabIssue(task: YouGileTask, sourceHash: string): Promise<GitLabIssue> {
    const canonical = fromYouGile(task, this.config);
    const marker: GitLabLink = { yougileTaskId: task.id, appliedHash: hashWorkItem(canonical) };
    const input: CreateGitLabIssue = {
      title: canonical.title,
      description: renderGitLabDescription(canonical.description, marker),
      ...(canonical.dueDate ? { due_date: canonical.dueDate } : {}),
      ...(canonical.assigneeKeys.length > 0 ? { assignee_ids: gitLabAssigneeIds(canonical, this.config) } : {}),
    };
    try {
      return await this.gitlab.createIssue(this.config.gitlab.projectId, input);
    } catch (error) {
      const reconciled = await this.findGitLabIssue(task.id);
      if (reconciled) return reconciled.issue;
      throw error;
    }
  }

  private gitLabPatch(issue: GitLabIssue, task: YouGileTask): UpdateGitLabIssue {
    const desired = fromYouGile(task, this.config);
    const current = fromGitLab(issue, this.config);
    const currentMarker = splitGitLabDescription(issue.description).link;
    if (currentMarker && currentMarker.yougileTaskId !== task.id) throw new LinkConflictError('GitLab issue points to a different YouGile task');
    const desiredMarker: GitLabLink = { yougileTaskId: task.id, appliedHash: hashWorkItem(desired) };
    const desiredDescription = renderGitLabDescription(desired.description, desiredMarker);
    return {
      ...(current.title !== desired.title ? { title: desired.title } : {}),
      ...(issue.description !== desiredDescription ? { description: desiredDescription } : {}),
      ...(current.dueDate !== desired.dueDate ? { due_date: desired.dueDate } : {}),
      ...(current.status !== desired.status ? { state_event: desired.status === 'closed' ? 'close' : 'reopen' } : {}),
      ...(!sameStrings(current.assigneeKeys, desired.assigneeKeys) ? { assignee_ids: this.mergeGitLabAssignees(issue, desired.assigneeKeys) } : {}),
    };
  }

  private async createYouGileTask(issue: GitLabIssue): Promise<YouGileTask> {
    const canonical = fromGitLab(issue, this.config);
    const link: YouGileLink = { gitlabProjectId: String(issue.project_id), gitlabIssueIid: issue.iid, appliedHash: hashWorkItem(canonical) };
    const input: CreateYouGileTask = {
      title: canonical.title,
      ...(canonical.description ? { description: canonical.description } : {}),
      columnId: this.config.yougile.defaultColumnId,
      completed: canonical.status === 'closed',
      ...(canonical.dueDate ? { deadline: dueDateToYouGile(canonical.dueDate, this.config.sync.timezone) } : {}),
      ...(canonical.assigneeKeys.length > 0 ? { assigned: canonical.assigneeKeys } : {}),
      stickers: { [this.config.yougile.linkStickerId]: renderYouGileLink(link) },
      idempotencyKey: `ttb:gitlab:${issue.project_id}:${issue.id}`,
    };
    const created = await this.yougile.createTask(input);
    return this.yougile.getTask(created.id);
  }

  private youGilePatch(task: YouGileTask, issue: GitLabIssue): UpdateYouGileTask {
    const desired = fromGitLab(issue, this.config);
    const current = fromYouGile(task, this.config);
    const currentLink = parseYouGileLink(task.stickers?.[this.config.yougile.linkStickerId]);
    const desiredLink: YouGileLink = { gitlabProjectId: String(issue.project_id), gitlabIssueIid: issue.iid, appliedHash: hashWorkItem(desired) };
    return {
      ...(current.title !== desired.title ? { title: desired.title } : {}),
      ...(current.description !== desired.description ? { description: desired.description ?? '' } : {}),
      ...(current.status !== desired.status ? { completed: desired.status === 'closed' } : {}),
      ...(current.dueDate !== desired.dueDate ? { deadline: dueDateToYouGile(desired.dueDate, this.config.sync.timezone) } : {}),
      ...(!sameStrings(current.assigneeKeys, desired.assigneeKeys) ? { assigned: this.mergeYouGileAssignees(task, desired.assigneeKeys) } : {}),
      ...(!currentLink || renderYouGileLink(currentLink) !== renderYouGileLink(desiredLink) ? { stickers: { [this.config.yougile.linkStickerId]: renderYouGileLink(desiredLink) } } : {}),
    };
  }

  private assertGitLabBacklink(issue: GitLabIssue, taskId: string): void {
    const link = splitGitLabDescription(issue.description).link;
    if (link && link.yougileTaskId !== taskId) throw new LinkConflictError('GitLab issue points to a different YouGile task');
  }

  private assertYouGileBacklink(task: YouGileTask, issue: GitLabIssue): void {
    const link = parseYouGileLink(task.stickers?.[this.config.yougile.linkStickerId]);
    if (link && (link.gitlabProjectId !== String(issue.project_id) || link.gitlabIssueIid !== issue.iid)) {
      throw new LinkConflictError('YouGile task points to a different GitLab issue');
    }
  }

  private mergeGitLabAssignees(issue: GitLabIssue, desiredYouGileIds: readonly string[]): readonly number[] {
    const managedGitLabIds = new Set(Object.values(this.config.sync.userMapping));
    const unmanaged = issue.assignees.map(({ id }) => id).filter((id) => !managedGitLabIds.has(id));
    return [...new Set([...unmanaged, ...desiredYouGileIds.map((id) => this.config.sync.userMapping[id]).filter((id): id is number => id !== undefined)])].sort((a, b) => a - b);
  }

  private mergeYouGileAssignees(task: YouGileTask, desired: readonly string[]): readonly string[] {
    const managed = new Set(Object.keys(this.config.sync.userMapping));
    const unmanaged = (task.assigned ?? []).filter((id) => !managed.has(id));
    return [...new Set([...unmanaged, ...desired])].sort();
  }

  private logResult(direction: string, result: string, sourceRef: string, targetRef: string): void {
    this.logger.log({ event: 'sync_completed', direction, result, sourceRef, targetRef });
  }
}

function sameStrings(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}
