// O-T54 SW-08 확인 스캔 시험: 한 번만·60초(verify-mode.ts), 판정 9단계 건너뛰기(judge.ts), 큐 기록과 입장 상태(scan-flow.ts), 판정 Worker 전달.
// 정본: docs/features/offline-gate.md §9.1 '확인 스캔'(다음 한 번, 60초, 입장 상태를 보지 않는다)·§6.4·§6.5, ADR-0521 결정 7, 계획 FIX-scanner-web-2026-12-23 §2.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { EntryState, PackageState } from '../src/entities/event-package/model/package-state.ts';
import { MemoryPackageStore } from '../src/entities/event-package/model/package-store.ts';
import { MemoryScanQueue } from '../src/entities/scan-record/model/scan-queue.ts';
import { EVENT, QR_MS, QR_SEC, qrText, SESSION, stateOf, ticketOf, walletKey } from './scanner-fixture.ts';

type Mode = 'ENTRY' | 'VERIFY';
interface VerifyModeLike {
  arm(nowMs: number): void;
  active(nowMs: number): boolean;
  cancel(): void;
  /** readAtMs: 그 프레임을 읽은 시각 */
  take(readAtMs: number): Mode;
  /** 판정하지 못한 확인 스캔(다시 찍기)을 되돌린다 */
  restore(): void;
}
const VERIFY_MODE = '../src/features/ticket-scan/model/verify-mode.ts';
async function verifyMode(): Promise<VerifyModeLike> {
  const m = (await import(VERIFY_MODE).catch(() => ({}))) as { VerifyMode?: new () => VerifyModeLike };
  assert.equal(typeof m.VerifyMode, 'function', `${VERIFY_MODE}의 VerifyMode가 없다`);
  return new m.VerifyMode!();
}
type Outcome = Record<string, unknown> & { result: string };
type JudgeInput = { raw: string; state: PackageState; nowMs: number; clockOffsetMs: number; mode?: Mode };
const judgeScan = async (i: JudgeInput): Promise<Outcome> => ((await import('../src/features/ticket-scan/model/judge.ts')) as unknown as { judgeScan(i: JudgeInput): Promise<Outcome> }).judgeScan(i); // type-escape: mode 칸은 구현 뒤 생긴다 SW-08
type RunInput = {
  raw: string;
  state: PackageState;
  store: MemoryPackageStore;
  queue: MemoryScanQueue;
  nowMs: number;
  clockOffsetMs: number;
  scannerSessionId: string;
  mode?: Mode;
  judge?: (i: Record<string, unknown>) => Promise<Outcome>;
};
const runScan = async (i: RunInput): Promise<{ outcome: Outcome; state: PackageState; recorded: boolean }> =>
  ((await import('../src/features/ticket-scan/model/scan-flow.ts')) as unknown as { runScan(i: RunInput): Promise<{ outcome: Outcome; state: PackageState; recorded: boolean }> }).runScan(i); // type-escape: mode 칸은 구현 뒤 생긴다 SW-08

const T = '0190f3a1-7c2e-7a00-8b2a-6c1d5e750001';
const key = await walletKey();
const raw = await qrText(key, { ticketId: T, timestampSec: QR_SEC });
const entry: EntryState = { lastDirection: 'IN', lastAtMs: QR_MS - 600_000, gateZone: '동문', source: 'CHANGES' };
const entered = (over: { status?: string; gateZone?: string; mode?: 'IN' | 'OUT'; reentryAllowed?: boolean } = {}) =>
  stateOf({
    tickets: [ticketOf(T, key, { ...(over.status ? { status: over.status } : {}), ...(over.gateZone ? { gateZone: over.gateZone } : {}) })],
    entries: [[T, entry]],
    reentryAllowed: over.reentryAllowed ?? false,
    placement: { gateZone: '동문', mode: over.mode ?? 'IN', version: 1 },
  });

test('O-T54 SW-08 ① 켠 뒤 59,999ms에는 확인 스캔이고 60,000ms 정각에는 입장 판정이다', async () => {
  const v = await verifyMode();
  assert.equal(v.active(1_000), false, '켜기 전');
  assert.equal(v.take(1_000), 'ENTRY', '켜기 전');
  v.arm(1_000);
  assert.equal(v.active(1_000), true);
  assert.equal(v.active(1_000 + 59_999), true);
  assert.equal(v.active(1_000 + 60_000), false);
  assert.equal(v.take(1_000 + 60_000), 'ENTRY');
  v.arm(1_000);
  assert.equal(v.take(1_000 + 59_999), 'VERIFY');
});

test('O-T54 SW-08 ② take는 한 번 쓰면 꺼지고, cancel은 바로 끄며, 다시 켜면 60초를 새로 센다', async () => {
  const v = await verifyMode();
  v.arm(0);
  assert.equal(v.take(10), 'VERIFY');
  assert.equal(v.active(11), false);
  assert.equal(v.take(11), 'ENTRY');
  v.arm(100);
  v.cancel();
  assert.equal(v.take(101), 'ENTRY');
  v.arm(0);
  v.arm(50_000);
  assert.equal(v.active(109_999), true);
  assert.equal(v.active(110_000), false);
});

