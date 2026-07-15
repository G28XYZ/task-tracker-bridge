import { Inject, Injectable } from '@nestjs/common';
import { HttpClient } from '../common/http-client.js';
import { APP_CONFIG, type AppConfig } from '../config/app-config.js';
import type { CreateGitLabIssue, GitLabIssue, UpdateGitLabIssue } from './gitlab.types.js';

export abstract class GitLabGateway {
  public abstract getIssue(projectId: number, issueIid: number): Promise<GitLabIssue>;
  public abstract searchIssuesByDescription(projectId: number, query: string): Promise<readonly GitLabIssue[]>;
  public abstract createIssue(projectId: number, input: CreateGitLabIssue): Promise<GitLabIssue>;
  public abstract updateIssue(projectId: number, issueIid: number, input: UpdateGitLabIssue): Promise<GitLabIssue>;
}

@Injectable()
export class GitLabRestGateway extends GitLabGateway {
  public constructor(
    @Inject(HttpClient) private readonly http: HttpClient,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) { super(); }

  public getIssue(projectId: number, issueIid: number): Promise<GitLabIssue> {
    return this.http.request({ method: 'GET', url: `${this.projectUrl(projectId)}/issues/${issueIid}`, headers: this.headers });
  }

  public searchIssuesByDescription(projectId: number, query: string): Promise<readonly GitLabIssue[]> {
    const parameters = new URLSearchParams({ scope: 'all', state: 'all', search: query, in: 'description', per_page: '100' });
    return this.http.request({ method: 'GET', url: `${this.projectUrl(projectId)}/issues?${parameters.toString()}`, headers: this.headers });
  }

  public createIssue(projectId: number, input: CreateGitLabIssue): Promise<GitLabIssue> {
    return this.http.request({ method: 'POST', url: `${this.projectUrl(projectId)}/issues`, headers: this.headers, body: input });
  }

  public updateIssue(projectId: number, issueIid: number, input: UpdateGitLabIssue): Promise<GitLabIssue> {
    return this.http.request({ method: 'PUT', url: `${this.projectUrl(projectId)}/issues/${issueIid}`, headers: this.headers, body: input });
  }

  private projectUrl(projectId: number): string {
    return `${this.config.gitlab.apiBaseUrl}/projects/${projectId}`;
  }

  private get headers(): Readonly<Record<string, string>> {
    return { 'PRIVATE-TOKEN': this.config.gitlab.apiToken };
  }
}
