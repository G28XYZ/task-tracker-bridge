import { Inject, Injectable } from '@nestjs/common';
import { HttpClient } from '../common/http-client.js';
import { APP_CONFIG, type AppConfig } from '../config/app-config.js';
import type { CreateYouGileTask, UpdateYouGileTask, YouGileTask } from './yougile.types.js';

export abstract class YouGileGateway {
  public abstract getTask(id: string): Promise<YouGileTask>;
  public abstract createTask(input: CreateYouGileTask): Promise<{ id: string }>;
  public abstract updateTask(id: string, input: UpdateYouGileTask): Promise<void>;
}

@Injectable()
export class YouGileRestGateway extends YouGileGateway {
  public constructor(
    @Inject(HttpClient) private readonly http: HttpClient,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) { super(); }

  public getTask(id: string): Promise<YouGileTask> {
    return this.http.request({ method: 'GET', url: `${this.config.yougile.apiBaseUrl}/tasks/${encodeURIComponent(id)}`, headers: this.headers });
  }

  public createTask(input: CreateYouGileTask): Promise<{ id: string }> {
    return this.http.request({ method: 'POST', url: `${this.config.yougile.apiBaseUrl}/tasks`, headers: this.headers, body: input });
  }

  public async updateTask(id: string, input: UpdateYouGileTask): Promise<void> {
    await this.http.request({ method: 'PUT', url: `${this.config.yougile.apiBaseUrl}/tasks/${encodeURIComponent(id)}`, headers: this.headers, body: input });
  }

  private get headers(): Readonly<Record<string, string>> {
    return { Authorization: `Bearer ${this.config.yougile.apiToken}` };
  }
}
