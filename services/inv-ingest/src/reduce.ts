// 공연일 + 30일이 지난 회차의 원래 IP와 행동 요약을 없앤다(docs/features/forensic-replay.md §6.7.1, ADR-0668 결정 4·5, ADR-0700, FX-T27).
// 회차마다 ① 원래 판 해시 확인 → ② 바꾼 IP로 줄인 표에 옮기기 → ③ 수를 견주고 줄인 해시 남기기 → ④ 원래 파티션 지우기 차례다.
// ④ 전에 실패하면 원래 기록이 그대로라 새 키로 처음부터 다시 한다. ③까지 끝난 회차는 ④만 되풀이한다.
// 키는 이 프로세스의 메모리에만 있다. IPv4 주소는 약 43억 개뿐이라 키가 남으면 하나씩 넣어 보아 원래 값을 알아낼 수 있다.
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { dropPartition, type DuePartition, type PurgeExec, type PurgeReader } from './purge.js';
import { RAW_TABLES, REDUCED_TABLE } from './tables.js';

/** ops DB에 남은 기록 고정 판 */
export interface FrozenVersion {
  readonly version: number;
  readonly frozenAtMs: number;
  readonly rangeFromMs: number | null;
  readonly prevHash: string | null;
  readonly late: boolean;
  readonly invHash: string;
  /** 줄인 해시를 이미 남겼는가 */
  readonly reduced: boolean;
}

export interface ReducedVersion {
  readonly version: number;
  readonly reducedHash: string;
  readonly tableHashes: Readonly<Record<string, string>>;
  readonly rowCounts: Readonly<Record<string, number>>;
}

export interface SnapshotLedger {
  versionsOf(eventId: string): Promise<readonly FrozenVersion[]>;
  /** 모든 판의 줄인 해시를 한 번에 남긴다. 일부만 남으면 ③이 끝났는지 알 수 없다 */
  markReduced(eventId: string, versions: readonly ReducedVersion[], atMs: number): Promise<void>;
  /** 원래 기록이 고정한 때와 다르다. 이 판을 쓰는 증거 묶음 내보내기가 막힌다 */
  markMismatch(eventId: string, version: number, atMs: number): Promise<void>;
}

/** 판 해시 계산(services/inv-forensics). 이 작업은 해시 규칙을 따로 갖지 않는다 */
export interface SnapshotHasher {
  originalHash(eventId: string, v: FrozenVersion): Promise<string>;
  reduced(eventId: string, v: FrozenVersion): Promise<ReducedVersion>;
}

export interface ReduceSource extends PurgeReader {
  insert(table: string, rows: readonly Record<string, unknown>[], token: string): Promise<void>;
}

export type ReduceResult = 'REDUCED' | 'HASH_MISMATCH' | 'FAILED';

export interface ReduceLogLine {
  kind: 'ops_event';
  opsEvent: 'INV_REDUCE';
  eventId: string;
  rows: number;
  result: ReduceResult;
  at: string;
}

export interface ReduceDeps {
  /** inv_reducer: 읽고, 줄인 표에만 넣는다 */
  readonly source: ReduceSource;
  /** inv_purger: 파티션 지우기 */
  readonly purger: PurgeExec;
  readonly ledger: SnapshotLedger;
  readonly hasher: SnapshotHasher;
  /** 원래 기록을 지우기 전에 파기 기록을 남긴다 */
  readonly record: (d: DuePartition, tables: typeof RAW_TABLES) => Promise<void>;
  readonly now: () => number;
  readonly log: (line: ReduceLogLine) => void;
  readonly newKey?: () => Buffer;
  readonly pageSize?: number;
}

/** 한 번에 옮기는 요청 수 [가정]. 1천만 건도 메모리에 다 올리지 않는다 */
const PAGE_SIZE = 50_000;
const IP_REF_LENGTH = 22;

class HashMismatch extends Error {}
class CountMismatch extends Error {}

interface RequestRow {
  request_id: string;
  ts_ms: string | number;
  ingested_at_ms: string | number;
  ip: string;
  [column: string]: unknown;
}

const REQUEST_PAGE_SQL = `SELECT event_id, request_id, toUnixTimestamp64Milli(ts) AS ts_ms, toUnixTimestamp64Milli(ingested_at) AS ingested_at_ms,
       journey_id, gateway, route_kind, status, account_id, pid, IPv6NumToString(ip) AS ip, asn, net_class, device_ref, toString(ingest_rank) AS ingest_rank
  FROM inv.inv_request FINAL
 WHERE event_id = {eventId:String} AND request_id > {after:String}
 ORDER BY request_id
 LIMIT {limit:UInt32}`;

const iso = (v: string | number) => new Date(Number(v)).toISOString();

export class InvestigationReducer {
  constructor(private readonly d: ReduceDeps) {}

