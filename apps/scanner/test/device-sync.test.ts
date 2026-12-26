// O-T54 SW-16·SW-17 로그인 없이 도는 기기 동기화: 남은 기록 올리기와 역할 유효 끝 뒤의 큐 비움 보고(계획 FIX-scanner-web-2026-12-23 §2 sync/device-sync.ts).
// 정본: docs/features/offline-gate.md §6.5 '로그인 없이 올리기'·§7.3 '큐 비움 보고'(역할 유효 끝부터, 받으면 지움, 48시간 뒤 버림), ADR-0521 결정 5.
// 시계는 주입한다. 큐와 기기 저장소는 진짜 메모리 어댑터이고, 업로드·보고 포트만 대역이다(실패 응답은 진짜 ScannerApi가 만든 오류).
// 어댑터에 주는 의존의 모양은 계획 §3 '시험이 정한 모양'에 적었다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ScannerApi } from '../src/shared/api/client.ts';
import { generateDpopKey } from '../src/shared/api/dpop.ts';
import { MemoryPackageStore, type PackageStore } from '../src/entities/event-package/model/package-store.ts';
import { MemoryScanQueue, type ScanQueueRecord } from '../src/entities/scan-record/model/scan-queue.ts';
import { deferred, settle, stateOf } from './scanner-fixture.ts';

interface CloseReport {
  eventId: string;
  roleEndsAtMs: number;
}
interface Deps {
  store: PackageStore;
  queue: MemoryScanQueue;
  port: { upload(batch: unknown[], o: { withToken: boolean }): Promise<{ acceptedIds: string[]; resyncRequired: boolean }> };
  /** 받은 답의 Date 머리(서버 시각, ms). 읽지 못했으면 undefined */
  queueReport(eventId: string, pendingUploads: number): Promise<number | undefined>;
  /** 로그인한 실행 고리(live-runtime)가 돌고 있는가 */
  active(): boolean;
  /** 기기 시각(ms). 서버 시각은 저장한 clockOffsetMs를 더한 값이다 */
  now(): number;
}
const MODULE = '../src/features/scan-sync/model/device-sync.ts';
async function deviceSync(d: Deps): Promise<{ tick(): Promise<unknown> }> {
  const m = (await import(MODULE).catch(() => ({}))) as { DeviceSync?: new (d: Deps) => { tick(): Promise<unknown> } };
  assert.equal(typeof m.DeviceSync, 'function', `${MODULE}의 DeviceSync가 없다`);
  return new m.DeviceSync!(d);
}

const END = Date.parse('2026-12-23T13:00:00.000Z');
const HOUR = 3_600_000;
const A = 'event-a';
const B = 'event-b';
const key = await generateDpopKey();
async function apiError(status: number, type: string): Promise<unknown> {
  const api = new ScannerApi({
    origin: 'https://scanner-api.peaket.example',
    key,
    fetch: (async () => new Response(JSON.stringify({ type: `https://peaket.example/problems/${type}`, title: '시험', status }), { status })) as typeof fetch,
  });
  return api.queueReport(A, 0).then(
    () => assert.fail('던지지 않았다'),
    (e: unknown) => e,
  );
}
function row(id: string, eventId: string): ScanQueueRecord {
  return { id, eventId, ticketId: `t-${id}`, keyId: '', scannedAtMs: 1, payload: JSON.stringify({ id, eventId, method: 'QR' }), attempts: 0, nextAttemptAtMs: 0 };
}
/** closeReports 칸은 구현이 DeviceMeta에 더한다 */
const putReports = (store: PackageStore, closeReports: CloseReport[]) => store.setMeta({ closeReports } as Parameters<PackageStore['setMeta']>[0]);
const reportsLeft = async (store: PackageStore) => ((await store.meta()) as { closeReports?: CloseReport[] }).closeReports ?? [];

