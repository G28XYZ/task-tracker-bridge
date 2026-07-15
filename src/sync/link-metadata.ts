import { z } from 'zod';

const hashSchema = z.string().regex(/^sha256:[A-Za-z0-9_-]{43}$/);
const yougileLinkSchema = z.object({
  gitlabProjectId: z.string().regex(/^\d+$/),
  gitlabIssueIid: z.number().int().positive(),
  appliedHash: hashSchema,
}).strict();
const gitlabLinkSchema = z.object({
  yougileTaskId: z.string().uuid(),
  appliedHash: hashSchema,
}).strict();

export type YouGileLink = z.infer<typeof yougileLinkSchema>;
export type GitLabLink = z.infer<typeof gitlabLinkSchema>;

const YOUGILE_PREFIX = 'ttb:v1:';
const GITLAB_MARKER_PATTERN = /(?:\n?<!-- ttb:v1 (\{[^\n]*\}) -->\s*)/g;

export class LinkConflictError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = 'LinkConflictError';
  }
}

export function parseYouGileLink(value: string | undefined): YouGileLink | null {
  if (!value) return null;
  if (!value.startsWith(YOUGILE_PREFIX)) throw new LinkConflictError('YouGile link sticker has an unknown format');
  try {
    return yougileLinkSchema.parse(JSON.parse(value.slice(YOUGILE_PREFIX.length)));
  } catch (error) {
    throw new LinkConflictError(`Invalid YouGile link sticker: ${error instanceof Error ? error.message : 'unknown error'}`);
  }
}

export function renderYouGileLink(link: YouGileLink): string {
  return `${YOUGILE_PREFIX}${JSON.stringify(yougileLinkSchema.parse(link))}`;
}

export function splitGitLabDescription(description: string | null | undefined): { userDescription: string | null; link: GitLabLink | null } {
  const input = description ?? '';
  const matches = [...input.matchAll(GITLAB_MARKER_PATTERN)];
  if (matches.length > 1) throw new LinkConflictError('GitLab description contains multiple bridge markers');
  if (matches.length === 0) return { userDescription: input === '' ? null : input, link: null };

  const rawJson = matches[0]?.[1];
  if (!rawJson) throw new LinkConflictError('GitLab bridge marker is malformed');
  try {
    const link = gitlabLinkSchema.parse(JSON.parse(rawJson));
    const userDescription = input.replace(GITLAB_MARKER_PATTERN, '').trimEnd();
    return { userDescription: userDescription === '' ? null : userDescription, link };
  } catch (error) {
    throw new LinkConflictError(`Invalid GitLab bridge marker: ${error instanceof Error ? error.message : 'unknown error'}`);
  }
}

export function renderGitLabDescription(userDescription: string | null | undefined, link: GitLabLink): string {
  const marker = `<!-- ttb:v1 ${JSON.stringify(gitlabLinkSchema.parse(link))} -->`;
  const normalized = userDescription?.replace(/\r\n?/g, '\n').trimEnd();
  return normalized ? `${normalized}\n\n${marker}` : marker;
}
