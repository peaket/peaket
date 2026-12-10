// F-04-15-graph-source ops DB 노드 표 통합 시험(동결 로컬, LCH-310, F04G ③).
// 실제 PostgreSQL 18 컨테이너에 0064를 적용하고 fraud_graph_node의 부분 유일 인덱스·CHECK·CASCADE·권한을 본다.
// 정본: docs/data.md fraud_graph_node, docs/features/forensic-replay.md §6.7.8, ADR-0171.
// [ASVS v5.0.0-8.2.3] 사건·값별 노드 ID 대응표, 사건 삭제 CASCADE, 최소 권한.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, type Database } from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { DrizzleFraudGraphNodeStore, type GraphNodeRecord, type FraudGraphNodeStore } from '../src/modules/investigations/index.js';
import { startPostgres, type PostgresContainer } from './postgres.js';

const NOW = Date.parse('2026-12-10T12:00:00.000Z');
const CASE = '0194b270-0000-7000-8000-000000000001';
const CASE2 = '0194b270-0000-7000-8000-000000000002';
const EVENT = '0194b270-0000-7000-8000-000000000101';
const EVENT2 = '0194b270-0000-7000-8000-000000000102';
const CLUSTER = '0194b270-0000-7000-8000-000000000201';
const CLUSTER2 = '0194b270-0000-7000-8000-000000000202';
const ACTOR = '0194b270-0000-7000-8000-000000000301';

let container: PostgresContainer | undefined;
let db: Database;
let raw: pg.Client;
let store: FraudGraphNodeStore;

const nodeOf = (o: Pick<GraphNodeRecord, 'nodeId' | 'kind' | 'refValue'> & Partial<GraphNodeRecord>): GraphNodeRecord => ({
  caseId: CASE,
  sourceRequestId: null,
  ...o,
});

const insertCase = async (caseId: string, eventId: string, clusterId: string) => {
  await raw.query(
    `INSERT INTO fraud_case (id, event_id, cluster_id, status, reason_category, assignee_id, cancel_deadline_at, version, created_at)
     VALUES ($1, $2, $3, 'INVESTIGATING', 'MACRO_BOT', $4, $5, 1, $6)`,
    [caseId, eventId, clusterId, ACTOR, new Date(NOW + 86_400_000), new Date(NOW - 3_600_000)],
  );
};

