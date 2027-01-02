// 조사 기록을 나눠 1년 두기의 ops-svc 쪽(docs/features/forensic-replay.md §6.7.1, ADR-0668·0700, FX-T27).
// 줄이는 일은 services/inv-ingest/test/reduce.test.ts가, 실제 저장소는 test-int가 본다.
import { randomUUID } from 'node:crypto';
import { PROBLEM_TYPE_BASE } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { MemoryOpsAlertStore } from '../src/modules/alerts/index.js';
import {
  ClickHouseEvidenceInventory,
  ClickHouseFraudGraph,
  FraudGraphExpiredError,
  InvForensicsCli,
  InvForensicsSnapshotVerifier,
  keepReducedFromEnv,
  MemoryFraudGraphNodeStore,
  MemoryInvestigationStore,
  OpsFraudAlerts,
  SourceExpiryNotice,
  type FraudSnapshotRecord,
} from '../src/modules/investigations/index.js';
import { DAY, frozenEvent, hex, HOUR, NOW, SALE_ENDS, seedCase, startPostSale } from './post-sale-support.js';

/** 판매 끝에서 잰 보존 끝. 공연일은 판매 끝 하루 뒤다 */
const IP_ENDS = SALE_ENDS + 31 * DAY;
const ALL_ENDS = SALE_ENDS + 366 * DAY;

test('FX-T27 ⑧ 비우면 나눠 두고, 값을 잘못 적으면 짧은 쪽(30일에 모두)으로 본다', () => {
  expect([{}, { PEAKET_INV_KEEP_REDUCED: '' }, { PEAKET_INV_KEEP_REDUCED: 'on' }, { PEAKET_INV_KEEP_REDUCED: 'off' }, { PEAKET_INV_KEEP_REDUCED: 'yes' }].map(keepReducedFromEnv)).toEqual([true, true, true, false, false]);
});

describe('회차 머리에 보이는 지우는 때', () => {
  test.each([
    [true, new Date(IP_ENDS).toISOString(), new Date(ALL_ENDS).toISOString()],
    [false, null, new Date(IP_ENDS).toISOString()],
  ])('FX-T27 나눠 두기 %s이면 원래 IP를 지우는 때와 모두 지우는 때가 맞다', async (keepReduced, ipExpiresAt, sourceExpiresAt) => {
    const t = await startPostSale({ keepReduced });
    try {
      const eventId = await frozenEvent(t.store, { reduced: keepReduced });
      const r = await t.send('GET', `/v1/ops/events/${eventId}/fraud-overview`, t.investigator());
      expect(r.body).toMatchObject({ ipExpiresAt, sourceExpiresAt, ipRemovedAt: keepReduced ? new Date(NOW - DAY).toISOString() : null });
    } finally {
      await t.service.close();
    }
  });
});

describe('지우기 7일 전 안내', () => {
  const store = new MemoryInvestigationStore();
  const alertRows = new MemoryOpsAlertStore();
  let nowMs = NOW;
  let eventId = '';
  const notice = new SourceExpiryNotice({
    store,
    schedule: { get: async () => ({ opensAtMs: 0, saleEndsAtMs: SALE_ENDS, entryOpensAtMs: null, entryClosedAtMs: null }) },
    alerts: new OpsFraudAlerts(alertRows, () => nowMs),
    keepReduced: true,
    now: () => nowMs,
  });
  const at = async (ms: number): Promise<string[]> => {
    nowMs = ms;
    await notice.runOnce();
    return (await Promise.all(['fraud-ip-removal-7d', 'fraud-source-removal-7d'].map(async (kind) => (await alertRows.openKeys(kind)).map(() => kind)))).flat();
  };

  beforeAll(async () => {
    eventId = await frozenEvent(store);
    await seedCase(store, eventId, [randomUUID()]);
    await seedCase(store, eventId, [randomUUID()], 'CLEARED');
  });

  test('FX-T27 원래 IP와 전부를 지우기 7일 전부터 지울 때까지만 떠 있고, 열린 사건 수만 싣는다', async () => {
    expect(await at(IP_ENDS - 7 * DAY - 1)).toEqual([]);
    expect(await at(IP_ENDS - 7 * DAY)).toEqual(['fraud-ip-removal-7d']);
    expect(alertRows.alerts.at(-1)).toMatchObject({ severity: 'SEV3', detail: { eventId, caseCount: 1, dueAt: new Date(IP_ENDS).toISOString() } });
    expect(await at(IP_ENDS)).toEqual([]);
    expect(await at(ALL_ENDS - 1)).toEqual(['fraud-source-removal-7d']);
    expect(await at(ALL_ENDS)).toEqual([]);
  });
});

