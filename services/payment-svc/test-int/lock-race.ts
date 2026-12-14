// 두 연결의 쓰기를 겹치는 공용 도우미(F-06-3 IR-02의 settlement-release-race.int.test.ts에서 옮김, FIX-payout-cancel-race 계획 §5.1).
// 차례를 만드는 법: 문지기 연결이 행 하나를 잡으면 먼저 시작한 쪽이 자기 잠금을 쥔 채 그 행에서 멈춘다. 둘째가 잠금을 기다리거나 끝날 때까지 본 뒤 문지기를 푼다.
// 둘째가 막히지 않고 끝나는 것은 잠그지 않는 코드의 모습이라 '끝남'도 받아들인다.
import type pg from 'pg';
import { expect } from 'vitest';

export type Outcome<T> = { ok: true; value: T } | { ok: false; error: unknown };

/** 끝난 결과와 '끝났나'를 함께 본다. 던져도 시험이 바로 깨지지 않는다 */
export const settle = <T>(p: Promise<T>): { outcome: Promise<Outcome<T>>; ended: () => boolean } => {
  let done = false;
  const outcome = p.then((value): Outcome<T> => ({ ok: true, value }), (error: unknown): Outcome<T> => ({ ok: false, error })).finally(() => {
    done = true;
  });
  return { outcome, ended: () => done };
};

/** 그 연결이 잠금을 기다리는 것을 본다. ended를 주면 막히지 않고 끝난 것도 받아들인다 */
export const untilWaiting = async (watcher: pg.Client, app: string, ended: () => boolean = () => false): Promise<'waiting' | 'ended'> => {
  for (let i = 0; i < 1_000; i += 1) {
    const rows = (await watcher.query("select count(*)::int as n from pg_stat_activity where application_name = $1 and wait_event_type = 'Lock'", [app])).rows;
    if (Number(rows[0]!.n) > 0) return 'waiting';
    if (ended()) return 'ended';
    // fixed-wait: 잠금 대기는 알림이 없어 pg_stat_activity를 짧게 되묻는다(한도 안에 안 보이면 실패) F-06-3 IR-02
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`${app} 연결이 잠금을 기다리지 않았다`);
};

/** 오류와 그 원인에서 PostgreSQL 오류 코드를 찾는다 */
export const pgCode = (e: unknown): string | undefined => {
  for (let at = e; at instanceof Error; at = at.cause) if ('code' in at && typeof at.code === 'string' && /^[0-9A-Z]{5}$/.test(at.code)) return at.code;
  return undefined;
};

export const expectNoDeadlock = (outcomes: readonly Outcome<unknown>[]): void => {
  expect(outcomes.map((o) => (o.ok ? undefined : pgCode(o.error))), '교착(40P01)으로 끝난 쪽이 있다').not.toContain('40P01');
};

/** 문지기가 이미 행을 잡은 상태에서 first(appA)가 멈춘 뒤 second(appB)를 겹치고 문지기를 푼다. 둘 다 교착 없이 끝난다 */
export const raceBehind = async <T, U>(o: { gatekeeper: pg.Client; watcher: pg.Client; appA: string; appB: string }, first: () => Promise<T>, second: () => Promise<U>): Promise<[Outcome<T>, Outcome<U>]> => {
  const a = settle(first());
  await untilWaiting(o.watcher, o.appA);
  const b = settle(second());
  await untilWaiting(o.watcher, o.appB, b.ended);
  await o.gatekeeper.query('commit');
  const outcomes: [Outcome<T>, Outcome<U>] = [await a.outcome, await b.outcome];
  expectNoDeadlock(outcomes);
  return outcomes;
};
