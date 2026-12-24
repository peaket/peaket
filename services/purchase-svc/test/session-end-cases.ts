// 구매 세션 종료·정리 저장소 계약 사례(PurchaseSessionStore.end·sweep·setPaying, BUILD_ORDER PRF-138, docs/features/seat-hold.md §2 '구매 세션 종료와 정리',
// docs/data.md §3 s:session:{jti}의 pay 칸, src/modules/inventory/adapters/purchase-session-lua.ts의 END_SESSION_LUA·SWEEP_SESSION_LUA·PAY_SESSION_LUA 계약).
// 메모리 저장소(test/purchase-session.test.ts)와 실제 Valkey 8.1 Lua(test-int/purchase-session.int.test.ts, 노드 하나짜리 클러스터 모드 포함)에 똑같이 돈다.
// 세션 만료는 첫 사용부터 25분(SESSION_TTL_MS)이고 유휴 5분이 먼저 끝내지 않는다. 최대 체류는 짧은 기한(1.5초)을 주고 실제로 기다린다.
import { expect, test } from 'vitest';
import { type OpenSessionInput, SESSION_IDLE_MS, SESSION_TTL_MS } from '../src/modules/inventory/index.js';
import { ACCOUNT, EVENT, JOURNEY, newJti, openInput, type SessionHarness } from './purchase-session-cases.js';

/** 종료·정리 사례용 저장소 도구 */
export interface EndHarness extends SessionHarness {
  /** 세션 TTL 칸(sel)을 ms로 직접 쓴다(Valkey만, 시험 전용. 세션이 있을 때만 부른다). 없으면 가짜 시계를 TTL만큼 민다 */
  setDeadline?(jti: string, ms: number): Promise<void>;
}

const OTHER_JOURNEY = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5c';
const BAD_JTI = ['', 'a}b', '{x}', 'a:b', 'a b', 'x'.repeat(65), 'é'];
const near = (a: number, b: number, skew: number) => Math.abs(a - b) <= skew;

/** 열고 CREATED를 확인한다. 회차·여정·최대 체류 같은 열기 입력은 over로 바꾼다 */
async function opened(h: EndHarness, over: Partial<OpenSessionInput> = {}): Promise<{ jti: string; i: OpenSessionInput; startedAtMs: number }> {
  const jti = newJti();
  const i = openInput(h, jti, over);
  const r = await h.store.open(i);
  if (r.kind !== 'CREATED') throw new Error('CREATED여야 한다');
  return { jti, i, startedAtMs: r.startedAtMs };
}

/** 그 세션의 TTL에 닿게 한다(메모리는 가짜 시계, Valkey는 sel 칸을 직접 쓴다) */
async function reachEnd(h: EndHarness, jti: string): Promise<void> {
  if (h.setDeadline) await h.setDeadline(jti, h.now() - 1_000);
  else await h.pass(SESSION_TTL_MS);
}

/** 최대 체류를 짧게(1.5초) 준다 */
const shortMax = () => 1_500;

/** 이 열기 입력의 최대 체류를 지나게 한다(여유 150ms) */
async function passMax(h: EndHarness, i: OpenSessionInput): Promise<void> {
  await h.pass(Math.max(0, i.expiresAtMs - h.now()) + 150);
}

