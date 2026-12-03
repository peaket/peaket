// 결과 0건 검색어 주간 목록의 단위 시험(BUILD_ORDER HOT-280 잔여, 계획 docs/review/plans/F-10-1.md '잔여 2026-12-03', ADR-0414, SR-T17).
// 정본: docs/features/search.md §11 '0건 검색어 목록'(주마다, 서로 다른 요청으로 5번 [가정] 이상, 상위 50개, 로그 보존이 지나면 함께 지워진다),
// '검색어 가리기와 최소 빈도'(search_query 줄과 같은 가린 값), docs/observability.md §10 정형 로그 30일. '한 주'는 KST 월요일 0시부터 7일이다.
// 파드 안 모음의 상한 500개·더하기 주기 60초·5번 미만 줄 지우기 유예 1시간은 계획의 [가정] 값이다. 값은 계획·정본에서 적고 코드 상수를 가져오지 않는다.
// 저장소는 포트(ZeroQueryStore)를 구현한 메모리 짝 가짜다. 같은 계약을 test-int/search-zero-queries.int.test.ts가 PostgreSQL 어댑터로 돈다.
import { fakeClock, PlatformMetrics } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { kstWeekStartOf, MemoryZeroQueryStore, ZeroQueryRecorder, type ZeroQueryCount, type ZeroQueryStore } from '../src/modules/catalog/index.js';

const H = 3_600_000;
const D = 24 * H;
/** 2026-12-02(수) 12:00 KST. 그 주 월요일은 2026-11-30 */
const WED_NOON = Date.parse('2026-12-02T03:00:00.000Z');
const WEEK = '2026-11-30';
/** 그 주의 끝 = 다음 월요일 2026-12-07 0시 KST */
const WEEK_END = Date.parse('2026-12-06T15:00:00.000Z');
const all = { min: 1, limit: 1000 };

/** 처음 한 번(또는 n번) 더하기에 실패하는 저장소(같은 포트, 나머지는 메모리 짝 가짜에 맡긴다) */
class FailingStore implements ZeroQueryStore {
  constructor(
    readonly inner: MemoryZeroQueryStore,
    public failures: number,
  ) {}
  async add(counts: readonly ZeroQueryCount[], at: Date): Promise<void> {
    if (this.failures > 0) {
      this.failures -= 1;
      throw new Error('저장소를 잠시 쓸 수 없다');
    }
    await this.inner.add(counts, at);
  }
  top(weekStart: string, o: { min: number; limit: number }) {
    return this.inner.top(weekStart, o);
  }
  purge(o: { expiredThrough: string; rareThrough: string; rareBelow: number }) {
    return this.inner.purge(o);
  }
}

const metricLine = async (metrics: PlatformMetrics, name: string) => (await metrics.registry.metrics()).split('\n').find((l) => l.startsWith(`${name} `) || l.startsWith(`${name}{`));

