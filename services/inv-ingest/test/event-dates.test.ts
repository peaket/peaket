// 공연일 목록을 켜 둔 채로 다시 읽기(ADR-0729, RC-02).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { watchEventDates } from '../src/events.js';

const A = '0192f3a4-1111-7abc-8def-0123456789ab';
const B = '0192f3a4-2222-7abc-8def-0123456789ab';
const text = (events: Record<string, string>) => JSON.stringify({ events });

describe('공연일 목록 다시 읽기', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const watch = (first: string) => {
    let now = first;
    const errors: unknown[] = [];
    const w = watchEventDates({ path: '/dates.json', reloadMs: 1_000, readFile: () => now, onError: (e) => errors.push(e) });
    return { ...w, errors, write: (next: string) => (now = next) };
  };

  it('RC-02 ① 새 회차와 바뀐 공연일이 들어오고, 빠진 회차는 없어진다', () => {
    const w = watch(text({ [A]: '2027-01-10' }));
    w.write(text({ [B]: '2027-02-10' }));
    expect(w.dates.get(A)).toBe('2027-01-10');
    vi.advanceTimersByTime(1_000);
    expect([...w.dates]).toEqual([[B, '2027-02-10']]);
    w.stop();
  });

  it('RC-02 ② 틀린 파일이면 마지막 판을 쓰고 알리며, 고쳐지면 다시 읽는다', () => {
    const w = watch(text({ [A]: '2027-01-10' }));
    w.write(text({ [A]: '2027-02-31' }));
    vi.advanceTimersByTime(1_000);
    expect(w.dates.get(A)).toBe('2027-01-10');
    expect(w.errors).toHaveLength(1);
    w.write(text({ [A]: '2027-03-01' }));
    vi.advanceTimersByTime(1_000);
    expect(w.dates.get(A)).toBe('2027-03-01');
    w.stop();
  });

  it('RC-02 ③ 처음부터 틀렸으면 시작하지 않는다', () => {
    expect(() => watch(text({ [A]: 'soon' }))).toThrow(/공연일/);
  });
});
