export type Page<T> = Readonly<{
  paging: { count: number; limit: number; offset: number; next: boolean };
  content: readonly T[];
}>;

export type WorkspaceProject = Readonly<{
  id: string;
  title: string;
  deleted?: boolean;
}>;

export type WorkspaceBoard = Readonly<{
  id: string;
  title: string;
  projectId: string;
  deleted?: boolean;
}>;

export type WorkspaceColumn = Readonly<{
  id: string;
  title: string;
  boardId: string;
  color?: number;
  deleted?: boolean;
}>;

export type WorkspaceUser = Readonly<{
  id: string;
  realName: string;
  email: string;
  status: string;
}>;

export type WorkspaceStickerState = Readonly<{
  id: string;
  name: string;
  color?: string;
}>;

export type WorkspaceSticker = Readonly<{
  id: string;
  name: string;
  type: 'string' | 'sprint';
  states: readonly WorkspaceStickerState[];
  deleted?: boolean;
}>;

export type WorkspaceChecklist = Readonly<{
  title: string;
  items: readonly Readonly<{ title: string; isCompleted: boolean }>[];
}>;

export type WorkspaceTask = Readonly<{
  id: string;
  title: string;
  timestamp: number;
  columnId?: string;
  description?: string;
  archived?: boolean;
  archivedTimestamp?: number;
  completed?: boolean;
  completedTimestamp?: number;
  deleted?: boolean;
  subtasks?: readonly string[];
  assigned?: readonly string[];
  createdBy?: string;
  deadline?: { deadline: number; startDate?: number; withTime?: boolean };
  timeTracking?: { plan: number; work: number };
  checklists?: readonly WorkspaceChecklist[];
  stickers?: Readonly<Record<string, string>>;
  color?: string;
  idTaskCommon?: string;
  idTaskProject?: string;
  stopwatch?: { running: boolean; seconds: number; atMoment: number };
  timer?: { running: boolean; seconds: number; since: number };
}>;

export type UiStickerValue = Readonly<{
  id: string;
  title: string;
  value: string;
  label: string;
  color: string | null;
}>;

export type UiTask = Readonly<{
  id: string;
  title: string;
  description: string | null;
  columnId: string | null;
  completed: boolean;
  archived: boolean;
  deleted: boolean;
  assigned: readonly string[];
  deadline: { deadline: number; startDate: number | null; withTime: boolean } | null;
  stickers: readonly UiStickerValue[];
  idTaskCommon: string | null;
  idTaskProject: string | null;
  createdAt: number;
  completedAt: number | null;
  archivedAt: number | null;
  color: string | null;
  gitlab: { projectId: number; issueIid: number } | null;
}>;

export type BoardSnapshot = Readonly<{
  version: 'v1';
  generatedAt: string;
  timezone: string;
  project: { id: string; title: string };
  board: { id: string; title: string };
  columns: readonly Readonly<{ id: string; title: string; position: number; color: number | null }>[];
  tasks: { items: readonly UiTask[]; nextCursor: string | null; total: number };
  users: readonly Readonly<{ id: string; displayName: string; avatarUrl: null }>[];
  stickers: readonly Readonly<{
    id: string;
    title: string;
    type: 'string' | 'sprint';
    states: readonly WorkspaceStickerState[];
  }>[];
  aggregates: {
    scope: 'loadedPage';
    total: number;
    active: number;
    completed: number;
    overdue: number;
    unassigned: number;
    withoutDates: number;
    byColumn: Readonly<Record<string, number>>;
    byAssignee: Readonly<Record<string, number>>;
  };
}>;

export type UiTaskDetails = Readonly<{
  task: UiTask;
  project: { id: string; title: string };
  board: { id: string; title: string };
  column: { id: string; title: string } | null;
  checklists: readonly WorkspaceChecklist[];
  subtasks: readonly string[];
  timeTracking: { plan: number; work: number } | null;
  stopwatch: { running: boolean; seconds: number; atMoment: number } | null;
  timer: { running: boolean; seconds: number; since: number } | null;
  gitlabWebUrl: string | null;
}>;
