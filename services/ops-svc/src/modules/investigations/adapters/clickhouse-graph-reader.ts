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
  readonly bytes: Uint8Array;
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
    const body = await this.#read(sql, params, 'JSON');
    try {
      const parsed = JSON.parse(Buffer.from(body).toString('utf8')) as { data?: unknown };
      if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.data)) throw new FraudGraphUnavailableError();
      return parsed.data as T[];
    } catch (error) {
      if (error instanceof FraudGraphUnavailableError) throw error;
      throw new FraudGraphUnavailableError();
    }
  }

  /** 같은 고정 문장의 결과를 파일 바이트로 받는다(증거 묶음의 Arrow 파일) */
  async bytes(sql: string, params: Readonly<Record<string, string>>, format: 'ArrowStream'): Promise<Uint8Array> {
    return this.#read(sql, params, format);
  }

  async #read(sql: string, params: Readonly<Record<string, string>>, format: 'JSON' | 'ArrowStream'): Promise<Uint8Array> {
    let reply = await this.#send(sql, params, format);
    if (!reply.ok && ILLEGAL_FINAL.test(Buffer.from(reply.bytes).toString('utf8')) && /\bFINAL\b/.test(sql)) {
      reply = await this.#send(sql.replace(FINAL_MODIFIER, ''), params, format);
    }
    if (!reply.ok) throw new FraudGraphUnavailableError();
    return reply.bytes;
  }

  async #send(sql: string, params: Readonly<Record<string, string>>, format: 'JSON' | 'ArrowStream'): Promise<RawReply> {
    const query: Record<string, string> = Object.fromEntries(Object.entries(params).map(([k, v]) => [`param_${k}`, v]));
    // 파일은 다 만든 뒤에 보내게 한다. 흘려보내면 도중에 실패해도 200이라 잘린 파일이 증거로 봉인된다
    if (format === 'ArrowStream') query.wait_end_of_query = '1';
    try {
      const res = await this.#client.request({
        method: 'POST',
        path: '/',
        query,
        headers: { ...this.#auth, 'content-type': 'text/plain; charset=utf-8' },
        body: `${sql} FORMAT ${format}`,
      });
      return { ok: res.ok, bytes: new Uint8Array(await res.arrayBuffer()) };
    } catch {
      // 시간 초과·연결 실패. 오류 원문·URL을 싣지 않는다
      throw new FraudGraphUnavailableError();
    }
  }
}
