export type YouGileDeadline = Readonly<{
  deadline: number;
  startDate?: number;
  withTime?: boolean;
  deleted?: boolean;
}>;

export type YouGileTask = Readonly<{
  id: string;
  title: string;
  description?: string;
  columnId?: string;
  completed?: boolean;
  deleted?: boolean;
  assigned?: readonly string[];
  deadline?: YouGileDeadline;
  stickers?: Readonly<Record<string, string>>;
}>;

export type CreateYouGileTask = Readonly<{
  title: string;
  description?: string;
  columnId: string;
  completed: boolean;
  assigned?: readonly string[];
  deadline?: YouGileDeadline;
  stickers: Readonly<Record<string, string>>;
  idempotencyKey: string;
}>;

export type UpdateYouGileTask = Readonly<{
  title?: string;
  description?: string;
  completed?: boolean;
  assigned?: readonly string[];
  deadline?: YouGileDeadline;
  stickers?: Readonly<Record<string, string>>;
}>;