const rawInsert = (o: { caseId?: string; nodeId?: string; kind: string; refValue: string; sourceRequestId?: string | null }) =>
  raw.query(
    `INSERT INTO fraud_graph_node (case_id, node_id, kind, ref_value, source_request_id, created_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [o.caseId ?? CASE, o.nodeId ?? randomUUID(), o.kind, o.refValue, o.sourceRequestId ?? null, new Date(NOW)],
  );

beforeAll(async () => {
  container = await startPostgres();
  await migrateOps(container.url);
  db = createDatabase({ url: container.url, applicationName: 'ops-svc-fraud-graph-nodes-it' });
  raw = new pg.Client({ connectionString: container.url });
  await raw.connect();
  store = new DrizzleFraudGraphNodeStore(db);
  await insertCase(CASE, EVENT, CLUSTER);
  await insertCase(CASE2, EVENT2, CLUSTER2);
}, 180_000);

afterAll(async () => {
  await raw?.end().catch(() => undefined);
  await db?.close().catch(() => undefined);
  container?.stop();
});

describe('F04G ③ 연결 그래프 노드 표(PostgreSQL)', () => {
  test('F04G ③ [ASVS v5.0.0-8.2.3] 같은 사건·값은 같은 nodeId이고 다른 사건·값은 다르며 목록은 빠진 행만 더한다', async () => {
    const account = nodeOf({ nodeId: randomUUID(), kind: 'ACCOUNT', refValue: 'acct-1' });
    const device = nodeOf({ nodeId: randomUUID(), kind: 'DEVICE', refValue: 'k1.abcdefghij' });
    const asn = nodeOf({ nodeId: randomUUID(), kind: 'ASN', refValue: '64500' });
    const ip = nodeOf({ nodeId: randomUUID(), kind: 'IP', refValue: '', sourceRequestId: 'req-1' });
    await store.sync(CASE, [account, device, asn, ip]);
    const first = await store.list(CASE);
    expect(first.map((n) => [n.kind, n.refValue, n.sourceRequestId])).toEqual(
      expect.arrayContaining([
        ['ACCOUNT', 'acct-1', null],
        ['DEVICE', 'k1.abcdefghij', null],
        ['ASN', '64500', null],
        ['IP', '', 'req-1'],
      ]),
    );

    // 같은 (종류,값)을 새 nodeId로 다시 넣어도 부분 유일 인덱스가 먼저 행을 지키고 sync는 기존 ID를 쓴다
    const duplicateIds = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    await store.sync(CASE, [
      nodeOf({ nodeId: duplicateIds[0]!, kind: 'ACCOUNT', refValue: 'acct-1' }),
      nodeOf({ nodeId: duplicateIds[1]!, kind: 'DEVICE', refValue: 'k1.abcdefghij' }),
      nodeOf({ nodeId: duplicateIds[2]!, kind: 'ASN', refValue: '64500' }),
      nodeOf({ nodeId: duplicateIds[3]!, kind: 'IP', refValue: '', sourceRequestId: 'req-1' }),
    ]);
    const second = await store.list(CASE);
    expect(second).toHaveLength(4);
    expect(second.map((n) => n.nodeId).sort()).toEqual([account.nodeId, device.nodeId, asn.nodeId, ip.nodeId].sort());
    expect(second.some((n) => duplicateIds.includes(n.nodeId))).toBe(false);

    // 다른 사건의 같은 값은 다른 nodeId다
    const otherIp = nodeOf({ caseId: CASE2, nodeId: randomUUID(), kind: 'IP', refValue: '', sourceRequestId: 'req-1' });
    await store.sync(CASE2, [nodeOf({ caseId: CASE2, nodeId: randomUUID(), kind: 'ACCOUNT', refValue: 'acct-1' }), otherIp]);
    const other = await store.list(CASE2);
    expect(other.find((n) => n.kind === 'ACCOUNT')!.nodeId).not.toBe(account.nodeId);
    expect(other.find((n) => n.kind === 'IP')!.nodeId).not.toBe(ip.nodeId);

    // IP 점만 source_request_id로 골라 내고, 다른 사건의 IP 점 ID는 이 사건에서 읽히지 않는다
    const ips = await store.listIps(CASE, [ip.nodeId, account.nodeId]);
    expect(ips).toHaveLength(1);
    expect(ips[0]).toMatchObject({ nodeId: ip.nodeId, sourceRequestId: 'req-1' });
    expect(await store.listIps(CASE, [otherIp.nodeId])).toEqual([]);
    expect(await store.listIps(CASE2, [otherIp.nodeId])).toHaveLength(1);
    expect(await store.listIps(CASE2, [otherIp.nodeId])).toContainEqual(expect.objectContaining({ nodeId: otherIp.nodeId, sourceRequestId: 'req-1' }));
  });

  test('F04G ③ [ASVS v5.0.0-8.2.3] 표는 여섯 종류·IP/비IP 값 규칙을 강제하고 사건을 지우면 CASCADE로 함께 지운다', async () => {
    await expect(rawInsert({ kind: 'PID', refValue: 'pid-1' })).rejects.toThrow();
    await expect(rawInsert({ kind: 'ACCOUNT', refValue: '' })).rejects.toThrow();
    await expect(rawInsert({ kind: 'ACCOUNT', refValue: 'acct-2', sourceRequestId: 'req-x' })).rejects.toThrow();
    await expect(rawInsert({ kind: 'IP', refValue: '203.0.113.0/24', sourceRequestId: 'req-y' })).rejects.toThrow();
    await expect(rawInsert({ kind: 'IP', refValue: '', sourceRequestId: null })).rejects.toThrow();
    // 부분 유일 인덱스: 같은 사건의 같은 (종류,값)·같은 IP 대표 요청은 한 행만
    await rawInsert({ kind: 'CONTACT', refValue: 'k2.klmnopqrst' });
    await expect(rawInsert({ kind: 'CONTACT', refValue: 'k2.klmnopqrst' })).rejects.toThrow();
    await rawInsert({ kind: 'IP', refValue: '', sourceRequestId: 'req-dup' });
    await expect(rawInsert({ kind: 'IP', refValue: '', sourceRequestId: 'req-dup' })).rejects.toThrow();

    // 사건 삭제는 그 사건의 점만 지운다
    await raw.query('DELETE FROM fraud_case WHERE id = $1', [CASE2]);
    expect(await store.list(CASE2)).toEqual([]);
    expect((await store.list(CASE)).length).toBeGreaterThan(0);
  });

  test('F04G ③ [ASVS v5.0.0-8.2.3] ops_app은 노드 표를 읽고 넣기만 하며 고치거나 지울 수 없다', async () => {
    const r = await raw.query(
      `SELECT has_table_privilege('ops_app', 'fraud_graph_node', 'SELECT') AS s,
              has_table_privilege('ops_app', 'fraud_graph_node', 'INSERT') AS i,
              has_table_privilege('ops_app', 'fraud_graph_node', 'UPDATE') AS u,
              has_table_privilege('ops_app', 'fraud_graph_node', 'DELETE') AS d,
              has_table_privilege('ops_app', 'fraud_graph_node', 'TRUNCATE') AS t`,
    );
    expect(r.rows[0]).toEqual({ s: true, i: true, u: false, d: false, t: false });
  });
});
