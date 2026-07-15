import { describe, expect, it } from 'vitest';
import { HttpClient, type HttpRequest } from '../src/common/http-client.js';
import { YouGileRestWorkspaceGateway } from '../src/workspace/yougile-workspace.gateway.js';
import { testConfig } from './fixtures/config.js';

describe('YouGileRestWorkspaceGateway', () => {
  it('normalizes nullable optional fields returned by the live API', async () => {
    const config = testConfig();
    const http = new StubHttpClient(config, {
      paging: { count: 1, limit: 50, offset: 0, next: false },
      content: [{ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', title: 'Project', deleted: null }],
    });
    const gateway = new YouGileRestWorkspaceGateway(http, config);

    const projects = await gateway.listProjects(50, 0);

    expect(projects.content).toEqual([{ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', title: 'Project', deleted: undefined }]);
  });
});

class StubHttpClient extends HttpClient {
  public constructor(config: ReturnType<typeof testConfig>, private readonly response: unknown) {
    super(config);
  }

  public override async request<T>(_request: HttpRequest): Promise<T> {
    return this.response as T;
  }
}
