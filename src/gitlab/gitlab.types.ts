export type GitLabAssignee = Readonly<{ id: number }>;

export type GitLabIssue = Readonly<{
  id: number;
  iid: number;
  project_id: number;
  title: string;
  description: string | null;
  state: 'opened' | 'closed';
  due_date: string | null;
  assignees: readonly GitLabAssignee[];
  web_url?: string;
}>;

export type CreateGitLabIssue = Readonly<{
  title: string;
  description: string;
  due_date?: string;
  assignee_ids?: readonly number[];
}>;

export type UpdateGitLabIssue = Readonly<{
  title?: string;
  description?: string;
  due_date?: string | null;
  assignee_ids?: readonly number[];
  state_event?: 'close' | 'reopen';
}>;
