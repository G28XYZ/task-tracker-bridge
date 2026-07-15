export type CanonicalWorkItem = Readonly<{
  title: string;
  description: string | null;
  status: 'open' | 'closed';
  dueDate: string | null;
  assigneeKeys: readonly string[];
}>;

export function normalizeDescription(value: string | null | undefined): string | null {
  if (value === null || value === undefined || value === '') return null;
  return value.replace(/\r\n?/g, '\n');
}

export function canonicalizeWorkItem(item: CanonicalWorkItem): CanonicalWorkItem {
  return {
    title: item.title,
    description: normalizeDescription(item.description),
    status: item.status,
    dueDate: item.dueDate ?? null,
    assigneeKeys: [...new Set(item.assigneeKeys)].sort(),
  };
}
