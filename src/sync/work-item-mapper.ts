import { DateTime } from 'luxon';
import type { AppConfig } from '../config/app-config.js';
import type { GitLabIssue } from '../gitlab/gitlab.types.js';
import type { YouGileTask } from '../yougile/yougile.types.js';
import { canonicalizeWorkItem, type CanonicalWorkItem } from './canonical-work-item.js';
import { splitGitLabDescription } from './link-metadata.js';

export function fromYouGile(task: YouGileTask, config: AppConfig): CanonicalWorkItem {
  const dueDate = task.deadline?.deleted || task.deadline?.deadline === undefined
    ? null
    : DateTime.fromMillis(task.deadline.deadline, { zone: config.sync.timezone }).toISODate();
  return canonicalizeWorkItem({
    title: task.title,
    description: task.description ?? null,
    status: task.completed ? 'closed' : 'open',
    dueDate,
    assigneeKeys: (task.assigned ?? []).filter((id) => config.sync.userMapping[id] !== undefined),
  });
}

export function fromGitLab(issue: GitLabIssue, config: AppConfig): CanonicalWorkItem {
  const reverseMapping = new Map(Object.entries(config.sync.userMapping).map(([yougileId, gitlabId]) => [gitlabId, yougileId]));
  return canonicalizeWorkItem({
    title: issue.title,
    description: splitGitLabDescription(issue.description).userDescription,
    status: issue.state === 'closed' ? 'closed' : 'open',
    dueDate: issue.due_date,
    assigneeKeys: issue.assignees.map(({ id }) => reverseMapping.get(id)).filter((id): id is string => id !== undefined),
  });
}

export function dueDateToYouGile(value: string | null, timezone: string): { deadline: number; withTime: false } | { deleted: true; deadline: number } {
  if (value === null) return { deleted: true, deadline: 0 };
  const parsed = DateTime.fromISO(value, { zone: timezone }).startOf('day');
  if (!parsed.isValid) throw new Error(`Invalid due date: ${value}`);
  return { deadline: parsed.toMillis(), withTime: false };
}

export function gitLabAssigneeIds(item: CanonicalWorkItem, config: AppConfig): readonly number[] {
  return item.assigneeKeys.map((key) => config.sync.userMapping[key]).filter((id): id is number => id !== undefined).sort((a, b) => a - b);
}
