// 파트너 유휴 시계(ADR-0505 결정 4, POL-019): 서버 세션을 늘린 때부터 58분 경고·60분 만료, 사람 입력 뒤 5분이 지나면 미리 갱신.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IDLE_LIMIT_MS, IDLE_WARN_BEFORE_MS, KEEPALIVE_AFTER_MS, idlePhaseOf, keepAliveDue } from './session-clock.ts';

const MIN = 60_000;

test('ADR-0505 ④ 유휴 단계: 갱신 뒤 58분 전까지 active, 58분부터 warning, 60분부터 expired', () => {
  assert.equal(IDLE_LIMIT_MS, 60 * MIN);
  assert.equal(IDLE_WARN_BEFORE_MS, 2 * MIN);
  const t = 1_000_000;
  assert.equal(idlePhaseOf(t, t), 'active');
  assert.equal(idlePhaseOf(t + 58 * MIN - 1, t), 'active');
  assert.equal(idlePhaseOf(t + 58 * MIN, t), 'warning');
  assert.equal(idlePhaseOf(t + 60 * MIN - 1, t), 'warning');
  assert.equal(idlePhaseOf(t + 60 * MIN, t), 'expired');
  assert.equal(idlePhaseOf(t + 25 * 60 * MIN, t), 'expired');
});

test('ADR-0505 ④ 미리 갱신: 갱신 뒤 사람 입력이 있었고 5분이 지났을 때만(조회 주기만 돈 것은 입력이 아니다)', () => {
  assert.equal(KEEPALIVE_AFTER_MS, 5 * MIN);
  const t = 1_000_000;
  assert.equal(keepAliveDue(t + 5 * MIN, t, t + MIN), true);
  assert.equal(keepAliveDue(t + 5 * MIN - 1, t, t + MIN), false, '5분이 안 지났다');
  assert.equal(keepAliveDue(t + 30 * MIN, t, t), false, '갱신 뒤 입력이 없다');
  assert.equal(keepAliveDue(t + 30 * MIN, t, t - MIN), false, '입력이 갱신보다 앞이다');
});

test('ADR-0505 ④ 기준 시각은 로그인·갱신 때 저장소에 적은 값이고(다른 탭 포함), 문서를 연 때는 저장소가 비었을 때만 쓴다', async () => {
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
  try {
    const m = await import('./session-clock.ts');
    // 저장소에 값이 없으면 문서를 연 때, 있으면 그 값이 기준이다(문서를 연 것은 서버 세션을 늘리지 않는다)
    const loaded = m.sessionTouchedAt();
    assert.ok(Math.abs(loaded - Date.now()) < 5_000);
    store.set('peaket.partner.sessionTouchedAt', String(loaded - 59 * MIN));
    assert.equal(m.sessionTouchedAt(), loaded - 59 * MIN);
    const base = loaded;
    store.set('peaket.partner.sessionTouchedAt', String(base + 10 * MIN));
    assert.equal(m.sessionTouchedAt(), base + 10 * MIN);
    m.markSessionTouched(base + 20 * MIN);
    assert.equal(store.get('peaket.partner.sessionTouchedAt'), String(base + 20 * MIN));
    assert.equal(m.sessionTouchedAt(), base + 20 * MIN);
    store.set('peaket.partner.lastInputAt', String(base + 30 * MIN));
    assert.equal(m.lastHumanInputAt(), base + 30 * MIN);
    let heard = 0;
    const off = m.onHumanInput(() => heard++);
    m.markHumanInput(base + 40 * MIN);
    off();
    m.markHumanInput(base + 41 * MIN);
    assert.equal(heard, 1);
    assert.equal(m.lastHumanInputAt(), base + 41 * MIN);
  } finally {
    delete globalThis.localStorage;
  }
});
