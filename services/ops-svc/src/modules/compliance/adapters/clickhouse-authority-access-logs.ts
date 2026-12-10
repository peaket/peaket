// 접속기록 DB(ClickHouse access_log.access_log)에서 수사기관 자료의 접속기록(ACCESS_LOGS)을 세고 읽는다(F-03-8-ops, ADR-0430 결정 3,
// docs/data.md §1 '시스템 접속기록', docs/observability.md §9 '접속기록 저장소 사용자', data/clickhouse/access-log/002_users.sql).
// - 자격은 상수 al_authority_reader(네 칸 ts·client_ip·user_agent·account_id만 SELECT)다. 설정으로 바꾸지 않는다(다른 자격으로 바꿔 끼우는 결함을 막는다).
// - SQL은 고정 문장이고 계정 ID·기간·상한만 매개변수로 넘긴다. 네 칸 밖(path·request_id 등)은 읽지 않는다.
// - 읽을 수 있는 네 칸에 겹치지 않는 열쇠가 없어 키셋 쪽 넘김을 하지 않고, 한 번에 상한 + 1행까지 읽는다(넘치면 유스케이스가 over-limit).
// - IPv4는 IPv6 꼴(::ffff:a.b.c.d)로 저장되므로 IPv4 글로 바꾼다 [가정](계획 §3.4).
// - 실패는 HTTP 상태만 담은 AuthoritySourceError다. 응답 글·SQL·계정 ID를 오류에 싣지 않는다.
import { createExternalHttpClient, type ExternalHttpClient } from '@peaket/platform';
import { AUTHORITY_ROW_LIMIT, AuthoritySourceError, type AuthorityPage, type AuthorityQuery, type AuthorityRow, type AuthorityRowSource } from '../domain/authority-extract.js';

/** 접속기록 제출용 읽기 사용자(docs/security/secrets-and-keys.md, 002_users.sql) */
export const AL_AUTHORITY_READER = 'al_authority_reader';
/** 질의 하나의 상한(ms, 정본 §9 원천 호출 5초 [가정]) */
const QUERY_TIMEOUT_MS = 5_000;

export interface ClickHouseAuthorityAccessLogsOptions {
  readonly baseUrl: string;
  readonly password: string;
  /** 한 번에 읽는 행 상한(유스케이스의 상한과 같다). 그보다 한 줄 더 읽어 넘침을 알린다 */
  readonly rowLimit?: number;
  readonly fetch?: typeof fetch;
}

/** ClickHouse Array(String) 매개변수 글 */
const arrayParam = (ids: readonly string[]): string => `[${ids.map((id) => `'${id.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`).join(',')}]`;
const IPV4_MAPPED = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i;
const ipOf = (v: unknown): string => {
  if (typeof v !== 'string') return '';
  const m = IPV4_MAPPED.exec(v);
  return m ? m[1]! : v;
};

export class ClickHouseAuthorityAccessLogs implements AuthorityRowSource {
  readonly #client: ExternalHttpClient;
  readonly #authorization: string;
  readonly #rowLimit: number;

  constructor(o: ClickHouseAuthorityAccessLogsOptions) {
    this.#client = createExternalHttpClient({ provider: 'access-log-clickhouse', baseUrl: o.baseUrl, timeoutCapMs: QUERY_TIMEOUT_MS, ...(o.fetch ? { fetch: o.fetch } : {}) });
    this.#authorization = `Basic ${Buffer.from(`${AL_AUTHORITY_READER}:${o.password}`, 'utf8').toString('base64')}`;
    this.#rowLimit = o.rowLimit ?? AUTHORITY_ROW_LIMIT;
  }

  async count(q: AuthorityQuery): Promise<number> {
    const { where, params } = whereOf(q);
    const rows = await this.#query(`SELECT count() AS n FROM access_log.access_log WHERE ${where} FORMAT JSON`, params);
    const n = Number(rows[0]?.n ?? Number.NaN);
    if (!Number.isSafeInteger(n) || n < 0) throw new AuthoritySourceError('malformed-count');
    return n;
  }

  async page(q: AuthorityQuery, cursor: string): Promise<AuthorityPage> {
    // 쪽이 하나뿐이다. 다른 커서는 부르는 쪽 결함이다
    if (cursor !== '') throw new AuthoritySourceError('unexpected-cursor');
    const { where, params } = whereOf(q);
    const sql = `SELECT toUnixTimestamp64Milli(ts) AS at_ms, toString(client_ip) AS client_ip, user_agent, account_id
      FROM access_log.access_log
      WHERE ${where}
      ORDER BY ts, account_id
      LIMIT {limit:UInt32}
      FORMAT JSON`;
    const rows = await this.#query(sql, { ...params, limit: String(this.#rowLimit + 1) });
    return {
      rows: rows.map((r): AuthorityRow => {
        const atMs = Number(r.at_ms);
        if (!Number.isFinite(atMs) || typeof r.account_id !== 'string') throw new AuthoritySourceError('malformed-row');
        return { kind: 'ACCESS_LOGS', accountId: r.account_id, atMs, clientIp: ipOf(r.client_ip), userAgent: typeof r.user_agent === 'string' ? r.user_agent : '' };
      }),
      nextCursor: '',
    };
  }

  async #query(sql: string, params: Readonly<Record<string, string>>): Promise<Record<string, unknown>[]> {
    const query: Record<string, string> = { max_execution_time: String(QUERY_TIMEOUT_MS / 1000) };
    for (const [name, value] of Object.entries(params)) query[`param_${name}`] = value;
    let res: Response;
    try {
      res = await this.#client.request({ method: 'POST', path: '/', query, headers: { 'content-type': 'text/plain; charset=utf-8', authorization: this.#authorization }, body: sql });
    } catch (e) {
      throw new AuthoritySourceError(e instanceof Error && /^[A-Za-z]{1,40}$/.test(e.name) ? e.name : 'request-failed');
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new AuthoritySourceError(`http-${res.status}`);
    }
    const body = (await res.json()) as { data?: unknown };
    return Array.isArray(body.data) ? body.data.filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null) : [];
  }
}

/** 고정 WHERE 글과 매개변수(항목은 ACCESS_LOGS만, 기간은 [시작, 끝)) */
function whereOf(q: AuthorityQuery): { where: string; params: Record<string, string> } {
  if (q.item !== 'ACCESS_LOGS') throw new AuthoritySourceError('unsupported-item');
  const parts = ['account_id IN {ids:Array(String)}'];
  const params: Record<string, string> = { ids: arrayParam(q.ids) };
  if (q.periodFromMs !== undefined) {
    parts.push("ts >= fromUnixTimestamp64Milli({from_ms:Int64}, 'UTC')");
    params.from_ms = String(q.periodFromMs);
  }
  if (q.periodToMs !== undefined) {
    parts.push("ts < fromUnixTimestamp64Milli({to_ms:Int64}, 'UTC')");
    params.to_ms = String(q.periodToMs);
  }
  return { where: parts.join(' AND '), params };
}