test('O-T54 SW-08 ③ 확인 스캔 판정은 이미 입장한 티켓도 통과다(재입장 불허·허용, 퇴장 모드에 기록 없음)', async () => {
  assert.equal((await judgeScan({ raw, state: entered(), nowMs: QR_MS, clockOffsetMs: 0, mode: 'ENTRY' })).reason, 'ALREADY_IN', '전제: 입장 판정이면 거부다');
  const out = stateOf({ tickets: [ticketOf(T, key)], reentryAllowed: true, placement: { gateZone: '동문', mode: 'OUT', version: 1 } });
  for (const [label, state] of [
    ['재입장 불허', entered()],
    ['재입장 허용', entered({ reentryAllowed: true })],
    ['퇴장 모드, 입장 기록 없음', out],
  ] as const) {
    const o = await judgeScan({ raw, state, nowMs: QR_MS, clockOffsetMs: 0, mode: 'VERIFY' });
    assert.deepEqual([o.result, o.ticketId, o.seatLabel], ['PASS', T, 'R구역 12열 8번'], label);
  }
});

test('O-T54 SW-08 ④ 확인 스캔도 9단계 밖의 거부는 그대로다(취소·다른 구역·30,001ms 지난 QR)', async () => {
  const cases = [
    ['TICKET_CANCELLED', entered({ status: 'REFUNDED' }), QR_MS],
    ['WRONG_ZONE', entered({ gateZone: '서문' }), QR_MS],
    ['QR_EXPIRED', entered(), QR_MS + 30_001],
  ] as const;
  for (const [reason, state, nowMs] of cases) {
    const o = await judgeScan({ raw, state, nowMs, clockOffsetMs: 0, mode: 'VERIFY' });
    assert.deepEqual([o.result, o.reason], ['REJECT', reason]);
  }
});

test('O-T54 SW-08 ⑤ 확인 스캔은 큐에 method VERIFY로 쓰고 입장 상태(메모리·저장소)를 바꾸지 않으며, 다음 입장 판정은 QR로 남는다', async () => {
  const fresh = stateOf({ tickets: [ticketOf(T, key)] });
  const store = new MemoryPackageStore();
  await store.save(fresh);
  const queue = new MemoryScanQueue();
  const base = { raw, store, queue, nowMs: QR_MS, clockOffsetMs: 0, scannerSessionId: SESSION };
  const verified = await runScan({ ...base, state: fresh, mode: 'VERIFY' });
  assert.equal(verified.outcome.result, 'PASS');
  assert.equal(verified.recorded, true);
  assert.equal(verified.state.entries.has(T), false);
  assert.equal((await store.load())!.entries.has(T), false);
  const entryScan = await runScan({ ...base, state: verified.state });
  assert.equal(entryScan.outcome.result, 'PASS', '확인 스캔 뒤 첫 입장은 막히지 않는다');
  assert.equal(entryScan.state.entries.get(T)?.lastDirection, 'IN');
  const bodies = (await queue.due(Number.MAX_SAFE_INTEGER, 10)).map((r) => JSON.parse(r.payload) as Record<string, unknown>).sort((a, b) => Number(a.deviceSeq) - Number(b.deviceSeq));
  assert.deepEqual(
    bodies.map((b) => [b.method, b.result, b.eventId, b.ticketId, b.scannerSessionId, b.deviceSeq]),
    [
      ['VERIFY', 'PASS', EVENT, T, SESSION, 1],
      ['QR', 'PASS', EVENT, T, SESSION, 2],
    ],
  );
});

test('O-T54 SW-08 ⑥ 판정 Worker로 넘기는 길에도 확인 스캔 모드가 간다(runScan → 클라이언트 → 요청 검사)', async () => {
  const seen: Record<string, unknown>[] = [];
  const state = entered();
  const store = new MemoryPackageStore();
  await store.save(state);
  await runScan({
    raw,
    state,
    store,
    queue: new MemoryScanQueue(),
    nowMs: QR_MS,
    clockOffsetMs: 0,
    scannerSessionId: SESSION,
    mode: 'VERIFY',
    judge: async (i) => {
      seen.push(i);
      return { result: 'RETRY' };
    },
  });
  assert.equal(seen[0]?.mode, 'VERIFY', 'runScan이 판정 함수에 모드를 넘긴다');

  const { ScanWorkerClient } = await import('../src/features/ticket-scan/worker/scan-worker-client.ts');
  const posted: Record<string, unknown>[] = [];
  const client = new ScanWorkerClient({
    worker: { postMessage: (m) => void posted.push(m as Record<string, unknown>), terminate: () => undefined, addEventListener: () => undefined },
    setTimer: () => 0,
    clearTimer: () => undefined,
  });
  const input = { raw, nowMs: QR_MS, clockOffsetMs: 0, mode: 'VERIFY' as const };
  void client.judge(input);
  assert.equal(posted[0]?.mode, 'VERIFY', '클라이언트가 모드를 싣는다');
  client.dispose();

  const { parseScanWorkerRequest } = await import('../src/features/ticket-scan/worker/qr-protocol.ts');
  const message = { type: 'judge', id: 1, ...input };
  assert.deepEqual(parseScanWorkerRequest(message), message);
  assert.equal(parseScanWorkerRequest({ ...message, mode: 'OTHER' }), undefined, '모르는 모드는 버린다');
});

