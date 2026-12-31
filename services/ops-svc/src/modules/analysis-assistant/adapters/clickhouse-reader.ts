// 분석 도우미의 분석 저장소 읽기(docs/features/analytics.md §8.6.3·§8.6.8). 전용 사용자 an_assistant_reader로만 붙는다.
// 볼 회차는 설정값 SQL_event_ids로 넘기고 저장소의 행 정책이 거른다. 저장소의 오류 글에는 자료의 값이 섞일 수 있어 서버 기록에만 남긴다.
import { createExternalHttpClient, type ExternalHttpClient } from '@peaket/platform';
import { AssistantStoreError, type AnalyticsReader, type QueryOptions, type StoreRows } from '../domain/ports.js';

export const ASSISTANT_READER = 'an_assistant_reader';
/** 서버 상한 10초 + 전송 여유 */
const HTTP_TIMEOUT_MS = 11_000;
const GUARD_CHECK_MS = 60_000;
/** 되돌아온 오류 글에서 남기는 길이 */
const LOGGED_ERROR_MAX = 500;
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

export interface ClickHouseReaderOptions {
  readonly baseUrl: string;
  readonly user?: string;
  readonly password?: string;
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
  /** 이보다 낮은 판이면 열지 않는다(ADR-0669 결정 13). 로컬은 24.12라 비운다 */
  readonly minVersion?: string;
  /** 저장소의 오류 글을 받는 서버 기록 */
  readonly onErrorText?: (code: number | null, text: string) => void;
}

const isRows = (v: unknown): v is { meta: { name: string; type: string }[]; data: unknown[][] } => typeof v === 'object' && v !== null && Array.isArray((v as { meta?: unknown }).meta) && Array.isArray((v as { data?: unknown }).data);

export class ClickHouseReader implements AnalyticsReader {
  readonly #client: ExternalHttpClient;
  readonly #authorization: string;
  #guard: { readonly checkedAtMs: number; readonly ok: boolean } | undefined;

  constructor(private readonly o: ClickHouseReaderOptions) {
    this.#client = createExternalHttpClient({ provider: 'assistant-clickhouse', baseUrl: o.baseUrl, timeoutCapMs: HTTP_TIMEOUT_MS, ...(o.fetch ? { fetch: o.fetch } : {}) });
    this.#authorization = `Basic ${Buffer.from(`${o.user ?? ASSISTANT_READER}:${o.password ?? ''}`, 'utf8').toString('base64')}`;
  }

  async query(sql: string, { eventIds, params, signal }: QueryOptions): Promise<StoreRows> {
    if (!eventIds.every((id) => UUID.test(id))) throw new TypeError('회차 번호는 소문자 UUID여야 한다');
    const names = Object.fromEntries(Object.entries(params ?? {}).map(([name, value]) => [`param_${name}`, value]));
    const response = await this.#send(sql, { SQL_event_ids: eventIds.join(','), default_format: 'JSONCompact', ...names }, signal);
    const text = await response.text().catch(() => '');
    if (!response.ok) {
      const code = Number(response.headers.get('x-clickhouse-exception-code')) || null;
      this.o.onErrorText?.(code, text.slice(0, LOGGED_ERROR_MAX));
      throw new AssistantStoreError(code);
    }
    const body = parsed(text);
    if (!isRows(body)) throw new AssistantStoreError(null);
    return { columns: body.meta, rows: body.data };
  }

  /** 회차 목록을 비웠을 때 한 줄이라도 나오면 정책이 풀린 것이다. 저장소의 판도 함께 본다. 1분에 한 번만 본다 */
  async isGuarded(): Promise<boolean> {
    const nowMs = (this.o.now ?? Date.now)();
    if (this.#guard && nowMs - this.#guard.checkedAtMs < GUARD_CHECK_MS) return this.#guard.ok;
    const ok = await this.query('SELECT count() AS n, version() AS v FROM gold.ast_event', { eventIds: [] }).then(
      ({ rows }) => Number(rows[0]?.[0]) === 0 && isAtLeast(String(rows[0]?.[1]), this.o.minVersion),
      () => false,
    );
    this.#guard = { checkedAtMs: nowMs, ok };
    return ok;
  }

  async #send(sql: string, query: Readonly<Record<string, string>>, signal: AbortSignal | undefined): Promise<Response> {
    try {
      return await this.#client.request({ method: 'POST', path: '/', query, headers: { 'content-type': 'text/plain; charset=utf-8', authorization: this.#authorization }, body: sql, ...(signal ? { signal } : {}) });
    } catch {
      throw new AssistantStoreError(null);
    }
  }
}

/** '26.8.36.3'을 칸마다 수로 견준다 */
export function isAtLeast(version: string, minimum: string | undefined): boolean {
  if (minimum === undefined) return true;
  const [own, needed] = [version, minimum].map((v) => v.split('.').map(Number));
  const at = needed!.findIndex((n, i) => (own![i] ?? 0) !== n);
  return at < 0 || (own![at] ?? 0) > needed![at]!;
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