async function stage(o: { now?: number; active?: boolean; offsetMs?: number; reports?: CloseReport[]; rows?: ScanQueueRecord[] } = {}) {
  const store = new MemoryPackageStore();
  if (o.offsetMs !== undefined) await store.setMeta({ clockOffsetMs: o.offsetMs });
  if (o.reports) await putReports(store, o.reports);
  const queue = new MemoryScanQueue();
  for (const r of o.rows ?? []) await queue.put(r);
  const s = {
    nowMs: o.now ?? END,
    active: o.active ?? false,
    uploads: [] as { ids: string[]; withToken: boolean }[],
    reports: [] as [string, number][],
    uploadFails: undefined as unknown,
    /** 'no-date'면 Date를 읽지 못한 204, 숫자면 그 서버 시각, 없으면 보정한 지금 시각을 실은 204 */
    reportReply: async (): Promise<number | 'no-date' | void> => undefined,
  };
  const deps: Deps = {
    store,
    queue,
    port: {
      async upload(batch, u) {
        const ids = batch.map((b) => String((b as { id: string }).id));
        s.uploads.push({ ids, withToken: u.withToken });
        if (s.uploadFails !== undefined) throw s.uploadFails;
        return { acceptedIds: ids, resyncRequired: false };
      },
    },
    async queueReport(eventId, pending) {
      s.reports.push([eventId, pending]);
      const date = await s.reportReply();
      return date === 'no-date' ? undefined : (date ?? s.nowMs + (o.offsetMs ?? 0));
    },
    active: () => s.active,
    now: () => s.nowMs,
  };
  return { s, deps, store, queue, sync: await deviceSync(deps) };
}

test('O-T54 SW-16 ① 로그인하지 않은 동안 남은 기록을 회차별로 나눠 토큰 없이 올리고 큐가 빈다', async () => {
  const h = await stage({ rows: [row('1', A), row('2', B), row('3', A)] });
  await h.sync.tick();
  assert.deepEqual(h.s.uploads, [
    { ids: ['1', '3'], withToken: false },
    { ids: ['2'], withToken: false },
  ]);
  assert.equal(await h.queue.count(), 0);
});

test('O-T54 SW-16 ② 로그인한 실행 고리가 도는 동안에는 올리지 않고, 멈추면 다음 tick에 올린다', async () => {
  const h = await stage({ active: true, rows: [row('1', A)] });
  await h.sync.tick();
  assert.deepEqual(h.s.uploads, []);
  h.s.active = false;
  await h.sync.tick();
  assert.deepEqual(h.s.uploads, [{ ids: ['1'], withToken: false }]);
});

test('O-T54 SW-16 ③ 올리지 못하면 던지지 않고 기록을 남겨 두었다가 연결이 돌아오면 다시 올린다', async () => {
  const h = await stage({ rows: [row('1', A)] });
  h.s.uploadFails = new TypeError('Failed to fetch');
  await h.sync.tick();
  assert.equal(await h.queue.count(), 1);
  h.s.uploadFails = undefined;
  h.s.nowMs += 300_000; // 다시 시도 간격의 최댓값(offline-gate §6.5 5분)
  await h.sync.tick();
  assert.equal(await h.queue.count(), 0);
});

test('[ASVS v5.0.0-14.3.1] 회차 끝 + 24시간이 지나면 서버에 닿지 못해도 저장한 회차 목록을 지우고, 1ms 전·로그인해 일하는 동안에는 남긴다(docs/frontend.md §3.8)', async () => {
  const at = END + 24 * HOUR;
  const h = await stage({ now: at - 300_001, offsetMs: 300_000, active: true, rows: [row('1', A)] });
  h.s.uploadFails = new TypeError('Failed to fetch');
  await h.store.save({ ...stateOf({ tickets: [] }), eventId: A });
  await h.store.setMeta({ packageExpiry: { eventId: A, atMs: at } });
  const kept = async () => (await h.store.load())?.eventId;
  h.s.active = false;
  await h.sync.tick();
  assert.equal(await kept(), A, '1ms 전에 지웠다');
  h.s.active = true;
  h.s.nowMs += 1;
  await h.sync.tick();
  assert.equal(await kept(), A, '일하는 중에 지웠다');
  h.s.active = false;
  await h.sync.tick();
  assert.equal(await kept(), undefined);
  assert.equal((await h.store.meta()).packageExpiry, undefined);
  // 아직 올리지 못한 스캔 기록은 남는다
  assert.equal(await h.queue.count(), 1);
});

test('O-T54 SW-17 ① 역할 유효 끝 1ms 전에는 보고하지 않고, 정각부터 한 번 보고하며 204면 기기에서 지운다', async () => {
  const h = await stage({ now: END - 1, reports: [{ eventId: A, roleEndsAtMs: END }] });
  await h.sync.tick();
  assert.deepEqual(h.s.reports, []);
  assert.deepEqual(await reportsLeft(h.store), [{ eventId: A, roleEndsAtMs: END }]);
  h.s.nowMs = END;
  await h.sync.tick();
  assert.deepEqual(h.s.reports, [[A, 0]]);
  assert.deepEqual(await reportsLeft(h.store), []);
  h.s.nowMs = END + 60_000;
  await h.sync.tick();
  assert.equal(h.s.reports.length, 1);
});

