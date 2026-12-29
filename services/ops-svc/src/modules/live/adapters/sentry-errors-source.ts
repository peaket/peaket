// '새로 생긴 오류'의 원천: 오류를 모으는 도구(Sentry)의 웹 API(ADR-0356 결정 6, ADR-0653).
// 읽기 전용 토큰(event:read)으로 오류 목록만 읽는다. 1분 [가정]에 한 번 읽어 모든 화면이 나눠 쓴다.
import { createExternalHttpClient, type ExternalHttpClient } from '@peaket/platform';
import { z } from 'zod';
import { WidgetSourceUnavailable, type WidgetReadQuery, type WidgetSource } from '../domain/ports.js';
import type { ErrorsSummary, WidgetKey, WidgetValue } from '../domain/widgets.js';

export const SENTRY_API_URL_ENV = 'PEAKET_SENTRY_API_URL';
export const SENTRY_API_TOKEN_ENV = 'PEAKET_SENTRY_API_TOKEN';
export const SENTRY_ORG_ENV = 'PEAKET_SENTRY_ORG';

export const ERRORS_REFRESH_MS = 60_000;
const TIMEOUT_MS = 5_000;
/** 목록 한 쪽의 상한(Sentry API). 새 오류가 이만큼 차면 '이상'으로 보인다 */
const PAGE_MAX = 100;
const TOP_COUNT = 5;
/** 오류 제목에는 긴 글이 들 수 있어 화면 한 줄만큼만 싣는다 */
const TITLE_MAX = 120;

const Issues = z.array(z.object({ shortId: z.string(), title: z.string(), count: z.coerce.number() }));
type Errors = Pick<z.output<typeof ErrorsSummary>, 'newCount' | 'hasMore' | 'top'>;

export interface SentryErrorsOptions {
  readonly http: Pick<ExternalHttpClient, 'request'>;
  readonly token: string;
  readonly org: string;
  /** Sentry 사건의 환경 이름(PEAKET_ENV와 같다) */
  readonly environment: string;
}

export class SentryErrorsSource implements WidgetSource {
  readonly keys: readonly WidgetKey[] = ['errors.summary'];
  #last: { readonly until: number; readonly at: string; readonly errors: Promise<Errors> } | undefined;

  constructor(private readonly o: SentryErrorsOptions) {}

  /** 주소·토큰·조직 이름 가운데 하나라도 없으면 undefined다(오류 도구를 잇지 않은 환경) */
  static fromEnv(env: Record<string, string | undefined>, environment: string): SentryErrorsSource | undefined {
    const baseUrl = env[SENTRY_API_URL_ENV]?.trim();
    const token = env[SENTRY_API_TOKEN_ENV]?.trim();
    const org = env[SENTRY_ORG_ENV]?.trim();
    if (!baseUrl || !token || !org) return undefined;
    const http = createExternalHttpClient({ provider: 'sentry', baseUrl, timeoutCapMs: TIMEOUT_MS });
    return new SentryErrorsSource({ http, token, org, environment });
  }

  async read(_key: WidgetKey, q: WidgetReadQuery): Promise<WidgetValue> {
    // 실패한 답도 다음 간격까지 다시 묻지 않는다(호출 한도를 태우지 않게)
    if (!this.#last || q.nowMs >= this.#last.until) this.#last = { until: q.nowMs + ERRORS_REFRESH_MS, at: new Date(q.nowMs).toISOString(), errors: this.#errors() };
    const { at, errors } = this.#last;
    return { widgetKey: 'errors.summary', source: 'sentry', at, eventId: q.eventId, ...(await errors) };
  }

  async #errors(): Promise<Errors> {
    const [fresh, top] = await Promise.all([
      this.#issues({ query: 'is:unresolved first-release:latest', statsPeriod: '14d', limit: PAGE_MAX }),
      this.#issues({ query: 'is:unresolved', sort: 'freq', statsPeriod: '24h', limit: TOP_COUNT }),
    ]);
    return { newCount: fresh.length, hasMore: fresh.length >= PAGE_MAX, top: top.map((i) => ({ id: i.shortId, title: i.title.slice(0, TITLE_MAX), count: i.count })) };
  }

  async #issues(query: Record<string, string | number>): Promise<z.output<typeof Issues>> {
    let body: unknown;
    try {
      const res = await this.o.http.request({
        method: 'GET',
        path: '/api/0/organizations/{org}/issues/',
        params: { org: this.o.org },
        query: { ...query, environment: this.o.environment },
        headers: { authorization: `Bearer ${this.o.token}` },
      });
      if (!res.ok) throw new Error(`status ${res.status}`);
      body = await res.json();
    } catch (err) {
      throw new WidgetSourceUnavailable(err instanceof Error ? err.message : 'request');
    }
    const issues = Issues.safeParse(body);
    if (!issues.success) throw new WidgetSourceUnavailable('응답 모양');
    return issues.data;
  }
}
