import { createHash } from 'node:crypto';
import { canonicalizeWorkItem, type CanonicalWorkItem } from './canonical-work-item.js';

export function hashWorkItem(item: CanonicalWorkItem): string {
  const canonical = canonicalizeWorkItem(item);
  const serialized = JSON.stringify({
    title: canonical.title,
    description: canonical.description,
    status: canonical.status,
    dueDate: canonical.dueDate,
    assigneeKeys: canonical.assigneeKeys,
  });
  return `sha256:${createHash('sha256').update(serialized).digest('base64url')}`;
}