test('O-T54 SW-17 ② 시각은 기기 시계가 아니라 저장한 시계 오차를 더한 서버 시각으로 본다', async () => {
  // 기기가 5분 느리다(오차 +300,000ms)
  const h = await stage({ now: END - 300_001, offsetMs: 300_000, reports: [{ eventId: A, roleEndsAtMs: END }] });
  await h.sync.tick();
  assert.deepEqual(h.s.reports, []);
  h.s.nowMs = END - 300_000;
  await h.sync.tick();
  assert.deepEqual(h.s.reports, [[A, 0]]);
});

test('O-T54 SW-17 ③ 그 회차의 기록이 남아 있으면 보고하지 않고, 다른 회차의 기록은 막지 않는다', async () => {
  const h = await stage({ reports: [{ eventId: A, roleEndsAtMs: END }, { eventId: B, roleEndsAtMs: END }], rows: [row('1', A)] });
  h.s.uploadFails = new TypeError('Failed to fetch');
  await h.sync.tick();
  assert.deepEqual(h.s.reports, [[B, 0]]);
  assert.deepEqual(await reportsLeft(h.store), [{ eventId: A, roleEndsAtMs: END }]);
  h.s.uploadFails = undefined;
  h.s.nowMs += 300_000;
  await h.sync.tick();
  await h.sync.tick();
  assert.deepEqual(h.s.reports, [[B, 0], [A, 0]], '큐가 빈 뒤 보고한다');
});

test('O-T54 SW-17 ④ 409·403 폐기·미등록이면 지우고 다시 보내지 않으며, 503·연결 끊김이면 남겨 다시 보낸다', async () => {
  for (const [status, type] of [[409, 'no-placement'], [403, 'device-revoked'], [403, 'device-unregistered']] as const) {
    const h = await stage({ reports: [{ eventId: A, roleEndsAtMs: END }] });
    const error = await apiError(status, type);
    h.s.reportReply = async () => { throw error; };
    await h.sync.tick();
    h.s.nowMs += 300_000;
    await h.sync.tick();
    assert.equal(h.s.reports.length, 1, type);
    assert.deepEqual(await reportsLeft(h.store), [], type);
  }
  for (const error of [await apiError(503, 'scanner-auth-unavailable'), new TypeError('Failed to fetch')]) {
    const h = await stage({ reports: [{ eventId: A, roleEndsAtMs: END }] });
    h.s.reportReply = async () => { throw error; };
    await h.sync.tick();
    assert.deepEqual(await reportsLeft(h.store), [{ eventId: A, roleEndsAtMs: END }], String(error));
    h.s.reportReply = async () => undefined;
    h.s.nowMs += 300_000;
    await h.sync.tick();
    assert.equal(h.s.reports.length, 2, String(error));
    assert.deepEqual(await reportsLeft(h.store), []);
  }
});

test('O-T54 SW-17 ⑤ 끝난 지 48시간 정각에는 아직 보고하고, 1ms 더 지나면 보내지 않고 버린다', async () => {
  const at = await stage({ now: END + 48 * HOUR, reports: [{ eventId: A, roleEndsAtMs: END }] });
  await at.sync.tick();
  assert.deepEqual(at.s.reports, [[A, 0]]);
  const past = await stage({ now: END + 48 * HOUR + 1, reports: [{ eventId: A, roleEndsAtMs: END }, { eventId: B, roleEndsAtMs: END + HOUR }] });
  await past.sync.tick();
  assert.deepEqual(past.s.reports, [[B, 0]]);
  assert.deepEqual(await reportsLeft(past.store), []);
});

test('O-T54 SW-17 ⑥ 앱을 새로 열어도(새 DeviceSync, 같은 저장소) 적어 둔 보고를 이어서 한다', async () => {
  const h = await stage({ now: END - HOUR, reports: [{ eventId: A, roleEndsAtMs: END }] });
  await h.sync.tick();
  h.s.nowMs = END;
  await (await deviceSync(h.deps)).tick();
  assert.deepEqual(h.s.reports, [[A, 0]]);
});

test('O-T54 SW-17 ⑦ 다른 회차로 로그인해 일하는 중에도 지난 회차의 보고는 한다', async () => {
  const h = await stage({ active: true, reports: [{ eventId: A, roleEndsAtMs: END }] });
  await h.sync.tick();
  assert.deepEqual(h.s.reports, [[A, 0]]);
});

test('O-T54 SW-17 ⑧ 보고가 진행 중일 때 tick이 겹쳐도 같은 보고를 두 번 보내지 않는다', async () => {
  const gate = deferred();
  const h = await stage({ reports: [{ eventId: A, roleEndsAtMs: END }] });
  h.s.reportReply = () => gate.promise;
  const first = h.sync.tick();
  await settle();
  const second = h.sync.tick();
  await settle();
  assert.equal(h.s.reports.length, 1);
  gate.resolve();
  await Promise.all([first, second]);
  assert.equal(h.s.reports.length, 1);
  assert.deepEqual(await reportsLeft(h.store), []);
});

