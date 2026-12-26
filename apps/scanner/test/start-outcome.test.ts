// O-T54 SW-02·SW-03 근무 준비가 실패했을 때의 갈래(계획 FIX-scanner-web-2026-12-23 §2 app/start-outcome.ts).
// 정본: docs/features/offline-gate.md §6.3 '받기 한도와 거절'(연결 끊김·5xx이고 회차가 같을 때만 저장한 목록), docs/design/d5 §8.2 상태 표, ADR-0521 결정 4.
// 오류 객체는 진짜 ScannerApi가 응답으로 만든 것이다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ScannerApi } from '../src/shared/api/client.ts';
import { generateDpopKey } from '../src/shared/api/dpop.ts';
import type { PackageState } from '../src/entities/event-package/model/package-state.ts';
import { EVENT, stateOf } from './scanner-fixture.ts';

type Outcome = { kind: 'relogin' } | { kind: 'offline' } | { kind: 'blocked'; setupState: string; retryAfterSec?: number };
type Fn = (i: { error: unknown; stored: PackageState | undefined; sessionEventId: string | undefined }) => Outcome;
const MODULE = '../src/widgets/live-session/model/start-outcome.ts';
async function outcomeOf(): Promise<Fn> {
  const m = (await import(MODULE).catch(() => ({}))) as { startOutcomeOf?: Fn };
  assert.equal(typeof m.startOutcomeOf, 'function', `${MODULE}의 startOutcomeOf가 없다`);
  return m.startOutcomeOf!;
}

const key = await generateDpopKey();
async function apiError(status: number, type: string, headers: Record<string, string> = {}): Promise<unknown> {
  const api = new ScannerApi({
    origin: 'https://scanner-api.peaket.example',
    key,
    token: 't',
    fetch: (async () => new Response(JSON.stringify({ type: `https://peaket.example/problems/${type}`, title: '시험', status }), { status, headers })) as typeof fetch,
  });
  return api.shift().then(
    () => assert.fail(`${status}에 던지지 않았다`),
    (e: unknown) => e,
  );
}
const stored = stateOf({ tickets: [] });
const OTHER = '0190f3a1-7c2e-7a00-8000-0000000f0599';

test('O-T54 SW-02 ① 서버가 거절한 답은 저장한 같은 회차 목록이 있어도 blocked이고 까닭마다 상태가 다르다', async () => {
  const f = await outcomeOf();
  for (const [status, type, setupState] of [
    [409, 'no-placement', '배치 없음'],
    [403, 'scanner-event-mismatch', '목록 받기 거부'],
    [403, 'device-revoked', '미등록·폐기 기기'],
    [403, 'device-unregistered', '미등록·폐기 기기'],
  ] as const) {
    assert.deepEqual(f({ error: await apiError(status, type), stored, sessionEventId: EVENT }), { kind: 'blocked', setupState }, `${status} ${type}`);
  }
});

test('O-T54 SW-02 ⑦ 목록에 없는 4xx(400·404, 모르는 종류의 403·409)도 서버가 거절한 답이라 저장한 같은 회차 목록이 있어도 offline이 아니라 목록 받기 거부다', async () => {
  const f = await outcomeOf();
  for (const [status, type] of [[400, 'validation-failed'], [404, 'not-found'], [403, 'some-new-refusal'], [409, 'some-new-conflict']] as const) {
    assert.deepEqual(f({ error: await apiError(status, type), stored, sessionEventId: EVENT }), { kind: 'blocked', setupState: '목록 받기 거부' }, `${status} ${type}`);
  }
});

test('O-T54 SW-02 ② 429는 목록 받기 제한이고 Retry-After 초를 함께 준다', async () => {
  const f = await outcomeOf();
  const error = await apiError(429, 'scanner-package-rate-limited', { 'retry-after': '37' });
  assert.deepEqual(f({ error, stored, sessionEventId: EVENT }), { kind: 'blocked', setupState: '목록 받기 제한', retryAfterSec: 37 });
});

test('O-T54 SW-02 ③ 401은 다시 로그인이다', async () => {
  const f = await outcomeOf();
  assert.deepEqual(f({ error: await apiError(401, 'unauthorized'), stored, sessionEventId: EVENT }), { kind: 'relogin' });
});

test('O-T54 SW-03 ② [ASVS v5.0.0-16.5.2] 연결 끊김·500·503은 저장한 목록의 회차가 토큰의 회차와 같을 때만 offline이고, 다르거나 모르거나 목록이 없으면 준비 중으로 막는다', async () => {
  const f = await outcomeOf();
  for (const error of [new TypeError('Failed to fetch'), await apiError(500, 'internal'), await apiError(503, 'scanner-auth-unavailable')]) {
    const label = String(error);
    assert.deepEqual(f({ error, stored, sessionEventId: EVENT }), { kind: 'offline' }, label);
    for (const [why, s, e] of [
      ['다른 회차', stored, OTHER],
      ['토큰에 회차 없음', stored, undefined],
      ['저장한 목록 없음', undefined, EVENT],
    ] as const) {
      assert.deepEqual(f({ error, stored: s, sessionEventId: e }), { kind: 'blocked', setupState: '준비 중' }, `${label} ${why}`);
    }
  }
});