export function sessionEndCases(make: () => Promise<EndHarness> | EndHarness): void {
  // ── end ─────────────────────────────────────────────────────────────────────────────────────────────────────

  test('QT11_ST33_ADR0183_8_ FR-010 HL-10 ㉑ end는 세션이 있으면 회차 ID·여정 ID·계정을 주고 세션 상태를 지운다(홀드 목록은 싣지 않는다): 읽으면 undefined이고 일련번호·행동 요약 표시·시작 표시는 거절되며, 재사용 차단 표지는 남아 같은 입장 토큰으로 다시 열면 ENDED다 [ASVS v5.0.0-8.2.1]', async () => {
    const h = await make();
    const { jti, i } = await opened(h, { eventId: 'ev-end-1', journeyId: OTHER_JOURNEY, accountId: 'acct-end-1' });
    expect(await h.store.advance(jti, 1)).toBe(true);
    expect(await h.store.claimSeatBehavior(jti)).toBe(true);
    expect(await h.store.end(jti)).toEqual({ eventId: 'ev-end-1', journeyId: OTHER_JOURNEY, accountId: 'acct-end-1' });
    expect(await h.store.read(jti)).toBeUndefined();
    expect(await h.store.advance(jti, 2)).toBe(false);
    expect(await h.store.claimSeatBehavior(jti)).toBeNull();
    expect(await h.store.markStarted(jti)).toBe(false);
    // 같은 입장 토큰·키 없는 재요청·다시 받은 입장 토큰(더 늦은 exp) 모두 새 세션을 열지 못한다
    expect(await h.store.open(i)).toEqual({ kind: 'ENDED' });
    expect(await h.store.open({ ...i, clientKey: undefined })).toEqual({ kind: 'ENDED' });
    const reissued = openInput(h, jti, { eventId: 'ev-end-1', expiresAtMs: i.expiresAtMs + 40 * 60_000, reissueUntilMs: i.reissueUntilMs + 40 * 60_000 });
    expect(await h.store.open(reissued)).toEqual({ kind: 'ENDED' });
    expect(await h.store.read(jti)).toBeUndefined();
  });

  test('QT11_end를 두 번 부르면 둘째는 null이다(한 번만 끝난다). 동시에 여러 번 불러도 끝내는 쪽은 하나다', async () => {
    const h = await make();
    const a = await opened(h);
    expect(await h.store.end(a.jti)).toEqual({ eventId: EVENT, journeyId: JOURNEY, accountId: ACCOUNT });
    expect(await h.store.end(a.jti)).toBeNull();
    expect(await h.store.end(a.jti)).toBeNull();

    const b = await opened(h);
    const rs = await Promise.all(Array.from({ length: 20 }, () => h.store.end(b.jti)));
    expect(rs.filter((r) => r !== null)).toEqual([{ eventId: EVENT, journeyId: JOURNEY, accountId: ACCOUNT }]);
    expect(rs.filter((r) => r === null)).toHaveLength(19);
  });

  test('QT11_세션이 없으면 end는 null이고 아무것도 만들지 않는다: 읽으면 undefined이고, 같은 jti로 열면 ENDED가 아니라 CREATED다(재사용 차단 표지도 만들지 않았다) [ASVS v5.0.0-8.2.2]', async () => {
    const h = await make();
    const jti = newJti();
    expect(await h.store.end(jti)).toBeNull();
    expect(await h.store.read(jti)).toBeUndefined();
    expect(await h.store.advance(jti, 1)).toBe(false);
    expect((await h.store.open(openInput(h, jti))).kind).toBe('CREATED');
  });

  test('QT11_POL009_Paying인 세션도 end로 끝난다(Active·Paying 모두)', async () => {
    const h = await make();
    const { jti } = await opened(h);
    expect(await h.store.setPaying(jti, true)).toBe(true);
    expect(await h.store.end(jti)).toEqual({ eventId: EVENT, journeyId: JOURNEY, accountId: ACCOUNT });
    expect(await h.store.read(jti)).toBeUndefined();
    expect(await h.store.sweep(jti)).toEqual({ kind: 'GONE' });
    expect(await h.store.setPaying(jti, false)).toBe(false);
    expect(await h.store.setPaying(jti, true)).toBe(false);
  });

  test('QT11_end는 그 세션만 끝낸다: 다른 세션의 상태·일련번호 올리기는 그대로다', async () => {
    const h = await make();
    const a = await opened(h);
    const b = await opened(h);
    expect(await h.store.advance(b.jti, 4)).toBe(true);
    const before = await h.store.read(b.jti);
    expect(await h.store.end(a.jti)).not.toBeNull();
    expect(await h.store.read(b.jti)).toEqual(before);
    expect(await h.store.advance(b.jti, 5)).toBe(true);
    expect(await h.store.sweep(b.jti)).toMatchObject({ kind: 'LIVE' });
  });

  test('end·sweep·setPaying의 jti가 키 조각 모양이 아니면 RangeError이고 아무것도 쓰지 않는다 [ASVS v5.0.0-1.2.4]', async () => {
    const h = await make();
    for (const bad of BAD_JTI) {
      await expect(h.store.end(bad), `end ${bad}`).rejects.toThrow(RangeError);
      await expect(h.store.sweep(bad), `sweep ${bad}`).rejects.toThrow(RangeError);
      await expect(h.store.setPaying(bad, true), `setPaying ${bad}`).rejects.toThrow(RangeError);
      await expect(h.store.setPaying(bad, false), `setPaying false ${bad}`).rejects.toThrow(RangeError);
    }
    // 살아 있는 세션은 이 호출들로 달라지지 않는다
    const { jti } = await opened(h);
    const before = await h.store.read(jti);
    await expect(h.store.end('a}b')).rejects.toThrow(RangeError);
    expect(await h.store.read(jti)).toEqual(before);
  });

  // ── sweep ───────────────────────────────────────────────────────────────────────────────────────────────────

  test('QT11_sweep: 세션 상태가 없으면 GONE이고 아무것도 만들지 않는다(같은 jti로 열면 CREATED)', async () => {
    const h = await make();
    const jti = newJti();
    expect(await h.store.sweep(jti)).toEqual({ kind: 'GONE' });
    expect(await h.store.read(jti)).toBeUndefined();
    expect((await h.store.open(openInput(h, jti))).kind).toBe('CREATED');
    // 만들어진 세션에 점검이 지난 흔적이 남지 않았다: 갓 열렸으니 LIVE다
    expect(await h.store.sweep(jti)).toMatchObject({ kind: 'LIVE' });
  });

  test('QT11_POL009_sweep: 살아 있고 최대 체류·세션 TTL 앞이면 LIVE이고 다음 점검 = min(최대 체류, 세션 TTL)이다. 아무것도 바꾸지 않는다', async () => {
    const h = await make();
    const a = await opened(h);
    const beforeA = await h.store.read(a.jti);
    const expected = Math.min(a.i.expiresAtMs, a.startedAtMs + SESSION_TTL_MS);
    expect(await h.store.sweep(a.jti)).toEqual({ kind: 'LIVE', nextCheckMs: expected });
    expect(await h.store.sweep(a.jti)).toEqual({ kind: 'LIVE', nextCheckMs: expected });
    expect(await h.store.read(a.jti)).toEqual(beforeA);

    // 최대 체류가 세션 TTL보다 이르면 다음 점검은 최대 체류다
    const b = await opened(h, { expiresAtMs: h.now() + 60_000 });
    const beforeB = await h.store.read(b.jti);
    expect(await h.store.sweep(b.jti)).toEqual({ kind: 'LIVE', nextCheckMs: b.i.expiresAtMs });
    expect(await h.store.read(b.jti)).toEqual(beforeB);
    expect(await h.store.advance(b.jti, 1)).toBe(true);
  });

  test('QT11_ADR0183_11_ FR-010 HL-10 ㉒ sweep: 최대 체류에 닿으면 ENDED(MAX_STAY)로 회차·여정·계정·끝낸 시각만 주고(홀드 목록은 싣지 않는다) 세션 상태를 지운다. 재사용 차단 표지는 남는다 [ASVS v5.0.0-9.2.1]', async () => {
    const h = await make();
    const { jti, i } = await opened(h, { eventId: 'ev-sw-1', journeyId: OTHER_JOURNEY, accountId: 'acct-sw-1', expiresAtMs: h.now() + shortMax() });
    expect(await h.store.sweep(jti)).toMatchObject({ kind: 'LIVE' });
    await passMax(h, i);
    const r = await h.store.sweep(jti);
    expect(r).toMatchObject({ kind: 'ENDED', reason: 'MAX_STAY', eventId: 'ev-sw-1', journeyId: OTHER_JOURNEY, accountId: 'acct-sw-1' });
    if (r.kind !== 'ENDED') return;
    expect(Object.keys(r).sort()).toEqual(['accountId', 'endedAtMs', 'eventId', 'journeyId', 'kind', 'reason']);
    expect(r.endedAtMs).toBeGreaterThanOrEqual(i.expiresAtMs);
    expect(near(r.endedAtMs, h.now(), h.skewMs)).toBe(true);
    expect(await h.store.read(jti)).toBeUndefined();
    expect(await h.store.advance(jti, 1)).toBe(false);
    expect(await h.store.sweep(jti)).toEqual({ kind: 'GONE' });
    const reissued = openInput(h, jti, { eventId: 'ev-sw-1', expiresAtMs: h.now() + 40 * 60_000, reissueUntilMs: h.now() + 85 * 60_000 });
    expect(await h.store.open(reissued)).toEqual({ kind: 'ENDED' });
  });

  test('S-T33 ⑥ HOT070_ FR-010 HL-10 ㉓ sweep: 어느 까닭으로 끝내든(세션 TTL·화면을 숨긴 채 유예 지남·보이는 화면의 하트비트 끊김) 그 세션의 계정을 돌려준다. 이 계정으로 회차 슬롯의 목록에 남은 홀드를 푼다', async () => {
    const h = await make();
    const timing = { absentGraceMs: 800, presenceLeaseMs: 800 };
    const ttl = await opened(h, { eventId: 'ev-sw-h1', accountId: 'acct-ttl' });
    await reachEnd(h, ttl.jti);
    expect(await h.store.sweep(ttl.jti)).toMatchObject({ kind: 'ENDED', reason: 'MAX_STAY', eventId: 'ev-sw-h1', accountId: 'acct-ttl' });
    const hidden = await opened(h, { eventId: 'ev-sw-h2', accountId: 'acct-hidden' });
    const quiet = await opened(h, { eventId: 'ev-sw-h3', accountId: 'acct-quiet' });
    expect((await h.store.presence(hidden.jti, 'ev-sw-h2', false, timing)).kind).toBe('LIVE');
    expect((await h.store.presence(quiet.jti, 'ev-sw-h3', true, timing)).kind).toBe('LIVE');
    await h.pass(1_000);
    expect(await h.store.sweep(hidden.jti, timing)).toMatchObject({ kind: 'ENDED', reason: 'LEFT', eventId: 'ev-sw-h2', accountId: 'acct-hidden' });
    expect(await h.store.sweep(quiet.jti, timing)).toMatchObject({ kind: 'ENDED', reason: 'LEFT', eventId: 'ev-sw-h3', accountId: 'acct-quiet' });
  });

  test('QT11_POL009_sweep: 세션 TTL에 닿으면 ENDED(MAX_STAY)로 회차·여정·끝낸 시각을 주고 세션 상태를 지운다. 최대 체류 앞이라 세션 TTL 경계로 끝난다', async () => {
    const h = await make();
    const { jti, i } = await opened(h, { eventId: 'ev-sw-2', journeyId: OTHER_JOURNEY });
    await reachEnd(h, jti);
    const r = await h.store.sweep(jti);
    expect(r).toMatchObject({ kind: 'ENDED', reason: 'MAX_STAY', eventId: 'ev-sw-2', journeyId: OTHER_JOURNEY });
    if (r.kind !== 'ENDED') return;
    expect(r.endedAtMs).toBeLessThan(i.expiresAtMs);
    expect(near(r.endedAtMs, h.now(), h.skewMs)).toBe(true);
    expect(await h.store.read(jti)).toBeUndefined();
    expect(await h.store.advance(jti, 1)).toBe(false);
    expect(await h.store.sweep(jti)).toEqual({ kind: 'GONE' });
    expect(await h.store.open(i)).toEqual({ kind: 'ENDED' });
  });

  test('QT11_POL009_ADR0183_8_sweep: 일련번호를 올려도 세션 TTL은 그대로이고 그 경계에서 MAX_STAY로 끝난다. 올리지 못한 요청은 상태를 바꾸지 않는다', async () => {
    const h = await make();
    const { jti, startedAtMs } = await opened(h);
    expect(await h.store.advance(jti, 1)).toBe(true);
    const s = (await h.store.read(jti))!;
    expect(s.sessionExpiresAtMs).toBe(startedAtMs + SESSION_TTL_MS);
    expect(await h.store.sweep(jti)).toEqual({ kind: 'LIVE', nextCheckMs: Math.min(s.maxStayUntilMs, s.sessionExpiresAtMs) });
    expect(await h.store.advance(jti, 1)).toBe(false);
    expect((await h.store.read(jti))?.lastSeq).toBe(s.lastSeq);
    await reachEnd(h, jti);
    expect(await h.store.sweep(jti)).toMatchObject({ kind: 'ENDED', reason: 'MAX_STAY' });
  });

  test('QT11_POL009_sweep: 세션 TTL과 최대 체류가 같은 순간이거나 둘 다 지났으면 MAX_STAY로 끝난다', async () => {
    const h = await make();
    const { jti } = await opened(h, { eventId: 'ev-sw-3', expiresAtMs: h.now() + SESSION_TTL_MS });
    await reachEnd(h, jti);
    expect(await h.store.sweep(jti)).toMatchObject({ kind: 'ENDED', reason: 'MAX_STAY', eventId: 'ev-sw-3' });
    expect(await h.store.read(jti)).toBeUndefined();
    expect(await h.store.sweep(jti)).toEqual({ kind: 'GONE' });
  });

  test('QT11_POL009_ADR0183_11_sweep: Paying이면 세션 TTL·최대 체류 안에서 LIVE이고 다음 점검은 min(최대 체류, 세션 TTL, 지금 + 유휴 5분)이다. 상태는 그대로다', async () => {
    const h = await make();
    const { jti, i, startedAtMs } = await opened(h);
    expect(await h.store.setPaying(jti, true)).toBe(true);
    const before = await h.store.read(jti);
    const r = await h.store.sweep(jti);
    expect(r.kind).toBe('LIVE');
    if (r.kind !== 'LIVE') return;
    const cap = Math.min(i.expiresAtMs, startedAtMs + SESSION_TTL_MS);
    expect(r.nextCheckMs).toBeLessThanOrEqual(Math.min(cap, h.now() + SESSION_IDLE_MS + h.skewMs));
    expect(r.nextCheckMs).toBeGreaterThanOrEqual(Math.min(cap, h.now() + SESSION_IDLE_MS - h.skewMs));
    expect(await h.store.read(jti)).toEqual(before);
    expect(await h.store.advance(jti, 1)).toBe(true);
  });

  test('QT11_POL009_sweep: Paying이어도 최대 체류에 닿으면 MAX_STAY로 끝난다(안전장치, T10) [ASVS v5.0.0-9.2.1]', async () => {
    const h = await make();
    const { jti, i } = await opened(h, { eventId: 'ev-sw-4', expiresAtMs: h.now() + shortMax() });
    expect(await h.store.setPaying(jti, true)).toBe(true);
    await passMax(h, i);
    expect(await h.store.sweep(jti)).toMatchObject({ kind: 'ENDED', reason: 'MAX_STAY', eventId: 'ev-sw-4' });
    expect(await h.store.read(jti)).toBeUndefined();
    expect(await h.store.sweep(jti)).toEqual({ kind: 'GONE' });
  });

  test('QT11_sweep: end로 끝난 세션을 점검하면 GONE이다. 점검이 끝낸 세션에 end를 부르면 null이다', async () => {
    const h = await make();
    const a = await opened(h);
    expect(await h.store.end(a.jti)).not.toBeNull();
    expect(await h.store.sweep(a.jti)).toEqual({ kind: 'GONE' });

    const b = await opened(h);
    await reachEnd(h, b.jti);
    expect(await h.store.sweep(b.jti)).toMatchObject({ kind: 'ENDED', reason: 'MAX_STAY' });
    expect(await h.store.end(b.jti)).toBeNull();
  });

  test('QT11_sweep: 끝낼 세션을 동시에 점검하고 end를 불러도 끝내는 쪽은 하나다(점검은 ENDED 하나, 나머지는 GONE / end는 null)', async () => {
    const h = await make();
    const { jti, i } = await opened(h, { expiresAtMs: h.now() + shortMax() });
    await passMax(h, i);
    const [sweeps, ends] = await Promise.all([
      Promise.all(Array.from({ length: 15 }, () => h.store.sweep(jti))),
      Promise.all(Array.from({ length: 5 }, () => h.store.end(jti))),
    ]);
    const endedBySweep = sweeps.filter((r) => r.kind === 'ENDED').length;
    const endedByEnd = ends.filter((r) => r !== null).length;
    expect(endedBySweep + endedByEnd).toBe(1);
    expect(sweeps.every((r) => r.kind === 'ENDED' || r.kind === 'GONE')).toBe(true);
    expect(await h.store.read(jti)).toBeUndefined();
  });

  // ── setPaying ───────────────────────────────────────────────────────────────────────────────────────────────

  test('POL009_ADR0183_11_setPaying: 세션이 있으면 true이고 같은 값을 두 번 써도 true다. true는 유휴 시한을 바꾸지 않아 세션 상태 읽기 결과는 그대로다', async () => {
    const h = await make();
    const { jti } = await opened(h);
    expect(await h.store.advance(jti, 3)).toBe(true);
    const before = await h.store.read(jti);
    expect(await h.store.setPaying(jti, true)).toBe(true);
    expect(await h.store.setPaying(jti, true)).toBe(true);
    expect(await h.store.read(jti)).toEqual(before);
    expect(await h.store.setPaying(jti, false)).toBe(true);
    expect(await h.store.setPaying(jti, false)).toBe(true);
    expect((await h.store.read(jti))?.lastSeq).toBe(3);
  });

  test('POL009_setPaying: 세션이 없으면 true·false 모두 false이고 아무것도 만들지 않는다(그 뒤 새로 연 세션이 Paying 표시를 물려받지 않는다) [ASVS v5.0.0-8.2.2]', async () => {
    const h = await make();
    const jti = newJti();
    expect(await h.store.setPaying(jti, true)).toBe(false);
    expect(await h.store.setPaying(jti, false)).toBe(false);
    expect(await h.store.read(jti)).toBeUndefined();
    expect(await h.store.sweep(jti)).toEqual({ kind: 'GONE' });
    expect((await h.store.open(openInput(h, jti))).kind).toBe('CREATED');
    await reachEnd(h, jti);
    expect(await h.store.sweep(jti)).toMatchObject({ kind: 'ENDED', reason: 'MAX_STAY' });
  });

  test('POL009_setPaying: 끝난 세션에는 false이다(end로 끝났든 점검이 끝냈든). 끝난 세션을 되살리지 않는다', async () => {
    const h = await make();
    const a = await opened(h);
    expect(await h.store.end(a.jti)).not.toBeNull();
    expect(await h.store.setPaying(a.jti, true)).toBe(false);
    expect(await h.store.setPaying(a.jti, false)).toBe(false);
    expect(await h.store.read(a.jti)).toBeUndefined();

    const b = await opened(h);
    await reachEnd(h, b.jti);
    expect(await h.store.sweep(b.jti)).toMatchObject({ kind: 'ENDED' });
    expect(await h.store.setPaying(b.jti, true)).toBe(false);
    expect(await h.store.read(b.jti)).toBeUndefined();
    expect(await h.store.open(b.i)).toEqual({ kind: 'ENDED' });
  });

  test('POL009_ADR0183_11_setPaying(false): pay 표시를 지우고 유휴 시한을 세션 TTL 이상으로 다시 쓴다. 그 뒤 세션 TTL에 MAX_STAY로 끝난다 (T8)', async () => {
    const h = await make();
    const { jti } = await opened(h);
    expect(await h.store.setPaying(jti, true)).toBe(true);
    expect(await h.store.sweep(jti)).toMatchObject({ kind: 'LIVE' });

    expect(await h.store.setPaying(jti, false)).toBe(true);
    const s = (await h.store.read(jti))!;
    expect(s.idleUntilMs).toBe(Math.max(h.now() + SESSION_IDLE_MS, s.sessionExpiresAtMs));
    expect(Math.abs(s.idleUntilMs - s.sessionExpiresAtMs)).toBeLessThanOrEqual(h.skewMs);

    await reachEnd(h, jti);
    expect(await h.store.sweep(jti)).toMatchObject({ kind: 'ENDED', reason: 'MAX_STAY' });
  });

  test('POL009_ADR0496 결제 중에 화면 신호가 끊겼던 세션은 setPaying(false)로 Active에 돌아온 때부터 화면 임대를 다시 센다: 결제창에 있던 시간 때문에 곧바로 LEFT로 끝나지 않고, 그 뒤에도 신호가 없으면 LEFT로 끝난다 (T8)', async () => {
    const h = await make();
    const timing = { presenceLeaseMs: 1_000, absentGraceMs: 500 };
    // 하나는 화면을 숨긴 채 결제에 들어갔고(away), 하나는 보이던 화면이 결제창으로 떠났다(seen)
    for (const visible of [false, true]) {
      const { jti } = await opened(h);
      expect(await h.store.presence(jti, EVENT, visible, timing)).toMatchObject({ kind: 'LIVE' });
      expect(await h.store.setPaying(jti, true)).toBe(true);
      await h.pass(1_200);
      expect(await h.store.sweep(jti, timing)).toMatchObject({ kind: 'LIVE' });
      expect(await h.store.setPaying(jti, false)).toBe(true);
      expect(await h.store.sweep(jti, timing), `visible ${visible}`).toMatchObject({ kind: 'LIVE' });
      await h.pass(1_200);
      expect(await h.store.sweep(jti, timing), `visible ${visible}`).toMatchObject({ kind: 'ENDED', reason: 'LEFT' });
    }
  });

  test('POL009_setPaying(false)는 Active 세션에도 유휴 시한을 세션 TTL 이상으로 다시 쓴다. 일련번호·최대 체류는 그대로다', async () => {
    const h = await make();
    const { jti } = await opened(h);
    expect(await h.store.advance(jti, 2)).toBe(true);
    await h.pass(1_100);
    const before = (await h.store.read(jti))!;
    expect(await h.store.setPaying(jti, false)).toBe(true);
    const after = (await h.store.read(jti))!;
    expect(after.idleUntilMs).toBe(after.sessionExpiresAtMs);
    expect({ ...after, idleUntilMs: 0, sessionExpiresAtMs: 0 }).toEqual({ ...before, idleUntilMs: 0, sessionExpiresAtMs: 0 });
  });

  test('POL009_Paying 표시는 세션마다 따로다: 한 세션을 Paying으로 해도 다른 세션은 그대로이고, 둘 다 세션 TTL에서 MAX_STAY로 끝난다', async () => {
    const h = await make();
    const paying = await opened(h);
    const active = await opened(h);
    expect(await h.store.setPaying(paying.jti, true)).toBe(true);
    expect(await h.store.sweep(paying.jti)).toMatchObject({ kind: 'LIVE' });
    expect(await h.store.sweep(active.jti)).toMatchObject({ kind: 'LIVE' });
    if (h.setDeadline) {
      await reachEnd(h, paying.jti);
      await reachEnd(h, active.jti);
    } else await h.pass(SESSION_TTL_MS);
    expect(await h.store.sweep(paying.jti)).toMatchObject({ kind: 'ENDED', reason: 'MAX_STAY' });
    expect(await h.store.sweep(active.jti)).toMatchObject({ kind: 'ENDED', reason: 'MAX_STAY' });
  });
}
