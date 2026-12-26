// O-T54 SW-07 예외 통과 시험: 좌석 표시 찾기·사유·기록(계획 FIX-scanner-web-2026-12-23 §2 judge/override.ts).
// 정본: docs/features/offline-gate.md §9.1 '예외 통과'(기기 안 목록, 사유 다섯, 메모 100자)·§6.4 '쓰는 차례'·§6.5, openapi ScanEvent, ADR-0521 결정 3.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { EntryState, PackageState } from '../src/entities/event-package/model/package-state.ts';
import { MemoryPackageStore } from '../src/entities/event-package/model/package-store.ts';
import { MemoryScanQueue, type ScanQueueRecord } from '../src/entities/scan-record/model/scan-queue.ts';
import { EVENT, QR_MS, SESSION, stateOf, ticketOf, vectorOf } from './scanner-fixture.ts';

interface Found {
  ticketId: string;
  seatLabel: string;
  gateZone: string;
  blocked?: boolean;
  entered?: boolean;
}
interface RunOverrideInput {
  ticketId: string;
  reason: string;
  note?: string;
  state: PackageState;
  store: MemoryPackageStore;
  queue: MemoryScanQueue;
  nowMs: number;
  clockOffsetMs: number;
  scannerSessionId: string;
  id?: () => string;
}
type RunOverrideResult = { recorded: boolean; outcome?: Record<string, unknown>; state?: PackageState };
interface OverrideModule {
  OVERRIDE_REASONS: readonly { code: string; label: string }[];
  findOverrideTickets(state: PackageState, query: string, limit?: number): Found[];
  runOverride(i: RunOverrideInput): Promise<RunOverrideResult>;
}
const MODULE = '../src/features/ticket-scan/model/override.ts';
async function mod(): Promise<OverrideModule> {
  const m = (await import(MODULE).catch(() => ({}))) as Partial<OverrideModule>;
  assert.equal(typeof m.runOverride, 'function', `${MODULE}의 runOverride가 없다`);
  assert.equal(typeof m.findOverrideTickets, 'function', `${MODULE}의 findOverrideTickets가 없다`);
  return m as OverrideModule;
}

const id = (n: number) => `0190f3a1-7c2e-7a00-8b2a-${String(n).padStart(12, '0')}`;
const T1 = id(1);
const T2 = id(2);
const T3 = id(3);
const entry: EntryState = { lastDirection: 'IN', lastAtMs: QR_MS - 600_000, gateZone: '서문', source: 'CHANGES' };
const listed = () =>
  stateOf({
    tickets: [
      ticketOf(T1, undefined, { seatLabel: 'R구역 12열 7번', gateZone: '서문' }),
      ticketOf(T2, undefined, { seatLabel: 'VIP구역 1열 7번', status: 'CANCEL_REQUESTED' }),
      ticketOf(T3, undefined, { seatLabel: 'R구역 12열 8번' }),
    ],
    entries: [[T3, entry]],
    lastSeq: 40,
    versionVector: vectorOf({ seq: 47 }),
  });
async function stage(state = listed(), queue = new MemoryScanQueue(), store = new MemoryPackageStore()) {
  await store.save(state);
  const input = (over: Partial<RunOverrideInput> = {}): RunOverrideInput => ({
    ticketId: T1,
    reason: 'OVERRIDE_PHONE_DEAD',
    state,
    store,
    queue,
    nowMs: QR_MS,
    clockOffsetMs: 400,
    scannerSessionId: SESSION,
    ...over,
  });
  const bodies = async () => (await queue.due(Number.MAX_SAFE_INTEGER, 100)).map((r) => JSON.parse(r.payload) as Record<string, unknown>);
  return { state, store, queue, input, bodies };
}

test('O-T54 SW-07 ① 사유는 정본의 다섯이고 코드는 계약(ScanEvent.reason)의 값이다', async () => {
  const m = await mod();
  assert.deepEqual(
    m.OVERRIDE_REASONS.map((r) => [r.code, r.label]),
    [
      ['OVERRIDE_CAMERA', '카메라 고장'],
      ['OVERRIDE_PHONE_DEAD', '휴대폰 방전'],
      ['OVERRIDE_KEY_UNKNOWN', '키 미반영'],
      ['OVERRIDE_BOOTH_OFFLINE', '부스 통신 두절'],
      ['OVERRIDE_OTHER', '기타'],
    ],
  );
});

test('O-T54 SW-07 ② 좌석 표시를 공백·대소문자를 무시한 부분 일치로 찾고, 빈 검색과 없는 좌석은 빈 목록이다', async () => {
  const m = await mod();
  const ids = (q: string) => m.findOverrideTickets(listed(), q).map((x) => x.ticketId).sort();
  assert.deepEqual(ids('r구역12열7'), [T1]);
  assert.deepEqual(ids('  R구역  12열 '), [T1, T3]);
  assert.deepEqual(ids('vip'), [T2]);
  assert.deepEqual(ids(''), []);
  assert.deepEqual(ids('   '), []);
  assert.deepEqual(ids('Z구역'), []);
  const [first] = m.findOverrideTickets(listed(), 'R구역 12열 7');
  assert.deepEqual([first!.seatLabel, first!.gateZone], ['R구역 12열 7번', '서문']);
});

