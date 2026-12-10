// F-04-15-graph-source ClickHouse `inv` 통합 시험(동결 로컬, LCH-310, F04G ①~⑤).
// 실제 ClickHouse 24.12 컨테이너에 inv_request·inv_link를 만들고 어댑터가 회차·활성 계정 범위로 점·선을 만드는지 본다.
// 정본: docs/features/forensic-replay.md §6.7.1·§6.7.8, docs/api/openapi.yaml FraudCaseGraph, docs/data.md inv 표,
// data/clickhouse/inv/0001_inv_tables.sql, ADR-0171. [ASVS v5.0.0-8.1.2] 가림, [ASVS v5.0.0-8.2.3] 사건 범위,
// [ASVS v5.0.0-2.1.3] 상한·자르기.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  ClickHouseFraudGraph,
  ClickHouseGraphReader,
  FraudGraphExpiredError,
  MemoryFraudGraphNodeStore,
} from '../src/modules/investigations/index.js';
import { type ClickHouseContainer, startClickHouse } from './clickhouse.js';

const MINUTE = 60_000;
const T0 = Date.parse('2026-12-01T10:00:00.000Z');
const DAY = 86_400_000;
const ID = (n: number) => `0194b280-0000-7000-8000-${String(n).padStart(12, '0')}`;
const E1 = ID(0x101);
const E2 = ID(0x102);
const E4 = ID(0x104);
const E5 = ID(0x105);
const E4B = ID(0x106);
const E7 = ID(0x107);
const E8 = ID(0x108);
const C1 = ID(0x201);
const C2 = ID(0x202);
const C4 = ID(0x204);
const C4B = ID(0x206);
const C5 = ID(0x205);
const C7 = ID(0x207);
const C8 = ID(0x208);
const A1 = ID(0x301);
const A2 = ID(0x302);
const A3 = ID(0x303);
const A4 = ID(0x304);
const AOUT = ID(0x309);

const DDL = [
  'CREATE DATABASE IF NOT EXISTS inv',
  `CREATE TABLE IF NOT EXISTS inv.inv_request (
     event_id String, request_id String, ts DateTime64(3), ingested_at DateTime64(3), journey_id String,
     gateway LowCardinality(String), route_kind LowCardinality(String), status UInt16, account_id String,
     pid String, ip IPv6, asn UInt32, net_class LowCardinality(String), ja4 String, edge_bot_labels Array(String),
     device_ref String, retain_until DateTime64(3), ingest_rank UInt64
   ) ENGINE = MergeTree PARTITION BY event_id ORDER BY (event_id, request_id)`,
  `CREATE TABLE IF NOT EXISTS inv.inv_link (
     event_id String, kind LowCardinality(String), value String, account_id String, pid String, journey_id String,
     source LowCardinality(String), first_seen_at DateTime64(3), last_seen_at DateTime64(3),
     ingested_at DateTime64(3), retain_until DateTime64(3), ingest_rank UInt64
   ) ENGINE = MergeTree PARTITION BY event_id ORDER BY (event_id, kind, value, account_id, pid, journey_id)`,
];

let ch: ClickHouseContainer | undefined;

const q = (v: string): string => `'${v.replaceAll("'", "''")}'`;
const dt = (ms: number): string => `toDateTime64('${new Date(ms).toISOString().slice(0, 23).replace('T', ' ')}', 3, 'UTC')`;

interface ReqRow {
  event: string;
  request: string;
  ts: number;
  account: string;
  ip: string;
  asn: number;
  ja4?: string;
  pid?: string;
  journey?: string;
  device?: string;
}
interface LinkRow {
  event: string;
  kind: string;
  value: string;
  account: string;
  first: number;
  last: number;
}

const insertRequests = async (rows: readonly ReqRow[]): Promise<void> => {
  for (let i = 0; i < rows.length; i += 500) {
    const values = rows
      .slice(i, i + 500)
      .map(
        (r) =>
          `(${q(r.event)},${q(r.request)},${dt(r.ts)},${dt(r.ts)},${q(r.journey ?? '')},'GW_FAN','FAN_QUEUE',200,${q(r.account)},${q(r.pid ?? '')},${q(r.ip)},${r.asn},'OTHER',${q(r.ja4 ?? '')},emptyArrayString(),${q(r.device ?? '')},${dt(r.ts + 30 * DAY)},toUInt64(1))`,
      )
      .join(',');
    await ch!.exec(
      `INSERT INTO inv.inv_request (event_id, request_id, ts, ingested_at, journey_id, gateway, route_kind, status, account_id, pid, ip, asn, net_class, ja4, edge_bot_labels, device_ref, retain_until, ingest_rank) VALUES ${values}`,
    );
  }
};

