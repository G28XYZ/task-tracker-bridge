export type Project = { id: string; title: string };
export type Board = { id: string; title: string; projectId: string };
export type User = { id: string; displayName: string; avatarUrl: null };
export type StickerValue = { id: string; title: string; value: string; label: string; color: string | null };
export type Task = {
  id: string;
  title: string;
  description: string | null;
  columnId: string | null;
  completed: boolean;
  archived: boolean;
  deleted: boolean;
  assigned: string[];
  deadline: { deadline: number; startDate: number | null; withTime: boolean } | null;
  stickers: StickerValue[];
  idTaskCommon: string | null;
  idTaskProject: string | null;
  createdAt: number;
  completedAt: number | null;
  archivedAt: number | null;
  color: string | null;
  gitlab: { projectId: number; issueIid: number } | null;
};
export type Snapshot = {
  version: 'v1';
  generatedAt: string;
  timezone: string;
  project: Project;
  board: Board;
  columns: { id: string; title: string; position: number; color: number | null }[];
  tasks: { items: Task[]; nextCursor: string | null; total: number };
  users: User[];
  stickers: { id: string; title: string; type: string }[];
  aggregates: {
    scope: 'loadedPage';
    total: number;
    active: number;
    completed: number;
    overdue: number;
    unassigned: number;
    withoutDates: number;
    byColumn: Record<string, number>;
    byAssignee: Record<string, number>;
  };
};
export type TaskDetails = {
  task: Task;
  project: Project;
  board: Board;
  column: { id: string; title: string } | null;
  checklists: { title: string; items: { title: string; isCompleted: boolean }[] }[];
  subtasks: string[];
  timeTracking: { plan: number; work: number } | null;
  stopwatch: { running: boolean; seconds: number; atMoment: number } | null;
  timer: { running: boolean; seconds: number; since: number } | null;
  gitlabWebUrl: string | null;
};

export async function api<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, { signal, headers: { Accept: 'application/json' } });
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { code?: string };
    const messages: Record<string, string> = {
      upstream_auth_failed: 'YouGile отклонил API-токен',
      upstream_not_found: 'Ресурс YouGile не найден',
      upstream_rate_limited: 'Лимит запросов YouGile исчерпан',
      upstream_unreachable: 'Не удалось подключиться к YouGile',
    };
    const message = body.code ? messages[body.code] : undefined;
    const error = new Error(message ?? (response.status === 401 ? 'Нужна авторизация' : response.status === 503 ? 'YouGile временно недоступен' : `Ошибка запроса (${response.status})`));
    Object.assign(error, { status: response.status });
    throw error;
  }
  return response.json() as Promise<T>;
}