  /** 회차 하나를 줄인다. 던지지 않고 결과로 돌려주어 한 회차의 실패가 다음 회차를 막지 않게 한다 */
  async reduce(due: DuePartition, retainReducedUntil: string): Promise<ReduceResult> {
    const { eventId } = due;
    let rows = 0;
    let result: ReduceResult;
    try {
      rows = await this.#reduceEvent(due, retainReducedUntil);
      result = 'REDUCED';
    } catch (error) {
      result = error instanceof HashMismatch ? 'HASH_MISMATCH' : 'FAILED';
    }
    this.d.log({ kind: 'ops_event', opsEvent: 'INV_REDUCE', eventId, rows, result, at: iso(this.d.now()) });
    return result;
  }

  async #reduceEvent(due: DuePartition, retainReducedUntil: string): Promise<number> {
    const { eventId } = due;
    const versions = await this.d.ledger.versionsOf(eventId);
    const alreadyReduced = versions.length > 0 ? versions.every((v) => v.reduced) : await this.#rawIsGone(eventId);
    let rows = 0;
    if (!alreadyReduced) {
      await this.#assertUntouched(eventId, versions);
      rows = await this.#copyWithoutIp(eventId, retainReducedUntil);
      const reduced: ReducedVersion[] = [];
      for (const v of versions) reduced.push(await this.d.hasher.reduced(eventId, v));
      await this.d.ledger.markReduced(eventId, reduced, this.d.now());
    }
    await this.d.record(due, RAW_TABLES);
    for (const table of RAW_TABLES) await dropPartition(this.d.purger, table, eventId);
    return rows;
  }

  /** 고정한 판이 없는 회차는 남긴 해시가 없어, 원래 요청이 없고 줄인 요청만 있으면 옮기기를 마친 것으로 본다 */
  async #rawIsGone(eventId: string): Promise<boolean> {
    const has = async (table: string): Promise<boolean> => {
      const [r] = await this.d.source.rows<{ n: string | number }>(`SELECT count() AS n FROM ${table} WHERE event_id = {eventId:String}`, { eventId });
      return Number(r?.n ?? 0) > 0;
    };
    return !(await has('inv.inv_request')) && (await has(REDUCED_TABLE));
  }

  /** 고정한 뒤 바뀐 기록이면 줄이지 않는다. 바뀐 것을 지우면 무엇이 바뀌었는지 볼 수 없다 */
  async #assertUntouched(eventId: string, versions: readonly FrozenVersion[]): Promise<void> {
    for (const v of versions) {
      if ((await this.d.hasher.originalHash(eventId, v)) === v.invHash) continue;
      await this.d.ledger.markMismatch(eventId, v.version, this.d.now());
      throw new HashMismatch(`회차 ${eventId} 판 ${v.version}`);
    }
  }

  async #copyWithoutIp(eventId: string, retainUntil: string): Promise<number> {
    // 넣다 만 줄은 다른 키로 바꾼 값이라 이어 쓸 수 없다
    await dropPartition(this.d.purger, REDUCED_TABLE, eventId);
    const key = (this.d.newKey ?? (() => randomBytes(32)))();
    // 같은 묶음 표시를 다시 쓰면 서버가 지난 시도의 묶음으로 보고 버린다
    const attempt = randomUUID();
    const limit = this.d.pageSize ?? PAGE_SIZE;
    let after = '';
    let copied = 0;
    for (;;) {
      const page = await this.d.source.rows<RequestRow>(REQUEST_PAGE_SQL, { eventId, after, limit: String(limit) });
      const last = page.at(-1);
      if (!last) break;
      const rows = page.map(({ ip, ts_ms, ingested_at_ms, ...kept }) => ({
        ...kept,
        ts: iso(ts_ms),
        ingested_at: iso(ingested_at_ms),
        ip_ref: createHmac('sha256', key).update(ip).digest('base64url').slice(0, IP_REF_LENGTH),
        retain_until: retainUntil,
      }));
      await this.d.source.insert(REDUCED_TABLE, rows, `reduce:${attempt}:${copied}`);
      copied += rows.length;
      after = last.request_id;
    }
    key.fill(0);
    await this.#assertSameCounts(eventId);
    return copied;
  }

  /** 요청 수와 서로 다른 IP 수가 모두 같아야 옮긴 것으로 본다 */
  async #assertSameCounts(eventId: string): Promise<void> {
    const countOf = async (table: string, column: string): Promise<string> => {
      const [r] = await this.d.source.rows<{ n: string | number; ips: string | number }>(`SELECT count() AS n, uniqExact(${column}) AS ips FROM ${table} FINAL WHERE event_id = {eventId:String}`, { eventId });
      return `${Number(r?.n ?? 0)}/${Number(r?.ips ?? 0)}`;
    };
    const [raw, reduced] = [await countOf('inv.inv_request', 'ip'), await countOf(REDUCED_TABLE, 'ip_ref')];
    if (raw !== reduced) throw new CountMismatch(`옮긴 수가 다르다(${raw}, ${reduced})`);
  }
}
