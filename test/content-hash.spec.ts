import { describe, expect, it } from 'vitest';
import { hashWorkItem } from '../src/sync/content-hash.js';

describe('content hash', () => {
  it('normalizes line endings, ordering and duplicate assignees', () => {
    const common = { title: 'Task', status: 'open' as const, dueDate: null };
    expect(hashWorkItem({ ...common, description: 'a\r\nb', assigneeKeys: ['b', 'a', 'a'] }))
      .toBe(hashWorkItem({ ...common, description: 'a\nb', assigneeKeys: ['a', 'b'] }));
  });

  it('changes when a managed field changes', () => {
    const base = { title: 'Task', description: null, status: 'open' as const, dueDate: null, assigneeKeys: [] };
    expect(hashWorkItem(base)).not.toBe(hashWorkItem({ ...base, status: 'closed' }));
  });
});
