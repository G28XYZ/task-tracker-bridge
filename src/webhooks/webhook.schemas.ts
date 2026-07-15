import { z } from 'zod';

export const gitlabWebhookSchema = z.object({
  object_kind: z.literal('issue'),
  project: z.object({ id: z.number().int().positive() }).passthrough(),
  object_attributes: z.object({
    id: z.number().int().positive(),
    iid: z.number().int().positive(),
    action: z.enum(['open', 'close', 'reopen', 'update']),
  }).passthrough(),
}).passthrough();

const taskId = z.string().uuid();
export const yougileWebhookSchema = z.union([
  z.object({ id: taskId }).passthrough(),
  z.object({ taskId }).passthrough(),
  z.object({ task: z.object({ id: taskId }).passthrough() }).passthrough(),
  z.object({ data: z.object({ id: taskId }).passthrough() }).passthrough(),
  z.object({ data: z.object({ taskId }).passthrough() }).passthrough(),
]);

export function getYouGileTaskId(payload: unknown): string {
  const parsed = yougileWebhookSchema.parse(payload);
  const flatId = (parsed as { id?: unknown }).id;
  if (typeof flatId === 'string') return flatId;
  const flatTaskId = (parsed as { taskId?: unknown }).taskId;
  if (typeof flatTaskId === 'string') return flatTaskId;
  const nestedTaskId = (parsed as { task?: { id?: unknown } }).task?.id;
  if (typeof nestedTaskId === 'string') return nestedTaskId;
  const data = (parsed as { data?: { id?: unknown; taskId?: unknown } }).data;
  if (typeof data?.id === 'string') return data.id;
  if (typeof data?.taskId === 'string') return data.taskId;
  throw new Error('Validated YouGile webhook does not contain a task ID');
}
