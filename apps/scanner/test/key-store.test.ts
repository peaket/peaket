// SCR-036 스태프 토큰 저장·만료 경계 시험(BAT-450). IndexedDB가 없는 Node에서는 순수 함수만 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { enrollWithNewDeviceKey, parseStoredSession, sessionExpired, writeSessionHint } from '../src/shared/api/key-store.ts';
import type { DpopKey } from '../src/shared/api/dpop.ts';

test('[ASVS v5.0.0-3.3.1] [ASVS v5.0.0-3.3.3] [ASVS v5.0.0-3.3.4] 스캐너가 쓰는 쿠키는 비밀이 아닌 표시 하나뿐이고, https에서는 __Host- 이름·Secure·Path=/이며 Domain이 없다', () => {
  const written: string[] = [];
  const g = globalThis as { document?: unknown; location?: unknown };
  const before = { document: g.document, location: g.location };
  try {
    g.document = { set cookie(v: string) { written.push(v); } };
    g.location = { protocol: 'https:' };
    writeSessionHint('1', '; Max-Age=60');
    writeSessionHint('', '; Max-Age=0');
    g.location = { protocol: 'http:' };
    writeSessionHint('1', '');
  } finally {
    Object.assign(g, before);
  }
  assert.deepEqual(written, [
    '__Host-peaket_scanner_session=1; Path=/; SameSite=Lax; Secure; Max-Age=60',
    '__Host-peaket_scanner_session=; Path=/; SameSite=Lax; Secure; Max-Age=0',
    'peaket_scanner_session=1; Path=/; SameSite=Lax',
  ]);
});

test('[ASVS v5.0.0-9.2.1] 토큰 만료 경계는 정확히 만료 시각부터 만료다', () => {
  const s = { token: 'staff-token', expiresAtMs: 1_000 };
  assert.equal(sessionExpired(s, 999), false);
  assert.equal(sessionExpired(s, 1_000), true);
  assert.equal(sessionExpired(s, 1_001), true);
});

test('기기 등록·재등록은 새 키를 만들고, 등록이 실패하면 저장하지 않는다(C1-12)', async () => {
  const fresh = { jkt: 'fresh' } as unknown as DpopKey;
  let saved: DpopKey | undefined;
  await enrollWithNewDeviceKey({ generate: async () => fresh, enroll: async (key) => assert.equal(key, fresh), save: async (key) => void (saved = key) });
  assert.equal(saved, fresh);

  saved = undefined;
  await assert.rejects(
    enrollWithNewDeviceKey({ generate: async () => fresh, enroll: async () => { throw new Error('등록 거절'); }, save: async (key) => void (saved = key) }),
    /등록 거절/,
  );
  assert.equal(saved, undefined);
});

test('저장값은 새 JSON 객체와 옛 문자열 토큰을 모두 읽고, 깨진 값은 버린다', () => {
  assert.deepEqual(parseStoredSession(JSON.stringify({ token: 'a', expiresAtMs: 2_000 })), { token: 'a', expiresAtMs: 2_000 });
  assert.deepEqual(parseStoredSession('legacy-token'), { token: 'legacy-token', expiresAtMs: Number.MAX_SAFE_INTEGER });
  assert.equal(parseStoredSession(''), undefined);
  assert.equal(parseStoredSession(null), undefined);
  assert.equal(parseStoredSession(JSON.stringify({ token: '' })), undefined);
  assert.equal(parseStoredSession(JSON.stringify({ token: 'a', expiresAtMs: 'soon' })), undefined);
});

test('O-T54 SW-14 ② 저장한 세션은 스태프의 닉네임·역할·유효 시간을 함께 읽고, 모양이 틀린 staff는 토큰을 살린 채 버린다', () => {
  const staff = { nickname: '바람', role: 'gate_staff', proxy: true, eventId: 'ev-1', validFrom: '2026-12-23T06:00:00.000Z', validUntil: '2026-12-23T13:00:00.000Z' };
  assert.deepEqual(parseStoredSession(JSON.stringify({ token: 'a', expiresAtMs: 2_000, staff })), { token: 'a', expiresAtMs: 2_000, staff });
  assert.deepEqual(parseStoredSession(JSON.stringify({ token: 'a', expiresAtMs: 2_000, staff: 'broken' })), { token: 'a', expiresAtMs: 2_000 });
});
