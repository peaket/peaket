// 조사 저장소 ClickHouse 읽기(docs/features/forensic-replay.md §6.7.1·§6.7.2, F-04-11).
// 읽기 사용자는 inv_reader다. 질의는 고정 문장이고 회차·범위만 매개변수로 넘긴다(ASVS v5.0.0-1.2.4·15.2.2).
import { createExternalHttpClient, type ExternalHttpClient } from '@peaket/platform';
import { resolveClusterRefs, type ClusterInput, type ClusterLink, type ClusterRequest, type ClusterStep, type ExternalPost } from './cluster.js';
import type { RuleSet } from './rules.js';
import { HASH_COLUMNS, REDUCED_TABLES, SNAPSHOT_TABLES, type HashedTable, type ReducedTable, type Row, type SnapshotTable } from './snapshot.js';

const SORT_KEYS: Record<HashedTable, readonly string[]> = {
  inv_request: ['event_id', 'request_id'],
  inv_request_reduced: ['event_id', 'request_id'],
  inv_step: ['event_id', 'source_key'],
  inv_behavior: ['event_id', 'event_key'],
  inv_link: ['event_id', 'kind', 'value', 'account_id', 'pid', 'journey_id'],
};
const DATE_COLUMNS = new Set(['ts', 'ingested_at', 'first_seen_at', 'last_seen_at']);

export interface ClickHouseReaderOptions {
  baseUrl: string;
  user: string;
  password?: string;
  timeoutCapMs?: number;
  fetch?: typeof fetch;
}

/** 고정 문장 질의만 하는 읽기 원천. 단위 시험은 가짜 구현을 넣는다 */
export interface ClickHouseRows {
  rows<T = Record<string, unknown>>(sql: string, params?: Readonly<Record<string, string>>): Promise<T[]>;
}

/** 적재 진행을 볼 토픽(services/inv-ingest/src/worker.ts의 INV_TOPICS와 같다). 서비스 사이 import 대신 여기 고정한다 */
export const INV_PROGRESS_TOPICS = [
  'trade.purchase-sessions',
  'trade.seats',
  'trade.orders',
  'trade.payments',
  'trade.tickets',
  'telemetry.queue',
  'telemetry.purchase',
  'telemetry.behavior',
  'telemetry.trust-verdicts',
  'investigation.requests',
] as const;

export class ClickHouseReader {
  readonly #client: ExternalHttpClient;
  readonly #auth: Record<string, string>;

  constructor(o: ClickHouseReaderOptions) {
    this.#client = createExternalHttpClient({
      provider: 'clickhouse',
      baseUrl: o.baseUrl,
      timeoutCapMs: o.timeoutCapMs ?? 60_000,
      ...(o.fetch ? { fetch: o.fetch } : {}),
    });
    this.#auth = { 'x-clickhouse-user': o.user, 'x-clickhouse-key': o.password ?? '' };
  }

  async rows<T = Record<string, unknown>>(sql: string, params: Readonly<Record<string, string>> = {}): Promise<T[]> {
    const query = Object.fromEntries(Object.entries(params).map(([k, v]) => [`param_${k}`, v]));
    const res = await this.#client.request({
      method: 'POST',
      path: '/',
      query,
      headers: { ...this.#auth, 'content-type': 'text/plain; charset=utf-8' },
      body: `${sql} FORMAT JSON`,
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`ClickHouse ${res.status}: ${text.split('\n')[0]?.slice(0, 300) ?? ''}`);
    return (JSON.parse(text) as { data: T[] }).data;
  }
}

interface VersionRange {
  eventId: string;
  from: number | null;
  to: number;
}

