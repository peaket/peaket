// 달력·가드 한 번 실행의 지표를 Pushgateway에 민다(docs/devops.md §8.2 '지표', ADR-0677 결정 1). 끝나면 사라지는 작업이라 긁어 갈 포트가 없다.
// 작업 이름(job)마다 묶음이 따로라 달력과 가드가 서로의 값을 지우지 않는다.
import { createExternalHttpClient, type ExternalHttpClient } from '@peaket/platform';
import type { FreezeMetric, FreezeMetrics } from '../metrics.js';

const PUSH_TIMEOUT_MS = 10_000;

const lineOf = ({ name, scope, value }: FreezeMetric): string => `${name}${scope ? `{scope="${scope}"}` : ''} ${value}\n`;

export class PushgatewayMetrics implements FreezeMetrics {
  constructor(
    private readonly http: Pick<ExternalHttpClient, 'request'>,
    private readonly job: 'freeze-calendar' | 'freeze-guard',
  ) {}

  static fromUrl(baseUrl: string, job: 'freeze-calendar' | 'freeze-guard'): PushgatewayMetrics {
    return new PushgatewayMetrics(createExternalHttpClient({ provider: 'pushgateway', baseUrl, timeoutCapMs: PUSH_TIMEOUT_MS }), job);
  }

  async push(metrics: readonly FreezeMetric[]): Promise<void> {
    const res = await this.http.request({
      method: 'PUT',
      path: '/metrics/job/{job}',
      params: { job: this.job },
      headers: { 'content-type': 'text/plain; version=0.0.4; charset=utf-8' },
      body: metrics.map(lineOf).join(''),
    });
    if (!res.ok) throw new Error(`Pushgateway가 ${res.status}로 답했습니다`);
  }
}
