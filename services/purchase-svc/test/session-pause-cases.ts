// 판매 일시정지와 겹친 시간을 세션 TTL에 돌려주는 저장소 계약 사례(ADR-0546, S-T46).
// 메모리 저장소(test/purchase-session.test.ts)와 실제 Valkey 8.1 Lua(test-int/purchase-session.int.test.ts)에 똑같이 돈다.
import { expect, test } from 'vitest';
import { type SalePauseWindow, type SalePauseWindows, SESSION_GRACE_MS, SESSION_TTL_MS } from '../src/modules/inventory/index.js';
import { EVENT, newJti, openInput, type SessionHarness } from './purchase-session-cases.js';

const MIN = 60_000;

/** 시험이 바꾸는 정지 구간. 저장소는 이 값만 본다 */
export class ScriptedPauses implements SalePauseWindows {
  list: SalePauseWindow[] = [];
  asked: string[] = [];
  any(): boolean {
    return this.list.length > 0;
  }
  windowsOf(eventId: string): readonly SalePauseWindow[] {
    this.asked.push(eventId);
    return eventId === EVENT ? this.list : [];
  }
  /** 구간을 모두 ms만큼 옛날로 옮긴다(실제 Valkey에서 시간이 지난 것처럼 만들 때) */
  shift(ms: number): void {
    this.list = this.list.map((w) => ({ startMs: w.startMs - ms, ...(w.endMs !== undefined ? { endMs: w.endMs - ms } : {}) }));
  }
}

export interface PauseHarness extends SessionHarness {
  pauses: ScriptedPauses;
  /** 이 세션에게 ms가 지난 것처럼 만든다(메모리는 가짜 시계, Valkey는 세션의 시각 칸과 정지 구간을 옛날로 옮긴다) */
  age(jti: string, ms: number): Promise<void>;
}