/** 표 하나에서 판 범위의 행을 읽는다. DateTime64 칸은 toUnixTimestamp64Milli로 정수 밀리초가 된다 */
async function loadRange(reader: ClickHouseRows, table: HashedTable, o: VersionRange): Promise<Row[]> {
  // 안쪽에서 밀리초로 바꾼 칸 이름을 ts_ms처럼 다르게 두어 WHERE의 원래 칸을 가리지 않게 한다.
  const inner = HASH_COLUMNS[table].map((c) => (DATE_COLUMNS.has(c) ? `toUnixTimestamp64Milli(${c}) AS ${c}_ms` : c)).join(', ');
  const outer = HASH_COLUMNS[table].map((c) => (DATE_COLUMNS.has(c) ? `${c}_ms AS ${c}` : c)).join(', ');
  const where = ['event_id = {eventId:String}', 'ingested_at <= fromUnixTimestamp64Milli({toMs:Int64})'];
  const params: Record<string, string> = { eventId: o.eventId, toMs: String(o.to) };
  if (o.from !== null) {
    where.push('ingested_at > fromUnixTimestamp64Milli({fromMs:Int64})');
    params.fromMs = String(o.from);
  }
  return reader.rows<Row>(
    `SELECT ${outer} FROM (SELECT ${inner} FROM inv.${table} FINAL WHERE ${where.join(' AND ')}) ORDER BY ${SORT_KEYS[table].join(', ')}`,
    params,
  );
}

async function loadTables<T extends HashedTable>(reader: ClickHouseRows, tables: readonly T[], o: VersionRange): Promise<Record<T, Row[]>> {
  const out = {} as Record<T, Row[]>;
  for (const table of tables) out[table] = await loadRange(reader, table, o);
  return out;
}

/** 판 범위의 표 넷을 읽는다 */
export const loadSnapshotTables = (reader: ClickHouseRows, o: VersionRange): Promise<Record<SnapshotTable, Row[]>> => loadTables(reader, SNAPSHOT_TABLES, o);

/** 원래 IP와 행동 요약을 없앤 뒤 남은 판 범위의 표 셋을 읽는다(ADR-0668 결정 5) */
export const loadReducedTables = (reader: ClickHouseRows, o: VersionRange): Promise<Record<ReducedTable, Row[]>> => loadTables(reader, REDUCED_TABLES, o);

/**
 * 후보 계산이 읽을 요청 표. 원래 기록을 지운 회차는 줄인 기록을 읽는다. 규칙은 IP가 같은지만 보므로 답이 같다(FX-T27).
 * 옮기는 동안에는 두 표에 함께 있고, 줄인 뒤에 늦게 온 요청 몇 건만 원래 표에 있을 수도 있어 줄이 많은 쪽을 읽는다.
 */
async function requestSource(reader: ClickHouseRows, eventId: string): Promise<{ table: string; ipColumn: string }> {
  const countOf = async (table: string): Promise<number> => {
    const rows = await reader.rows<{ n: number | string }>(`SELECT count() AS n FROM inv.${table} WHERE event_id = {eventId:String}`, { eventId });
    return Number(rows[0]?.n ?? 0);
  };
  const [raw, reduced] = [await countOf('inv_request'), await countOf('inv_request_reduced')];
  return raw >= reduced ? { table: 'inv_request', ipColumn: 'IPv6NumToString(ip)' } : { table: 'inv_request_reduced', ipColumn: 'ip_ref' };
}

/** 판 읽기 경계를 검사한다. 고정 시각은 유한해야 하고, 범위 시작은 그보다 앞서야 한다 */
function assertReadRange(o: { frozenAtMs: number; rangeFromMs: number | null }): void {
  if (!Number.isFinite(o.frozenAtMs)) throw new Error('후보 읽기: frozenAtMs가 유한한 밀리초가 아니다');
  if (o.rangeFromMs !== null) {
    if (!Number.isFinite(o.rangeFromMs)) throw new Error('후보 읽기: rangeFromMs가 유한한 밀리초가 아니다');
    if (o.rangeFromMs >= o.frozenAtMs) throw new Error('후보 읽기: rangeFromMs는 frozenAtMs보다 작아야 한다');
  }
}

