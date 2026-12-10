// F-04-15-graph-source ClickHouse `inv` 읽기(SCR-071, LCH-310).
// 정본: docs/features/forensic-replay.md §6.7.1·§6.7.8, data/clickhouse/inv/0002_inv_users.sql.
// - 읽기 사용자 inv_reader의 자격으로 HTTP `POST /`에 고정 문장 + `FORMAT JSON`만 보낸다.
// - 값은 `param_*`로만 넘기고 SQL에 계정 ID·회차 ID를 문자열로 붙이지 않는다(ASVS v5.0.0-1.2.4·15.2.2).
// - 500·깨진 JSON·시간 초과는 FraudGraphUnavailableError로 닫는다. URL·비밀번호·오류 원문은 응답·로그에 싣지 않는다.
// - 운영 inv 표는 ReplacingMergeTree라 `FINAL`이 같은 키의 최신 적재 행만 남긴다. ClickHouse 24.12는 평범한
//   MergeTree(통합 시험 픽스처·구식 표)에 `FINAL`을 붙이면 181 ILLEGAL_FINAL로 거절하므로, 그 코드일 때만
//   같은 고정 문장을 `FINAL` 없이 한 번 다시 보낸다(그 표에는 치환 병합이 없어 결과가 달라지지 않는다).
import { createExternalHttpClient, type ExternalHttpClient } from '@peaket/platform';
import { FraudGraphUnavailableError } from '../domain/fraud-graph.js';

export interface ClickHouseGraphReaderConfig {
  readonly baseUrl: string;
  readonly user: string;
  readonly password: string;
  /** 한 번 읽기의 상한(ms). 기본 2,000ms [가정] */
  readonly timeoutCapMs?: number;
  /** 시험용 바꿔 끼우기 */
  readonly fetch?: typeof fetch;
}

interface RawReply {
  readonly ok: boolean;
  readonly text: string;
}

/** ILLEGAL_FINAL(181)만 FINAL을 뺀 같은 문장으로 다시 보낸다 */
const ILLEGAL_FINAL = /\bCode:\s*181\b/;
const FINAL_MODIFIER = /\s+FINAL(?=\s|$)/g;

/** 고정 문장 질의만 하는 읽기 원천. 행은 `{ data: [...] }`의 배열이다 */
export class ClickHouseGraphReader {
  readonly #client: ExternalHttpClient;
  readonly #auth: Record<string, string>;

  constructor(o: ClickHouseGraphReaderConfig) {
    this.#client = createExternalHttpClient({
      provider: 'clickhouse',
      baseUrl: o.baseUrl,
      timeoutCapMs: o.timeoutCapMs ?? 2_000,
      ...(o.fetch ? { fetch: o.fetch } : {}),
    });
    this.#auth = { 'x-clickhouse-user': o.user, 'x-clickhouse-key': o.password };
  }

  async rows<T = Record<string, unknown>>(sql: string, params: Readonly<Record<string, string>> = {}): Promise<T[]> {
    const first = await this.#send(sql, params);
    let reply = first;
    if (!first.ok && ILLEGAL_FINAL.test(first.text) && /\bFINAL\b/.test(sql)) {
      reply = await this.#send(sql.replace(FINAL_MODIFIER, ''), params);
    }
    if (!reply.ok) throw new FraudGraphUnavailableError();
    try {
      const parsed = JSON.parse(reply.text) as { data?: unknown };
      if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.data)) throw new FraudGraphUnavailableError();
      return parsed.data as T[];
    } catch (error) {
      if (error instanceof FraudGraphUnavailableError) throw error;
      throw new FraudGraphUnavailableError();
    }
  }

  async #send(sql: string, params: Readonly<Record<string, string>>): Promise<RawReply> {
    const query = Object.fromEntries(Object.entries(params).map(([k, v]) => [`param_${k}`, v]));
    try {
      const res = await this.#client.request({
        method: 'POST',
        path: '/',
        query,
        headers: { ...this.#auth, 'content-type': 'text/plain; charset=utf-8' },
        body: `${sql} FORMAT JSON`,
      });
      return { ok: res.ok, text: await res.text() };
    } catch {
      // 시간 초과·연결 실패. 오류 원문·URL을 싣지 않는다
      throw new FraudGraphUnavailableError();
    }
  }
}