test('O-T54 SW-07 ③ 취소 상태 셋은 blocked, 입장 기록이 있으면 entered이고 그 밖은 둘 다 아니다', async () => {
  const m = await mod();
  for (const status of ['CANCEL_REQUESTED', 'REFUNDED', 'VOIDED']) {
    const [x] = m.findOverrideTickets(stateOf({ tickets: [ticketOf(T1, undefined, { status })] }), 'R구역');
    assert.equal(x?.blocked, true, status);
  }
  const by = new Map(m.findOverrideTickets(listed(), '구역').map((x) => [x.ticketId, x]));
  assert.deepEqual([by.get(T1)!.blocked ?? false, by.get(T1)!.entered ?? false], [false, false]);
  assert.deepEqual([by.get(T3)!.blocked ?? false, by.get(T3)!.entered], [false, true]);
});

test('O-T54 SW-07 ④ 찾은 티켓이 11장이어도 기본 10장까지, limit을 주면 그만큼만 준다', async () => {
  const m = await mod();
  const of = (n: number) => stateOf({ tickets: Array.from({ length: n }, (_, i) => ticketOf(id(100 + i), undefined, { seatLabel: `S구역 1열 ${i + 1}번` })) });
  assert.equal(m.findOverrideTickets(of(10), 'S구역').length, 10);
  assert.equal(m.findOverrideTickets(of(11), 'S구역').length, 10);
  assert.equal(m.findOverrideTickets(of(11), 'S구역', 3).length, 3);
});

test('O-T54 SW-07 ⑤ 기록은 계약의 칸으로 큐에 남고(QR 칸 없음), 입장 상태를 LOCAL로 바꿔 저장한다. 구역은 이 기기의 배치 구역이다', async () => {
  const m = await mod();
  const s = await stage();
  const r = await m.runOverride(s.input({ note: '배터리 0%', id: () => 'ov-1' }));
  assert.equal(r.recorded, true);
  assert.deepEqual([r.outcome?.result, r.outcome?.ticketId, r.outcome?.seatLabel], ['PASS', T1, 'R구역 12열 7번']);
  assert.deepEqual(await s.bodies(), [
    {
      id: 'ov-1',
      eventId: EVENT,
      ticketId: T1,
      scannerSessionId: SESSION,
      direction: 'IN',
      method: 'OVERRIDE',
      result: 'PASS',
      reason: 'OVERRIDE_PHONE_DEAD',
      overrideNote: '배터리 0%',
      gateZone: '동문',
      scannedAtDevice: new Date(QR_MS + 400).toISOString(),
      clockOffsetMs: 400,
      knownSeq: 40,
      deviceSeq: 1,
      versionVector: vectorOf({ seq: 47 }),
    },
  ]);
  const want = { lastDirection: 'IN', lastAtMs: QR_MS + 400, gateZone: '동문', source: 'LOCAL' };
  assert.deepEqual(r.state?.entries.get(T1), want);
  assert.deepEqual((await s.store.load())!.entries.get(T1), want);
  assert.equal(s.state.entries.has(T1), false, '넘긴 상태는 그대로다');
});

test('O-T54 SW-07 ⑥ 메모는 100자까지 그대로, 101자는 앞 100자만 싣고, 비면 칸을 두지 않는다', async () => {
  const m = await mod();
  const s = await stage();
  await m.runOverride(s.input({ note: '가'.repeat(100) }));
  await m.runOverride(s.input({ note: `${'나'.repeat(100)}다` }));
  await m.runOverride(s.input({ note: '' }));
  const byseq = (await s.bodies()).sort((a, b) => Number(a.deviceSeq) - Number(b.deviceSeq));
  assert.deepEqual(byseq.map((b) => b.overrideNote), ['가'.repeat(100), '나'.repeat(100), undefined]);
  assert.equal('overrideNote' in byseq[2]!, false);
});

test('O-T54 SW-07 ⑦ 취소 티켓과 목록에 없는 티켓은 던지지 않고 recorded 거짓이며 큐에 쓰지 않는다', async () => {
  const m = await mod();
  const s = await stage();
  for (const ticketId of [T2, id(999)]) {
    assert.equal((await m.runOverride(s.input({ ticketId }))).recorded, false);
  }
  assert.equal(await s.queue.count(), 0);
  assert.equal((await s.store.load())!.entries.has(T2), false);
});

test('O-T54 SW-07 ⑧ 이미 입장한 티켓도 예외 통과로 기록하고, 퇴장 모드 기기의 방향은 OUT이다', async () => {
  const m = await mod();
  const s = await stage();
  assert.equal((await m.runOverride(s.input({ ticketId: T3 }))).recorded, true);
  const out = await stage({ ...listed(), placement: { gateZone: '동문', mode: 'OUT', version: 1 } });
  await m.runOverride(out.input({ ticketId: T3 }));
  assert.deepEqual((await out.bodies()).map((b) => [b.direction, b.method, b.result]), [['OUT', 'OVERRIDE', 'PASS']]);
});

/** 큐 쓰기가 실패하는 큐(IndexedDB strict 쓰기 실패 주입) */
class BrokenQueue extends MemoryScanQueue {
  override async put(_r: ScanQueueRecord): Promise<void> {
    throw new Error('시험이 넣은 쓰기 실패');
  }
}
/** 기기 일련번호를 올리지 못하는 저장소 */
class BrokenSeqStore extends MemoryPackageStore {
  override async nextDeviceSeq(): Promise<number> {
    throw new Error('시험이 넣은 일련번호 실패');
  }
}

test('O-T54 SW-07 ⑨ 큐 쓰기나 기기 일련번호가 실패하면 recorded 거짓이고 입장 상태가 그대로다', async () => {
  const m = await mod();
  for (const s of [await stage(listed(), new BrokenQueue()), await stage(listed(), new MemoryScanQueue(), new BrokenSeqStore())]) {
    const r = await m.runOverride(s.input());
    assert.equal(r.recorded, false);
    assert.equal((await s.store.load())!.entries.has(T1), false);
    assert.equal(await s.queue.count(), 0);
  }
});