/**
 * 고정 판 범위의 후보 계산 입력을 읽는다. 범위는 `range_from < ingested_at <= frozen_at`이다(docs/features/forensic-replay.md §6.7.2).
 * 행동 요약(inv_behavior)은 읽지 않는다(ADR-0173 결정 5).
 * inv_link는 키마다 가장 이른 적재 행이 그 판의 행이지만, 처음·마지막으로 본 시각은 그 키로 들어온
 * 모든 사건의 최솟값·최댓값으로 읽는다(늦게 적재된 더 이른 사건도 first_seen_at을 당긴다). 표 DDL은 바꾸지 않는다.
 */
export async function loadClusterInput(
  reader: ClickHouseRows,
  o: {
    eventId: string;
    frozenAtMs: number;
    rangeFromMs: number | null;
    saleStartMs: number;
    limitPerPerson: number;
    snapshotVersion: number;
    rules?: RuleSet;
    posts?: readonly ExternalPost[];
  },
): Promise<ClusterInput> {
  assertReadRange(o);
  const eventId = o.eventId;
  const range: Record<string, string> = { eventId, frozenMs: String(o.frozenAtMs) };
  if (o.rangeFromMs !== null) range.fromMs = String(o.rangeFromMs);
  const inRange = (column = 'ingested_at') => [
    `${column} <= fromUnixTimestamp64Milli({frozenMs:Int64})`,
    ...(o.rangeFromMs !== null ? [`${column} > fromUnixTimestamp64Milli({fromMs:Int64})`] : []),
  ];
  const rawLinks = await reader.rows<{
    kind: ClusterLink['kind'];
    value: string;
    account_id: string;
    journey_id: string;
    first_seen_at: number;
    last_seen_at: number;
  }>(
    // 키마다 (그 판까지 적재된) 모든 사건의 처음·마지막 시각을 모은다. 판의 행은 가장 이른 적재 행이 갖는다(HAVING).
    `SELECT kind, value, account_id, journey_id,
            toUnixTimestamp64Milli(min(first_seen_at)) AS first_seen_at,
            toUnixTimestamp64Milli(max(last_seen_at)) AS last_seen_at
       FROM inv.inv_link
      WHERE event_id = {eventId:String} AND (account_id != '' OR journey_id != '')
        AND kind IN ('ACCOUNT', 'DEVICE', 'CONTACT', 'PAYMENT_METHOD', 'IDENTITY_CONFLICT')
        AND ingested_at <= fromUnixTimestamp64Milli({frozenMs:Int64})
      GROUP BY kind, value, account_id, journey_id
      ${o.rangeFromMs !== null ? 'HAVING max(ingested_at) > fromUnixTimestamp64Milli({fromMs:Int64})' : ''}
      ORDER BY kind, value, account_id`,
    range,
  );
  const source = await requestSource(reader, eventId);
  const rawRequests = await reader.rows<{ account_id: string; ip: string; net_class: string; asn: number; ts: number }>(
    `SELECT account_id, ${source.ipColumn} AS ip, net_class, asn, toUnixTimestamp64Milli(ts) AS ts
       FROM inv.${source.table} FINAL
      WHERE event_id = {eventId:String} AND account_id != '' AND ${inRange().join(' AND ')}
      ORDER BY ts, account_id`,
    range,
  );
  const rawSteps = await reader.rows<{
    account_id: string;
    journey_id: string;
    step: string;
    ts: number;
    queue_entry_id: string;
    seat_ids: string[];
    order_id: string;
    purchase_session_id: string;
    payment_method_ref: string;
    ref_missing: number;
    ticket_id: string;
    source_key: string;
    result: string;
  }>(
    `SELECT account_id, journey_id, step, toUnixTimestamp64Milli(ts) AS ts, queue_entry_id, seat_ids, order_id, purchase_session_id,
            payment_method_ref, ref_missing, ticket_id, source_key, result
       FROM inv.inv_step FINAL
      WHERE event_id = {eventId:String} AND ${inRange().join(' AND ')}
      ORDER BY ts, source_key`,
    range,
  );
  const links: ClusterLink[] = rawLinks.map((r) => ({
    kind: r.kind,
    value: r.value,
    accountId: r.account_id,
    journeyId: r.journey_id,
    firstSeenAt: Number(r.first_seen_at),
    lastSeenAt: Number(r.last_seen_at),
  }));
  const requests: ClusterRequest[] = rawRequests.map((r) => ({
    accountId: r.account_id,
    ip: r.ip,
    netClass: r.net_class,
    asn: Number(r.asn),
    ts: Number(r.ts),
  }));
  const steps: ClusterStep[] = rawSteps.map((r) => ({
    accountId: r.account_id,
    journeyId: r.journey_id,
    step: r.step,
    ts: Number(r.ts),
    queueEntryId: r.queue_entry_id,
    seatIds: r.seat_ids ?? [],
    orderId: r.order_id,
    purchaseSessionId: r.purchase_session_id,
    paymentMethodRef: r.payment_method_ref,
    refMissing: Number(r.ref_missing) === 1,
    ticketId: r.ticket_id,
    sourceKey: r.source_key,
    result: r.result,
  }));
  // 적재된 행은 QUEUE_ENTER·ADMIT·HOLD_TRY의 계정 칸이 비어 있고(원천에 accountId가 없다),
  // PAY_TRY는 주문으로만 계정을 안다. 읽는 쪽에서 여정·주문으로 이어 후보 대상이 되게 한다.
  const resolved = resolveClusterRefs({ links, steps });
  // 계정을 끝내 모르는 연결(여정에 계정 링크가 없는 PID 등)은 계정 묶음에 쓸 수 없다. computeClusters는 빈 계정을 거절한다.
  const linksWithAccount = resolved.links.filter((l) => l.accountId);
  return {
    eventId,
    snapshotVersion: o.snapshotVersion,
    ...(o.rules ? { rules: o.rules } : {}),
    limitPerPerson: o.limitPerPerson,
    saleStartMs: o.saleStartMs,
    links: [...linksWithAccount, ...resolved.paymentLinks],
    requests,
    steps: resolved.steps,
    posts: o.posts ?? [],
  };
}