const insertLinks = async (rows: readonly LinkRow[]): Promise<void> => {
  const values = rows
    .map(
      (r) =>
        `(${q(r.event)},${q(r.kind)},${q(r.value)},${q(r.account)},'','','trust',${dt(r.first)},${dt(r.last)},${dt(r.last)},${dt(r.last + 30 * DAY)},toUInt64(1))`,
    )
    .join(',');
  await ch!.exec(
    `INSERT INTO inv.inv_link (event_id, kind, value, account_id, pid, journey_id, source, first_seen_at, last_seen_at, ingested_at, retain_until, ingest_rank) VALUES ${values}`,
  );
};

const newGraph = (): ClickHouseFraudGraph => graphWithStore().graph;
const graphWithStore = (nodeStore = new MemoryFraudGraphNodeStore()): { graph: ClickHouseFraudGraph; nodeStore: MemoryFraudGraphNodeStore } => ({
  graph: new ClickHouseFraudGraph({
    reader: new ClickHouseGraphReader({ baseUrl: ch!.url, user: ch!.user, password: ch!.password }),
    nodeStore,
  }),
  nodeStore,
});

const scopeOf = (caseId: string, eventId: string, accountIds: readonly string[]) => ({ caseId, eventId, accountIds });
const SCOPE1 = scopeOf(C1, E1, [A1, A2]);

const labelsOf = (view: { readonly nodes: ReadonlyArray<{ readonly kind: string; readonly label: string }> }, kind: string): string[] =>
  view.nodes.filter((n) => n.kind === kind).map((n) => n.label);
const UUID4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

beforeAll(async () => {
  ch = await startClickHouse();
  for (const statement of DDL) await ch.exec(statement);
  const requests: ReqRow[] = [
    // E1: A1은 .45를 두 번, .46을 한 번 쓴다. JA4·PID·여정 ID는 응답에 나가면 안 된다
    { event: E1, request: 'r-e1-a1-45-1', ts: T0, account: A1, ip: '::ffff:203.0.113.45', asn: 64500, ja4: 'ja4-secret', pid: 'pid-secret', journey: 'jny-secret', device: 'k1.devicevalue1' },
    { event: E1, request: 'r-e1-a1-45-2', ts: T0 + 5_000, account: A1, ip: '::ffff:203.0.113.45', asn: 64500, ja4: 'ja4-secret', pid: 'pid-secret', journey: 'jny-secret' },
    { event: E1, request: 'r-e1-a1-46-1', ts: T0 + 6_000, account: A1, ip: '::ffff:203.0.113.46', asn: 64500 },
    // A2는 같은 .45와 IPv6, A2만 쓰는 .47
    { event: E1, request: 'r-e1-a2-45-1', ts: T0 + 7_000, account: A2, ip: '::ffff:203.0.113.45', asn: 64500 },
    { event: E1, request: 'r-e1-a2-v6-1', ts: T0 + 8_000, account: A2, ip: '2001:db8:abcd:12::1', asn: 0 },
    { event: E1, request: 'r-e1-a2-47-1', ts: T0 + 9_000, account: A2, ip: '::ffff:203.0.113.47', asn: 64501 },
    // 사건 계정이 아닌 계정
    { event: E1, request: 'r-e1-out-1', ts: T0 + 10_000, account: AOUT, ip: '::ffff:198.51.100.7', asn: 64999 },
    // 다른 회차: 같은 계정 A1도 읽지 않는다
    { event: E2, request: 'r-e2-a1-1', ts: T0 + MINUTE, account: A1, ip: '::ffff:198.51.100.10', asn: 64500 },
    { event: E2, request: 'r-e2-out-1', ts: T0 + MINUTE + 1, account: AOUT, ip: '::ffff:198.51.100.99', asn: 64999 },
    // 다른 사건의 같은 값
    { event: E5, request: 'r-e5-a1-45-1', ts: T0 + 2 * MINUTE, account: A1, ip: '::ffff:203.0.113.45', asn: 64500 },
    // 사건 계정이 아닌 계정만 있는 회차(범위 밖 값은 읽지 않는다)
    { event: E8, request: 'r-e8-out-1', ts: T0 + 3 * MINUTE, account: AOUT, ip: '::ffff:192.0.2.10', asn: 64500 },
  ];
  // 2,001점·1,999점 자르기: ASN 0은 ASN 점을 만들지 않는다
  const bulk = (event: string, count: number): ReqRow[] =>
    Array.from({ length: count }, (_, i) => ({ event, request: `r-${event.slice(-3)}-${i}`, ts: T0 + i, account: A4, ip: `10.${Math.floor(i / 256)}.${i % 256}.1`, asn: 0 }));
  requests.push(...bulk(E4, 2_001), ...bulk(E4B, 1_999));
  await insertRequests(requests);
  await insertLinks([
    { event: E1, kind: 'DEVICE', value: 'k1.abcdefghij', account: A1, first: T0, last: T0 + 5_000 },
    { event: E1, kind: 'CONTACT', value: 'k2.klmnopqrst', account: A2, first: T0 + 7_000, last: T0 + 7_000 },
    { event: E1, kind: 'PAYMENT_METHOD', value: 'k3.uvwxyz0123', account: A1, first: T0, last: T0 + 6_000 },
    { event: E1, kind: 'PID', value: 'pid-raw-1', account: A1, first: T0, last: T0 + 5_000 },
    { event: E1, kind: 'ACCOUNT', value: A2, account: A1, first: T0, last: T0 + 7_000 },
    { event: E1, kind: 'IDENTITY_CONFLICT', value: `${A1}:${A3}`, account: A1, first: T0 - 2 * MINUTE, last: T0 - MINUTE },
    { event: E2, kind: 'DEVICE', value: 'k1.abcdefghij', account: AOUT, first: T0, last: T0 },
  ]);
}, 180_000);