// ---- 앱 구현 리뷰 재현 IR-18 ----
test('O-T54 SW-17 IR-18 ② 서버 시각이 역할 유효 끝보다 1ms라도 이른 204는 마감에 세지 않으므로 지우지 않고 다시 보내며, 정각이면 지운다', async () => {
  // 기기 시계가 빨라 끝이 지난 줄 알지만 서버에서는 아직이다
  const h = await stage({ offsetMs: 0, reports: [{ eventId: A, roleEndsAtMs: END }] });
  h.s.reportReply = async () => END - 1;
  await h.sync.tick();
  assert.deepEqual(await reportsLeft(h.store), [{ eventId: A, roleEndsAtMs: END }]);
  h.s.nowMs += 300_000;
  h.s.reportReply = async () => END;
  await h.sync.tick();
  assert.deepEqual(h.s.reports, [[A, 0], [A, 0]]);
  assert.deepEqual(await reportsLeft(h.store), []);
});

test('O-T54 SW-17 IR-18 ③ 서버 시각을 읽지 못한 204는 시각 보정이 있을 때만 지운다', async () => {
  for (const [offsetMs, left] of [[0, []], [undefined, [{ eventId: A, roleEndsAtMs: END }]]] as const) {
    const h = await stage({ ...(offsetMs !== undefined ? { offsetMs } : {}), reports: [{ eventId: A, roleEndsAtMs: END }] });
    h.s.reportReply = async () => 'no-date';
    await h.sync.tick();
    assert.deepEqual(h.s.reports, [[A, 0]]);
    assert.deepEqual(await reportsLeft(h.store), left, `보정 ${offsetMs}`);
  }
});

// ---- 로그아웃을 서버에 알리기(ADR-0524) ----
/** endSession 답을 차례로 준다. undefined면 성공 */
async function signOutStage(id: string | undefined, answers: unknown[] = []) {
  const h = await stage();
  if (id !== undefined) await h.store.setMeta({ signedOutSessionId: id });
  const ended: string[] = [];
  const endSession = async (sessionId: string) => {
    ended.push(sessionId);
    const error = answers.shift();
    if (error !== undefined) throw error;
  };
  const sync = await deviceSync({ ...h.deps, endSession } as Deps);
  const left = async () => (await h.store.meta()).signedOutSessionId;
  return { ended, left, tick: () => sync.tick().then(settle), store: h.store };
}

test('ADR-0524 ① 로그아웃한 세션을 한 번 끝내고, 적어 둔 것이 없으면 부르지 않는다', async () => {
  const h = await signOutStage('session-1');
  await h.tick();
  await h.tick();
  assert.deepEqual(h.ended, ['session-1']);
  assert.equal(await h.left(), undefined);
});

test('ADR-0524 ② 닿지 못하거나 503이면 남겨 두고 다음 바퀴에 다시 보낸다', async () => {
  const h = await signOutStage('session-1', [new TypeError('Failed to fetch'), await apiError(503, 'scanner-auth-unavailable')]);
  await h.tick();
  await h.tick();
  assert.equal(await h.left(), 'session-1');
  await h.tick();
  assert.deepEqual(h.ended, ['session-1', 'session-1', 'session-1']);
  assert.equal(await h.left(), undefined);
});

test('ADR-0524 ③ 폐기됐거나 등록되지 않은 기기면 더 보내지 않는다', async () => {
  for (const type of ['device-revoked', 'device-unregistered']) {
    const h = await signOutStage('session-1', [await apiError(403, type)]);
    await h.tick();
    assert.equal(await h.left(), undefined, type);
  }
});

test('ADR-0524 ④ 보내는 사이 다음 사람이 로그아웃했으면 그 세션을 남겨 이어서 끝낸다', async () => {
  const h = await signOutStage('session-1');
  const first = h.tick();
  await h.store.setMeta({ signedOutSessionId: 'session-2' });
  await first;
  await h.tick();
  assert.equal(h.ended.at(-1), 'session-2');
  assert.equal(await h.left(), undefined);
});

test('ADR-0524 ⑤ 바퀴가 겹쳐도 같은 로그아웃을 두 번 보내지 않는다', async () => {
  const h = await signOutStage('session-1');
  await Promise.all([h.tick(), h.tick(), h.tick()]);
  assert.deepEqual(h.ended, ['session-1']);
});