/**
 * 그 회차의 적재 진행(밀리초)을 (토픽, 파티션)마다 읽고 가장 뒤진 파티션의 값을 돌려준다(§6.7.2 '기다리기', ADR-0464 결정 4·5).
 * 쓴 시각(ingested_at)이 아니라 읽은 레코드의 시각(read_to)으로 잰다. 밀린 작업자가 옛 기록을 지금 실어도 따라온 것으로 보지 않는다.
 * 파티션은 차례대로 읽히므로 파티션 전체 행(event_id 빈 행)의 값을 쓰되, 그 회차의 행이 있는 파티션만 센다.
 * 값을 모르는 파티션은 빼지 않고 0(아직 못 읽음)으로 본다. 빼면 이른 고정이 된다.
 */
export async function ingestProgressAt(
  reader: ClickHouseRows,
  o: { eventId: string; topics?: readonly string[] },
): Promise<number> {
  if (!o.eventId) throw new Error('적재 진행: 회차 ID가 필요하다');
  const topics = o.topics ?? INV_PROGRESS_TOPICS;
  const allowed = new Set<string>(INV_PROGRESS_TOPICS);
  for (const topic of topics) if (!allowed.has(topic)) throw new Error(`적재 진행: 모르는 토픽 ${topic}`);
  if (!topics.length) return 0;
  const list = topics.map((topic) => `'${topic}'`).join(', ');
  const rows = await reader.rows<{ topic: string; partition: number; at: number | string | null }>(
    `SELECT topic, partition, toUnixTimestamp64Milli(maxIf(read_to, event_id = '')) AS at
       FROM inv.inv_ingest_progress
      WHERE topic IN (${list}) AND event_id IN ('', {eventId:String})
      GROUP BY topic, partition
     HAVING countIf(event_id = {eventId:String}) > 0`,
    { eventId: o.eventId },
  );
  const ats = rows.map((r) => {
    const at = Number(r.at);
    return Number.isFinite(at) ? at : 0;
  });
  return ats.length ? Math.min(...ats) : 0;
}
