// F-04-19 회차 창 원천: core onsale-opens 200행 상한을 30일 청크·반씩 쪼개기로 넘고, 회차 ID 중복을 지운다.
import { describe, expect, test } from 'vitest';
import {
  CoreFraudEventWindows,
  FRAUD_EVENT_WINDOWS_TIMEOUT_MS,
  FraudEventWindowsUnavailable,
  onsaleOpensOf,
} from '../src/modules/investigations/adapters/core-fraud-event-windows.js';
import { scheduleOf } from '../src/modules/readiness/adapters/http-core-sale-schedule.js';

const NOW = Date.parse('2026-12-03T00:00:00.000Z');
const DAY = 86_400_000;

type Call = { fromMs: number; toMs: number };

function client(handler: (call: Call) => { ok: boolean; status: number; body?: unknown }) {
  const calls: Call[] = [];
  return {
    calls,
    request: async (i: { query: { from: string; to: string } }) => {
      const call = { fromMs: Date.parse(i.query.from), toMs: Date.parse(i.query.to) };
      calls.push(call);
      const r = handler(call);
      return {
        ok: r.ok,
        status: r.status,
        json: async () => r.body,
      } as never;
    },
  };
}

const schedule = {
  async get(eventId: string) {
    return { opensAtMs: NOW - 10 * DAY, saleEndsAtMs: NOW + 10 * DAY, eventId, perPersonLimit: eventId === 'e-1' ? 7 : 3 };
  },
};

describe('F-04-19 core 회차 창', () => {
  test('F-04-19 ⑱ 30일 청크로 나눠 묻고 경계가 겹친 회차는 한 번만 센다', async () => {
    const c = client(({ fromMs, toMs }) => {
      expect(toMs - fromMs).toBeLessThanOrEqual(30 * DAY);
      return {
        ok: true,
        status: 200,
        body: {
          items: [
            { eventId: 'e-1', opensAt: new Date(fromMs).toISOString() },
            // 청크 경계에 걸친 같은 회차
            ...(toMs === NOW ? [{ eventId: 'e-1', opensAt: new Date(fromMs).toISOString() }] : []),
          ],
        },
      };
    });
    const source = new CoreFraudEventWindows({ client: c as never, schedule: schedule as never, limitPerPerson: 4, lookbackMs: 60 * DAY });
    const windows = await source.list(NOW);
    expect(c.calls.length).toBe(2);
    expect(windows.map((w) => w.eventId)).toEqual(['e-1']);
    // 회차 판매 설정의 1인 한도를 환경 기본값(4)으로 덮지 않는다.
    expect(windows[0]?.limitPerPerson).toBe(7);
  });

  test('F-04-19 ⑲ 200행 상한(400)이면 구간을 반으로 쪼개 끝까지 읽는다', async () => {
    const c = client(({ fromMs, toMs }) => {
      if (toMs - fromMs > 7 * DAY) return { ok: false, status: 400 };
      return {
        ok: true,
        status: 200,
        body: { items: [{ eventId: `e-${fromMs}`, opensAt: new Date(fromMs).toISOString() }] },
      };
    });
    const source = new CoreFraudEventWindows({ client: c as never, schedule: schedule as never, limitPerPerson: 4, lookbackMs: 30 * DAY });
    const windows = await source.list(NOW);
    expect(c.calls.some((x) => x.toMs - x.fromMs > 7 * DAY)).toBe(true);
    expect(c.calls.every((x) => x.toMs - x.fromMs <= 30 * DAY)).toBe(true);
    expect(windows.length).toBeGreaterThan(1);
  });

  test('F-04-19 ⑳ 하루보다 잘게 쪼갠 뒤에도 400이면 503 원천 오류로 닫는다', async () => {
    const c = client(() => ({ ok: false, status: 400 }));
    const source = new CoreFraudEventWindows({ client: c as never, schedule: schedule as never, limitPerPerson: 4, lookbackMs: 2 * DAY });
    await expect(source.list(NOW)).rejects.toBeInstanceOf(FraudEventWindowsUnavailable);
  });

  test('F-04-19 ㉑ 응답 모양이 틀리면 503 원천 오류다', () => {
    expect(() => onsaleOpensOf({ items: [{ eventId: 'e-1', opensAt: 'not-a-date' }] })).toThrow(FraudEventWindowsUnavailable);
    expect(() => onsaleOpensOf({})).toThrow(FraudEventWindowsUnavailable);
    expect(FRAUD_EVENT_WINDOWS_TIMEOUT_MS).toBe(5_000);
    expect(scheduleOf({ opensAtMs: 1, saleEndsAtMs: 2, entryOpensAtMs: null, entryClosedAtMs: null, perPersonLimit: 7 })).toMatchObject({ perPersonLimit: 7 });
    expect(scheduleOf({ opensAtMs: 1, saleEndsAtMs: 2, entryOpensAtMs: null, entryClosedAtMs: null })).not.toHaveProperty('perPersonLimit');
    expect(scheduleOf({ opensAtMs: 1, saleEndsAtMs: 2, entryOpensAtMs: null, entryClosedAtMs: null, perPersonLimit: 0 })).toBeUndefined();
  });
});