export function sessionPauseCases(make: () => Promise<PauseHarness> | PauseHarness): void {
  const opened = async (h: PauseHarness, over: Parameters<typeof openInput>[2] = {}) => {
    const jti = newJti();
    expect((await h.store.open(openInput(h, jti, over))).kind).toBe('CREATED');
    return jti;
  };
  /** 세션이 끝날 때까지 남은 시간 */
  const left = async (h: PauseHarness, jti: string) => (await h.store.read(jti))!.sessionExpiresAtMs - h.now();
  const close = (h: PauseHarness, got: number, want: number) => expect(Math.abs(got - want), `${got} ≈ ${want}`).toBeLessThanOrEqual(h.skewMs);

  test('S-T46 ④ 정지와 겹친 시간만큼 세션 TTL이 늘고, 몇 번을 다시 읽거나 점검해도 한 번만 는다', async () => {
    const h = await make();
    const jti = await opened(h);
    await h.age(jti, 10 * MIN);
    h.pauses.list = [{ startMs: h.now() - 6 * MIN, endMs: h.now() - MIN }];
    close(h, await left(h, jti), SESSION_TTL_MS - 5 * MIN);
    const once = (await h.store.read(jti))!.sessionExpiresAtMs;
    await Promise.all(Array.from({ length: 8 }, () => h.store.sweep(jti)));
    expect((await h.store.read(jti))!.sessionExpiresAtMs).toBe(once);
  });

  test('S-T46 ⑤ 정지가 두 번이면 두 구간을 더해 돌려주고, 이미 돌려준 구간은 다시 세지 않는다', async () => {
    const h = await make();
    const jti = await opened(h);
    await h.age(jti, 5 * MIN);
    h.pauses.list = [{ startMs: h.now() - 3 * MIN, endMs: h.now() - MIN }];
    close(h, await left(h, jti), SESSION_TTL_MS - 3 * MIN);
    await h.age(jti, 5 * MIN);
    h.pauses.list = [...h.pauses.list, { startMs: h.now() - 4 * MIN, endMs: h.now() - 3 * MIN }];
    close(h, await left(h, jti), SESSION_TTL_MS - 7 * MIN);
  });

  test('S-T46 ⑥ 정지 중에 시작한 세션은 시작한 뒤의 정지 시간만 돌려받는다', async () => {
    const h = await make();
    h.pauses.list = [{ startMs: h.now() - 20 * MIN }];
    const jti = await opened(h);
    close(h, await left(h, jti), SESSION_TTL_MS);
    await h.age(jti, 4 * MIN);
    close(h, await left(h, jti), SESSION_TTL_MS);
  });

  test('S-T46 ⑦ 정지 중에는 처음 세션 TTL이 지나도 끝내지 않고 요청도 받는다. 풀린 뒤에는 남아 있던 시간만큼 살고 끝난다', async () => {
    const h = await make();
    const jti = await opened(h);
    await h.age(jti, 23 * MIN);
    h.pauses.list = [{ startMs: h.now() }];
    await h.age(jti, 10 * MIN);
    expect(await h.store.sweep(jti)).toMatchObject({ kind: 'LIVE' });
    close(h, await left(h, jti), 2 * MIN);
    expect(await h.store.advance(jti, 1)).toBe(true);
    h.pauses.list = [{ startMs: h.pauses.list[0]!.startMs, endMs: h.now() }];
    await h.age(jti, MIN);
    expect(await h.store.sweep(jti)).toMatchObject({ kind: 'LIVE' });
    await h.age(jti, 2 * MIN);
    expect(await h.store.sweep(jti)).toMatchObject({ kind: 'ENDED', reason: 'MAX_STAY' });
  });

  test('S-T46 ⑧ 정지 중에도 최대 체류에 닿으면 끝나고, 돌려준 시간은 최대 체류를 넘지 않는다', async () => {
    const h = await make();
    const jti = await opened(h);
    const max = (await h.store.read(jti))!.maxStayUntilMs - h.now();
    h.pauses.list = [{ startMs: h.now() }];
    await h.age(jti, 40 * MIN);
    const s = (await h.store.read(jti))!;
    expect(s.sessionExpiresAtMs).toBe(s.maxStayUntilMs);
    expect(await h.store.sweep(jti)).toMatchObject({ kind: 'LIVE' });
    await h.age(jti, max - 40 * MIN + h.skewMs);
    expect(await h.store.sweep(jti)).toMatchObject({ kind: 'ENDED', reason: 'MAX_STAY' });
  });

  test('S-T46 ⑨ 풀림을 늦게 안 파드가 조금 더 돌려줬어도 줄이지 않고, 다음 정지에서 그만큼 덜 돌려준다', async () => {
    const h = await make();
    const jti = await opened(h);
    await h.age(jti, 5 * MIN);
    h.pauses.list = [{ startMs: h.now() - 4 * MIN }];
    const late = (await h.store.read(jti))!.sessionExpiresAtMs;
    h.pauses.list = [{ startMs: h.now() - 4 * MIN, endMs: h.now() - MIN }];
    expect((await h.store.read(jti))!.sessionExpiresAtMs).toBe(late);
    await h.age(jti, 3 * MIN);
    h.pauses.list = [...h.pauses.list, { startMs: h.now() - 2 * MIN, endMs: h.now() }];
    close(h, await left(h, jti), SESSION_TTL_MS - 3 * MIN);
  });

  test('S-T46 ⑩ 3분 연장은 돌려받은 시한에 더하고, 화면 가시성 답은 돌려받은 끝 시각을 준다', async () => {
    const h = await make();
    const jti = await opened(h);
    await h.age(jti, 10 * MIN);
    h.pauses.list = [{ startMs: h.now() - 5 * MIN, endMs: h.now() - MIN }];
    const live = await h.store.presence(jti, EVENT, true);
    if (live.kind !== 'LIVE') throw new Error('LIVE여야 한다');
    close(h, live.sessionExpiresAtMs - h.now(), SESSION_TTL_MS - 6 * MIN);
    const x = await h.store.extendSession(jti, 'user');
    expect(x).toEqual({ kind: 'OK', sessionExpiresAtMs: live.sessionExpiresAtMs + SESSION_GRACE_MS });
    expect((await h.store.read(jti))!.sessionExpiresAtMs).toBe(live.sessionExpiresAtMs + SESSION_GRACE_MS);
  });

  test('S-T46 ⑪ 다른 회차의 정지는 돌려주지 않고, 최근 정지가 없으면 구간을 묻지 않는다', async () => {
    const h = await make();
    const other = await opened(h, { eventId: 'ev-other' });
    await h.age(other, 5 * MIN);
    h.pauses.list = [{ startMs: h.now() - 4 * MIN, endMs: h.now() - MIN }];
    close(h, await left(h, other), SESSION_TTL_MS - 5 * MIN);
    h.pauses.list = [];
    h.pauses.asked = [];
    await h.store.read(other);
    await h.store.sweep(other);
    expect(h.pauses.asked).toEqual([]);
  });
}
