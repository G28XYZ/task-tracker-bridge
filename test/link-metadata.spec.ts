import { describe, expect, it } from 'vitest';
import {
  LinkConflictError,
  parseYouGileLink,
  renderGitLabDescription,
  renderYouGileLink,
  splitGitLabDescription,
} from '../src/sync/link-metadata.js';
import { TASK_ID } from './fixtures/config.js';

const HASH = `sha256:${'a'.repeat(43)}`;

describe('link metadata', () => {
  it('round-trips a YouGile link', () => {
    const link = { gitlabProjectId: '123', gitlabIssueIid: 42, appliedHash: HASH };
    expect(parseYouGileLink(renderYouGileLink(link))).toEqual(link);
  });

  it('preserves the user-owned GitLab description', () => {
    const rendered = renderGitLabDescription('Line one\r\nLine two', { yougileTaskId: TASK_ID, appliedHash: HASH });
    expect(splitGitLabDescription(rendered)).toEqual({
      userDescription: 'Line one\nLine two',
      link: { yougileTaskId: TASK_ID, appliedHash: HASH },
    });
  });

  it('rejects multiple GitLab markers', () => {
    const marker = renderGitLabDescription(null, { yougileTaskId: TASK_ID, appliedHash: HASH });
    expect(() => splitGitLabDescription(`${marker}\n${marker}`)).toThrow(LinkConflictError);
  });
});