describe('결과 0건 검색어 주간 목록(HOT-280 잔여, ADR-0414)', () => {
  test('SR-T17 주간 목록 ① 한 주는 KST 월요일 0시부터 7일이다', () => {
    // 2026-11-30(월) 0시 KST = 2026-11-29T15:00:00Z
    expect(kstWeekStartOf(Date.parse('2026-11-29T15:00:00.000Z'))).toBe('2026-11-30');
    // 일요일 23:59:59.999 KST는 지난주
    expect(kstWeekStartOf(Date.parse('2026-11-29T14:59:59.999Z'))).toBe('2026-11-23');
    // UTC로는 월요일 20시지만 KST로는 화요일 오전 5시: 같은 주
    expect(kstWeekStartOf(Date.parse('2026-11-30T20:00:00.000Z'))).toBe('2026-11-30');
    // 그 주의 마지막 순간과 다음 주의 첫 순간
    expect(kstWeekStartOf(WEEK_END - 1)).toBe('2026-11-30');
    expect(kstWeekStartOf(WEEK_END)).toBe('2026-12-07');
    // 해 넘김: 2027-01-03(일) 23:00 KST는 2026-12-28(월) 주
    expect(kstWeekStartOf(new Date('2027-01-03T14:00:00.000Z'))).toBe('2026-12-28');
  });

  test('SR-T17 주간 목록 ② 0건 검색만 가린 값으로 모아 한 번에 더한다', async () => {
    const clock = fakeClock({ now: WED_NOON });
    const store = new MemoryZeroQueryStore();
    const rec = new ZeroQueryRecorder(store, clock);
    for (let i = 0; i < 4; i++) rec.record('루멘 [전화]', 0);
    // 결과가 있는 검색은 세지 않는다
    rec.record('루멘 [전화]', 3);
    // 검색어가 없는 목록(필터만)은 검색어가 아니다
    rec.record('', 0);
    // 제어 글자가 든 검색어는 공연 이름이 될 수 없어 세지 않는다(NUL은 PostgreSQL text에 넣을 수 없다)
    rec.record('a\u0000b', 0);
    rec.record('a\u0007b', 0);
    for (let i = 0; i < 5; i++) rec.record('오로라', 0);
    // 더하기 전에는 저장소에 아무것도 없다(검색마다 DB에 쓰지 않는다)
    expect(await store.top(WEEK, all)).toEqual([]);
    await rec.flush();
    expect(await store.top(WEEK, all)).toEqual([
      { query: '오로라', count: 5 },
      { query: '루멘 [전화]', count: 4 },
    ]);
    // 이미 더한 수를 다음 차례에 다시 더하지 않는다
    await rec.flush();
    expect(await store.top(WEEK, all)).toEqual([
      { query: '오로라', count: 5 },
      { query: '루멘 [전화]', count: 4 },
    ]);
    // 주가 바뀌면(다음 월요일 0시 30분 KST) 새 주에 센다. 지난주 줄은 그대로다(유예 1시간 안)
    clock.advance(WEEK_END + 30 * 60_000 - clock.now());
    rec.record('오로라', 0);
    rec.record('오로라', 0);
    await rec.flush();
    expect(await store.top('2026-12-07', all)).toEqual([{ query: '오로라', count: 2 }]);
    expect(await store.top(WEEK, all)).toEqual([
      { query: '오로라', count: 5 },
      { query: '루멘 [전화]', count: 4 },
    ]);
  });

  test('SR-T17 주간 목록 ③ 서로 다른 검색어 상한(500개)을 넘으면 새 검색어를 버리고 search_zero_query_dropped_total로 센다', async () => {
    const clock = fakeClock({ now: WED_NOON });
    const store = new MemoryZeroQueryStore();
    const metrics = new PlatformMetrics('core-svc');
    const rec = new ZeroQueryRecorder(store, clock).register(metrics.registry);
    for (let i = 0; i < 500; i++) rec.record(`검색어${i}`, 0);
    // 501번째 새 검색어는 버린다
    rec.record('넘침', 0);
    rec.record('넘침', 0);
    // 이미 모은 검색어는 상한과 상관없이 센다
    rec.record('검색어0', 0);
    await rec.flush();
    const rows = await store.top(WEEK, all);
    expect(rows).toHaveLength(500);
    expect(rows.filter((r) => r.query === '넘침')).toEqual([]);
    expect(rows.filter((r) => r.query === '검색어0')).toEqual([{ query: '검색어0', count: 2 }]);
    expect(await metricLine(metrics, 'search_zero_query_dropped_total')).toBe('search_zero_query_dropped_total 2');
    // 더한 뒤에는 모음이 비므로 다시 받는다
    rec.record('넘침', 0);
    await rec.flush();
    expect((await store.top(WEEK, all)).filter((r) => r.query === '넘침')).toEqual([{ query: '넘침', count: 1 }]);
    expect(await metricLine(metrics, 'search_zero_query_dropped_total')).toBe('search_zero_query_dropped_total 2');
  });

  test('SR-T17 주간 목록 ④ 더하기가 실패하면 모은 수를 잃지 않고 다음 차례에 더한다', async () => {
    const clock = fakeClock({ now: WED_NOON });
    const inner = new MemoryZeroQueryStore();
    const store = new FailingStore(inner, 1);
    const rec = new ZeroQueryRecorder(store, clock);
    for (let i = 0; i < 3; i++) rec.record('오로라', 0);
    await expect(rec.flush()).rejects.toThrow('저장소를 잠시 쓸 수 없다');
    expect(await inner.top(WEEK, all)).toEqual([]);
    rec.record('오로라', 0);
    rec.record('오로라', 0);
    await rec.flush();
    // 실패한 차례의 3 + 그 뒤의 2 = 5(한 번만 더한다)
    expect(await inner.top(WEEK, all)).toEqual([{ query: '오로라', count: 5 }]);
  });

  test('SR-T17 주간 목록 ⑤ 주가 끝나고 1시간 뒤 5번 미만 줄을, 30일 뒤 그 주 줄을 모두 지운다', async () => {
    const clock = fakeClock({ now: WED_NOON });
    const store = new MemoryZeroQueryStore();
    const rec = new ZeroQueryRecorder(store, clock);
    for (let i = 0; i < 4; i++) rec.record('드묾', 0);
    for (let i = 0; i < 5; i++) rec.record('잦음', 0);
    await rec.flush();
    const at = async (ms: number) => {
      clock.advance(ms - clock.now());
      await rec.flush();
      return store.top(WEEK, all);
    };
    // 주 끝 + 1시간 − 1ms: 아직 둘 다 있다
    expect(await at(WEEK_END + H - 1)).toEqual([
      { query: '잦음', count: 5 },
      { query: '드묾', count: 4 },
    ]);
    // 주 끝 + 1시간: 5번 미만(4)은 지우고 5번은 남긴다
    expect(await at(WEEK_END + H)).toEqual([{ query: '잦음', count: 5 }]);
    // 주 끝 + 30일 − 1ms: 남는다
    expect(await at(WEEK_END + 30 * D - 1)).toEqual([{ query: '잦음', count: 5 }]);
    // 주 끝 + 30일(정형 로그 보존과 같다): 그 주 줄을 모두 지운다
    expect(await at(WEEK_END + 30 * D)).toEqual([]);
  });

  test('SR-T17 주간 목록 ⑥ 목록은 5번 이상만, 많은 차례로, 같은 횟수는 글자 차례로 50개까지다', async () => {
    const store = new MemoryZeroQueryStore();
    const counts: ZeroQueryCount[] = [
      { weekStart: WEEK, query: '넷', count: 4 },
      { weekStart: WEEK, query: '다섯', count: 5 },
      // 다른 주의 줄은 섞이지 않는다
      { weekStart: '2026-11-23', query: '지난주', count: 99 },
      ...Array.from({ length: 55 }, (_, i) => ({ weekStart: WEEK, query: `q${String(i).padStart(2, '0')}`, count: 6 })),
      { weekStart: WEEK, query: '가장많음', count: 100 },
    ];
    await store.add(counts, new Date(WED_NOON));
    const top = await store.top(WEEK, { min: 5, limit: 50 });
    expect(top).toHaveLength(50);
    expect(top[0]).toEqual({ query: '가장많음', count: 100 });
    // 같은 6번 55개는 글자 차례(q00, q01, …)로 49개만 들어간다
    expect(top.slice(1).map((r) => r.query)).toEqual(Array.from({ length: 49 }, (_, i) => `q${String(i).padStart(2, '0')}`));
    expect(top.some((r) => r.query === '다섯' || r.query === '넷' || r.query === '지난주')).toBe(false);
    // 50개 상한이 없으면 5번(다섯)은 들어가고 4번(넷)은 들어가지 않는다
    const wide = await store.top(WEEK, { min: 5, limit: 1000 });
    expect(wide.map((r) => r.query)).toContain('다섯');
    expect(wide.map((r) => r.query)).not.toContain('넷');
  });
});
