// Pushgateway 밀기(F-09-6-t1, BOT-140, 시험 S441-08 ⑤~⑩).
// 정본: docs/review/plans/F-09-6-t1.md §5.2·§5.3, ADR-0441 결정 3, docs/observability.md §5·§8.
// 그룹은 job=security-audit, source=<source>로 나눠 WAF와 CloudTrail이 서로 지우지 않는다.
// 식별자 원문(IP·ARN·계정 ID)이 라벨에 있으면 네트워크로 보내기 전에 거절한다.
import type { MetricSample } from '../domain/evaluate.js';

export type PushFetch = (
  url: string,
  init: { readonly method: string; readonly headers: Record<string, string>; readonly body: string },
) => Promise<{ readonly ok: boolean; readonly status: number }>;

export interface PushgatewayWriterOptions {
  readonly baseUrl: string;
  readonly fetch: PushFetch;
}

const FORBIDDEN_LABELS = new Set(['clientIp', 'clientip', 'client_ip', 'sourceIPAddress', 'sourceipaddress', 'source_ip', 'arn']);
const RAW_IPV4 = /(?<!\d)(?:\d{1,3}\.){3}\d{1,3}(?!\d)/;
const RAW_IPV6 = /(?:[0-9a-fA-F]{1,4}:){2,}/;
const ACCOUNT_ID = /(?<!\d)\d{12}(?!\d)/;
const ARN = /arn:aws:/;

function escapeLabel(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
}

function renderSample(sample: MetricSample): string {
  const labels = Object.entries(sample.labels);
  const labelText = labels.length === 0 ? '' : `{${labels.map(([k, v]) => `${k}="${escapeLabel(v)}"`).join(',')}}`;
  return `${sample.name}${labelText} ${sample.value}\n`;
}

function assertSafe(samples: readonly MetricSample[]): void {
  for (const sample of samples) {
    for (const [name, value] of Object.entries(sample.labels)) {
      if (FORBIDDEN_LABELS.has(name)) throw new Error(`지표 라벨 ${name}에 식별자 원문을 넣을 수 없다`);
      if (ARN.test(value) || RAW_IPV4.test(value) || RAW_IPV6.test(value) || ACCOUNT_ID.test(value)) {
        throw new Error(`지표 라벨 ${name}의 값에 식별자 원문이 있다`);
      }
    }
  }
}

/** Prometheus 본문으로 바꿔 PUT한다. 2xx가 아니거나 네트워크가 실패하면 그대로 올린다(재시도 없음). */
export class PushgatewayWriter {
  private readonly baseUrl: string;
  private readonly fetch: PushFetch;

  constructor(options: PushgatewayWriterOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.fetch = options.fetch;
  }

  async push(source: string, samples: readonly MetricSample[]): Promise<void> {
    assertSafe(samples);
    const body = samples.map(renderSample).join('');
    const response = await this.fetch(`${this.baseUrl}/metrics/job/security-audit/source/${encodeURIComponent(source)}`, {
      method: 'PUT',
      headers: { 'content-type': 'text/plain; version=0.0.4; charset=utf-8' },
      body,
    });
    if (!response.ok) throw new Error(`pushgateway ${response.status}`);
  }
}