afterAll(() => {
  ch?.stop();
});

describe('F-04-15-graph-source ClickHouse inv', () => {
  test('F04G ① [ASVS v5.0.0-8.1.2] inv에서 점·선을 만들고 IP·가명을 가리며 원문 IP·JA4·PID·여정 ID를 내지 않는다', async () => {
    const { graph, nodeStore } = graphWithStore();
    const view = await graph.graph(SCOPE1);
    expect(labelsOf(view, 'ACCOUNT')).toEqual([A1, A2, A3]);
    expect(view.nodes.find((n) => n.kind === 'ACCOUNT' && n.label === A1)!.inCluster).toBe(true);
    expect(view.nodes.find((n) => n.kind === 'ACCOUNT' && n.label === A2)!.inCluster).toBe(true);
    expect(view.nodes.find((n) => n.kind === 'ACCOUNT' && n.label === A3)!.inCluster).toBe(false);
    expect(labelsOf(view, 'IP')).toEqual(['2001:db8:abcd::/48', '203.0.113.0/24', '203.0.113.0/24', '203.0.113.0/24']);
    expect(labelsOf(view, 'ASN')).toEqual(['64500', '64501']);
    expect(view.nodes.find((n) => n.kind === 'DEVICE')!.label).toBe('abcdefgh');
    expect(view.nodes.find((n) => n.kind === 'CONTACT')!.label).toBe('klmnopqr');
    expect(view.nodes.find((n) => n.kind === 'PAYMENT_METHOD')!.label).toBe('uvwxyz01');
    expect(view.nodes.every((n) => UUID4.test(n.nodeId)), 'nodeId는 무작위 UUIDv4다').toBe(true);
    expect(view.truncated).toBe(false);

    // 선: 종류는 계약 여섯뿐이고 PID·ACCOUNT 선은 없다
    expect([...new Set(view.edges.map((e) => e.kind))].sort()).toEqual(['ASN', 'CONTACT', 'DEVICE', 'IDENTITY_CONFLICT', 'IP', 'PAYMENT_METHOD']);
    expect(view.edges.filter((e) => e.kind === 'IP').map((e) => e.count).sort((a, b) => a - b)).toEqual([1, 1, 1, 1, 2]);

    // 원문 IP·JA4·PID·여정 ID·가명 원문은 응답 어디에도 없다
    const payload = JSON.stringify(view);
    for (const secret of ['203.0.113.45', '203.0.113.46', '203.0.113.47', '::ffff', 'ja4-secret', 'pid-secret', 'jny-secret', 'k1.', 'k2.', 'k3.', '2001:db8:abcd:12']) {
      expect(payload, secret).not.toContain(secret);
    }

    // 표에 저장한 IP 점의 대표 요청은 그 IP의 모든 요청 중 min(request_id)이고,
    // A1→.45 선의 처음·마지막 시각은 min(ts)·max(ts)다
    const records = await nodeStore.list(C1);
    expect(records.filter((r) => r.kind === 'IP')).toHaveLength(4);
    const ip45 = records.find((r) => r.kind === 'IP' && r.sourceRequestId === 'r-e1-a1-45-1');
    expect(ip45, '대표 요청 ID는 min이다').toBeDefined();
    const accountA1 = view.nodes.find((n) => n.kind === 'ACCOUNT' && n.label === A1)!;
    const edge45 = view.edges.find((e) => e.from === accountA1.nodeId && e.to === ip45!.nodeId)!;
    expect(edge45).toMatchObject({
      kind: 'IP',
      count: 2,
      firstSeenAt: new Date(T0).toISOString(),
      lastSeenAt: new Date(T0 + 5_000).toISOString(),
    });
  });

  test('F04G ② [ASVS v5.0.0-8.2.3] 사건 회차·활성 계정만 읽고 IDENTITY_CONFLICT 상대만 사건 밖 ACCOUNT로 보인다', async () => {
    const restricted = await newGraph().graph(scopeOf(C1, E1, [A1]));
    // 뺀 계정 A2는 점·선에 없고, 다른 회차 E2의 A1·AOUT 행도 읽지 않는다
    expect(labelsOf(restricted, 'ACCOUNT')).toEqual([A1, A3]);
    expect(restricted.nodes.find((n) => n.kind === 'ACCOUNT' && n.label === A3)!.inCluster).toBe(false);
    expect(restricted.nodes.some((n) => n.label === A2)).toBe(false);
    expect(restricted.nodes.some((n) => n.label === '2001:db8:abcd::/48')).toBe(false);
    expect(restricted.nodes.some((n) => n.label === '198.51.100.0/24')).toBe(false);
    expect(restricted.nodes.some((n) => n.kind === 'CONTACT')).toBe(false);
    expect(labelsOf(restricted, 'IP')).toEqual(['203.0.113.0/24', '203.0.113.0/24']);
    // A2의 ASN 64501은 A1 범위에 새지 않는다
    expect(labelsOf(restricted, 'ASN')).toEqual(['64500']);
    // 충돌 상대 A3만 사건 밖 계정이다
    const byId = new Map(restricted.nodes.map((n) => [n.nodeId, n]));
    const conflict = restricted.edges.find((e) => e.kind === 'IDENTITY_CONFLICT')!;
    expect([byId.get(conflict.from)!.label, byId.get(conflict.to)!.label].sort()).toEqual([A1, A3].sort());
    // PID·ACCOUNT 연결은 점 종류가 아니다
    expect(restricted.nodes.some((n) => n.kind === 'ACCOUNT' && n.label === A2)).toBe(false);
    expect(restricted.nodes.filter((n) => n.kind === 'ACCOUNT')).toHaveLength(2);
  });

  test('F04G ③ [ASVS v5.0.0-8.2.3] 같은 사건·값은 같은 nodeId이고 새 원천·다른 사건은 다른 ID를 쓴다', async () => {
    const graph = newGraph();
    const first = await graph.graph(SCOPE1);
    expect(await graph.graph(SCOPE1)).toEqual(first);
    const fresh = await newGraph();
    const second = await fresh.graph(SCOPE1);
    expect(labelsOf(second, 'ACCOUNT')).toEqual(labelsOf(first, 'ACCOUNT'));
    for (const label of [A1, A2, A3]) {
      expect(second.nodes.find((n) => n.label === label)!.nodeId, label).not.toBe(first.nodes.find((n) => n.label === label)!.nodeId);
    }
    // 같은 회차·값이라도 사건이 다르면 ID가 다르다
    const otherCase = await newGraph().graph(scopeOf(C2, E1, [A1, A2]));
    expect(otherCase.nodes.find((n) => n.label === A1)!.nodeId).not.toBe(first.nodes.find((n) => n.label === A1)!.nodeId);
    // 값에서 ID를 계산하지 않는다
    expect(first.nodes.every((n) => !n.nodeId.includes(A1) && !n.nodeId.includes('203.0.113') && !n.nodeId.includes('64500'))).toBe(true);
  });

  test('F04G ④ [ASVS v5.0.0-2.1.3] 점 2,001개는 2,000개에서 자르고 선은 남은 점만 가리키며 1,999개는 자르지 않는다', async () => {
    const big = await newGraph().graph(scopeOf(C4, E4, [A4]));
    expect(big.nodes).toHaveLength(2_000);
    expect(big.truncated).toBe(true);
    const kept = new Set(big.nodes.map((n) => n.nodeId));
    expect(big.edges.every((e) => kept.has(e.from) && kept.has(e.to)), '잘린 점을 가리키는 선이 있다').toBe(true);
    expect(big.edges).toHaveLength(1_999);
    const exact = await newGraph().graph(scopeOf(C4B, E4B, [A4]));
    expect(exact.nodes).toHaveLength(2_000);
    expect(exact.edges).toHaveLength(1_999);
    expect(exact.truncated).toBe(false);
  });

  test('F04G ⑤ [ASVS v5.0.0-16.2.5] IP 원문은 inv_request에서만 읽어 IPv4-mapped를 풀고 다른 사건·파기 요청·비IP 점은 주지 않는다', async () => {
    const graph = newGraph();
    const view = await graph.graph(SCOPE1);
    const ipIds = view.nodes.filter((n) => n.kind === 'IP').map((n) => n.nodeId);
    const items = await graph.revealIps(SCOPE1, ipIds);
    const ips = items.map((i) => i.ip);
    expect(ips.slice().sort()).toEqual(['2001:db8:abcd:12::1', '203.0.113.45', '203.0.113.46', '203.0.113.47']);
    expect(ips.some((ip) => ip.includes('::ffff:'))).toBe(false);
    expect(ips.find((ip) => ip.includes(':'))).toBe('2001:db8:abcd:12::1');

    // IP 점이 아닌 점은 원문을 주지 않는다
    const accountNode = view.nodes.find((n) => n.kind === 'ACCOUNT')!;
    await expect(graph.revealIps(SCOPE1, [accountNode.nodeId])).rejects.toBeInstanceOf(FraudGraphExpiredError);
    // 다른 사건의 점·빈 표·모르는 점도 없다
    const other = await newGraph().graph(scopeOf(C5, E5, [A1]));
    await expect(graph.revealIps(SCOPE1, [other.nodes.find((n) => n.kind === 'IP')!.nodeId])).rejects.toBeInstanceOf(FraudGraphExpiredError);
    await expect(newGraph().revealIps(SCOPE1, [randomUUID()])).rejects.toBeInstanceOf(FraudGraphExpiredError);

    // A2만 쓴 .47을 A1만 범위로 열면 410이다(부분 응답 없음)
    const id47 = items.find((i) => i.ip === '203.0.113.47')!.nodeId;
    await expect(graph.revealIps(scopeOf(C1, E1, [A1]), [id47])).rejects.toBeInstanceOf(FraudGraphExpiredError);
    // A1이 쓴 .45 점을 A2 범위로 열면 같은 IP를 쓴 활성 계정 A2 요청으로 대체한다
    const id45 = items.find((i) => i.ip === '203.0.113.45')!.nodeId;
    expect(await graph.revealIps(scopeOf(C1, E1, [A2]), [id45])).toEqual([{ nodeId: id45, ip: '203.0.113.45' }]);
  });

  test('F04G ⑩ [ASVS v5.0.0-8.1.2] 실제 inv가 0행이거나 사건 계정 행이 없으면 200 빈 그래프다', async () => {
    // 회차 E7은 inv_request·inv_link가 0행이다. 사건 계정 A1이 있어도 점을 만들지 않는다
    expect(await newGraph().graph(scopeOf(C7, E7, [A1]))).toEqual({ nodes: [], edges: [], truncated: false });
    // 회차 E8에는 범위 밖 AOUT 행만 있다. A1 범위에서는 여전히 빈 그래프다
    expect(await newGraph().graph(scopeOf(C8, E8, [A1]))).toEqual({ nodes: [], edges: [], truncated: false });
    // 같은 회차라도 AOUT이 범위에 있으면 그 계정의 점·IP가 보인다(0행이 아니라 범위 문제임을 확인)
    const outScope = await newGraph().graph(scopeOf(C8, E8, [AOUT]));
    expect(labelsOf(outScope, 'ACCOUNT')).toEqual([AOUT]);
    expect(labelsOf(outScope, 'IP')).toEqual(['192.0.2.0/24']);
    expect(outScope.edges.every((e) => e.kind === 'IP' || e.kind === 'ASN')).toBe(true);
  });
});