describe('원래 IP를 없앤 회차 읽기', () => {
  const scope = { caseId: randomUUID(), eventId: randomUUID(), accountIds: ['a', 'b'], ipRemoved: true };
  const sent: string[] = [];
  const reader = {
    async rows<T>(sql: string): Promise<T[]> {
      sent.push(sql);
      if (!sql.includes('min(request_id)')) return [];
      return ['a', 'b'].map((account_id) => ({ account_id, ip: 'Zm9vYmFyMTIzNDU2Nzg5MA', asn: 0, source_request_id: 'r1', first_seen_at_ms: NOW, last_seen_at_ms: NOW, n: 1 })) as T[];
    },
  };

  test('FX-T27 ① 연결 그래프는 줄인 표만 읽어 같은 IP를 한 점으로 잇고, 원래 값을 열 수 없다고 알린다', async () => {
    const graph = new ClickHouseFraudGraph({ reader, nodeStore: new MemoryFraudGraphNodeStore() });
    const view = await graph.graph(scope);
    const ips = view.nodes.filter((n) => n.kind === 'IP');
    expect(ips).toEqual([expect.objectContaining({ label: '주소 Zm9vYm', ipAvailable: false })]);
    expect(view.edges.filter((e) => e.kind === 'IP')).toHaveLength(2);
    expect(sent.some((sql) => /inv\.inv_request\b(?!_reduced)/.test(sql))).toBe(false);
    await expect(graph.revealIps(scope, [ips[0]!.nodeId])).rejects.toBeInstanceOf(FraudGraphExpiredError);
  });

  test('FX-T27 원래 IP 열기는 410이고 하루 한도를 쓰지 않는다', async () => {
    const t = await startPostSale();
    try {
      const c = await seedCase(t.store, await frozenEvent(t.store, { reduced: true }), [randomUUID()]);
      const r = await t.send('POST', `/v1/ops/fraud-cases/${c.caseId}/ip-reveals`, t.investigator(), { nodeIds: ['n1'], reason: '수사기관 요청 확인' });
      expect([r.status, r.body.type]).toEqual([410, `${PROBLEM_TYPE_BASE}investigation-source-expired`]);
    } finally {
      await t.service.close();
    }
  });

  test('FX-T27 증거 묶음은 남은 세 표만 읽고, 파일에 원래 IP와 행동 요약이 없다', async () => {
    const store = new MemoryInvestigationStore();
    const eventId = await frozenEvent(store, { reduced: true });
    const read: string[] = [];
    const inventory = new ClickHouseEvidenceInventory({ snapshots: store, reader: { rows: async () => [], bytes: async (sql: string) => (read.push(sql), new Uint8Array([1])) } });
    const out = await inventory.read({ eventId, accountIds: ['a'], fromMs: 0, toMs: NOW, snapshotVersions: [1], need: 'ARROW' });
    expect(out.files.map((f) => f.table)).toEqual(['inv_request_reduced', 'inv_step', 'inv_link']);
    for (const sql of read) expect(sql).not.toMatch(/inv\.inv_request\b(?!_reduced)|inv_behavior|t\.ip AS|ja4/);
  });
});

test('FX-T27 ⑥ 하루 검증은 줄인 판이면 줄인 해시로 견주고, 달라진 표를 짚는다', async () => {
  const snapshot: FraudSnapshotRecord = {
    eventId: randomUUID(),
    version: 2,
    frozenAtMs: NOW - HOUR,
    invHash: hex('a'),
    prevHash: null,
    tableHashes: { inv_request: hex('1') },
    rowCounts: { inv_request: 1 },
    rangeFromMs: null,
    late: false,
    verifyStatus: null,
    verifiedAtMs: null,
    reduced: { atMs: NOW, hash: hex('b'), tableHashes: { inv_step: hex('2') }, rowCounts: {} },
  };
  const commands: string[][] = [];
  const verifierWith = (answer: object) =>
    new InvForensicsSnapshotVerifier({
      cli: new InvForensicsCli({
        scriptPath: '/cli.js',
        env: {},
        spawn: async (i) => (commands.push([...i.command]), { code: 0, signal: null, stdout: `${JSON.stringify(answer)}\n`, stderr: '', timedOut: false }),
      }),
    });
  expect(await verifierWith({ reducedHash: hex('b'), tableHashes: { inv_step: hex('2') } }).verify(snapshot)).toEqual({ ok: true, mismatchedTables: [] });
  expect(commands[0]!.slice(2)).toEqual(['reduced-snapshot', '--event', snapshot.eventId, '--version', '2', '--original-hash', hex('a'), '--frozen-at', new Date(NOW - HOUR).toISOString()]);
  expect(await verifierWith({ reducedHash: hex('c'), tableHashes: { inv_step: hex('3') } }).verify(snapshot)).toEqual({ ok: false, mismatchedTables: ['inv_step'] });
});