test('O-T54 SW-08 ⑦ 판정 Worker 처리기는 요청의 모드를 판정에 넘긴다', async () => {
  const { createScanWorkerHandler } = await import('../src/features/ticket-scan/worker/scan.worker.ts');
  const seen: Record<string, unknown>[] = [];
  const h = createScanWorkerHandler({
    decode: async () => undefined,
    judge: async (i) => {
      seen.push(i);
      return { result: 'RETRY' };
    },
    post: () => undefined,
  });
  await h.onMessage({ data: { type: 'prepare', state: entered() } });
  await h.onMessage({ data: { type: 'judge', id: 1, raw, nowMs: QR_MS, clockOffsetMs: 0, mode: 'VERIFY' } });
  assert.equal(seen[0]?.mode, 'VERIFY');
});

test('O-T54 SW-20 ① 목록에 있는 티켓의 거부에는 좌석 표시가 있고, 목록에 없는 티켓에는 없다', async () => {
  const already = await judgeScan({ raw, state: entered(), nowMs: QR_MS, clockOffsetMs: 0 });
  assert.deepEqual([already.reason, already.seatLabel], ['ALREADY_IN', 'R구역 12열 8번']);
  const zone = await judgeScan({ raw, state: entered({ gateZone: '서문' }), nowMs: QR_MS, clockOffsetMs: 0 });
  assert.deepEqual([zone.reason, zone.seatLabel], ['WRONG_ZONE', 'R구역 12열 8번']);
  const unknown = await judgeScan({ raw, state: stateOf({ tickets: [] }), nowMs: QR_MS, clockOffsetMs: 0 });
  assert.deepEqual([unknown.reason, unknown.seatLabel], ['UNKNOWN_TICKET', undefined]);
});

test('O-T54 SW-03 ① eventIdOf는 스태프 토큰의 evt 클레임을 읽고, 없거나 깨졌으면 undefined다', async () => {
  const { eventIdOf } = (await import('../src/features/ticket-scan/model/scan-flow.ts')) as { eventIdOf?: (token: string) => string | undefined };
  assert.equal(typeof eventIdOf, 'function', 'scan-flow.ts의 eventIdOf가 없다');
  const part = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const token = (claims: unknown) => `${part({ alg: 'ES256' })}.${part(claims)}.c2ln`;
  assert.equal(eventIdOf!(token({ sid: SESSION, evt: EVENT })), EVENT);
  assert.equal(eventIdOf!(token({ sid: SESSION })), undefined);
  assert.equal(eventIdOf!(token({ evt: 42 })), undefined);
  assert.equal(eventIdOf!('not-a-jwt'), undefined);
});

// ---- 앱 구현 리뷰 재현 IR-13 ----
test('O-T54 SW-08 IR-13 ① 켜기 전에 읽은 프레임은 입장이고 확인 스캔의 한 번을 쓰지 않는다', async () => {
  const v = await verifyMode();
  v.arm(1_000);
  assert.equal(v.take(999), 'ENTRY');
  assert.equal(v.active(1_001), true, '대기가 남아 있다');
  assert.equal(v.take(1_001), 'VERIFY');
});

test('O-T54 SW-08 IR-13 ② 다시 찍기로 되돌리면 처음 켠 때부터 센 시간이 이어진다(59,999ms 남음, 60,000ms 풀림)', async () => {
  const v = await verifyMode();
  assert.equal(typeof v.restore, 'function', 'VerifyMode.restore가 없다');
  v.arm(0);
  assert.equal(v.take(40_000), 'VERIFY');
  v.restore();
  assert.equal(v.active(59_999), true);
  assert.equal(v.active(60_000), false);
  assert.equal(v.take(60_000), 'ENTRY');
});

test('O-T54 SW-08 IR-13 ③ 판정하는 사이 껐으면 되돌리지 않고, 새로 켰으면 새로 켠 시각을 지키며, 입장 스캔 뒤에는 되돌릴 것이 없다', async () => {
  const v = await verifyMode();
  assert.equal(typeof v.restore, 'function', 'VerifyMode.restore가 없다');
  v.arm(0);
  v.take(10);
  v.cancel();
  v.restore();
  assert.equal(v.active(20), false, '껐다');
  v.arm(100);
  v.take(110);
  v.arm(30_000);
  v.restore();
  assert.equal(v.active(89_999), true, '새로 켰다');
  v.cancel();
  v.take(90_000);
  v.restore();
  assert.equal(v.active(90_001), false, '입장 스캔');
});
