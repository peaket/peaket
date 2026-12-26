// O-T54 SW-01 업로드 묶음 가르기 시험(계획 docs/review/plans/FIX-scanner-web-2026-12-23.md §2 sync/upload-groups.ts).
// 정본: docs/features/offline-gate.md §6.5 '회차마다 나눠 올리기'(한 묶음에는 한 회차만, 지금 세션의 회차만 토큰, 예외 통과·확인 스캔은 따로), ADR-0521 결정 1.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ScanQueueRecord } from '../src/entities/scan-record/model/scan-queue.ts';

type Split = (records: ScanQueueRecord[], sessionEventId?: string) => { records: ScanQueueRecord[]; withToken: boolean }[];
const MODULE = '../src/features/scan-sync/model/upload-groups.ts';
async function split(): Promise<Split> {
  const m = (await import(MODULE).catch(() => ({}))) as { splitUploadGroups?: Split };
  assert.equal(typeof m.splitUploadGroups, 'function', `${MODULE}의 splitUploadGroups가 없다`);
  return m.splitUploadGroups!;
}

const A = 'event-a';
const B = 'event-b';
function row(id: string, eventId: string, method: 'QR' | 'OVERRIDE' | 'VERIFY' = 'QR', scannerSessionId = 'session-1'): ScanQueueRecord {
  return { id, eventId, ticketId: `t-${id}`, keyId: '', scannedAtMs: 1, payload: JSON.stringify({ id, eventId, method, scannerSessionId }), attempts: 0, nextAttemptAtMs: 0 };
}
const shape = (groups: { records: ScanQueueRecord[]; withToken: boolean }[]) => groups.map((g) => [g.records.map((r) => r.id), g.withToken]);

test('O-T54 SW-01 ① 섞인 두 회차를 회차별로 가르고, 지금 세션의 회차에만 토큰을 붙이며, 묶음과 기록의 차례는 처음 나온 차례다', async () => {
  const f = await split();
  assert.deepEqual(shape(f([row('1', A), row('2', B), row('3', A), row('4', B)], B)), [
    [['1', '3'], false],
    [['2', '4'], true],
  ]);
});

test('O-T54 SW-01 ② 같은 회차에서도 예외 통과·확인 스캔을 그 밖의 기록과 다른 묶음으로 가른다', async () => {
  const f = await split();
  assert.deepEqual(shape(f([row('1', A), row('2', A, 'OVERRIDE'), row('3', A), row('4', A, 'VERIFY'), row('5', B, 'OVERRIDE')], A)), [
    [['1', '3'], true],
    [['2', '4'], true],
    [['5'], false],
  ]);
});

test('O-T54 SW-01 ③ 세션 회차를 모르면(로그아웃 뒤) 어느 묶음에도 토큰을 붙이지 않고, 빈 큐는 빈 목록이다', async () => {
  const f = await split();
  assert.deepEqual(shape(f([row('1', A), row('2', B)])), [
    [['1'], false],
    [['2'], false],
  ]);
  assert.deepEqual(f([], A), []);
});

test('O-T54 SW-01 IR-14 예외 통과·확인 스캔은 스캐너 세션마다 가르고, 그 밖의 기록은 세션이 달라도 한 묶음이다', async () => {
  const f = await split();
  const rows = [row('1', A, 'OVERRIDE', 'old'), row('2', A, 'QR', 'old'), row('3', A, 'VERIFY', 'new'), row('4', A, 'QR', 'new'), row('5', A, 'OVERRIDE', 'new')];
  assert.deepEqual(shape(f(rows, A)), [
    [['1'], true],
    [['2', '4'], true],
    [['3', '5'], true],
  ]);
});
