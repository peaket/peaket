// 도메인: 결과 0건 검색어 주간 목록(docs/features/search.md §11 '0건 검색어 목록', ADR-0414, BUILD_ORDER HOT-280 잔여).
// - 한 주는 KST 월요일 0시부터 7일이다(KST는 서머타임이 없어 UTC+9로 셈한다).
// - 검색 원본은 search_query 줄과 같은 가린 검색어를 주마다 센다. 목록은 그 주에 5번 [가정] 이상 나온 것, 많은 차례로 50개다(search.ts ZERO_RESULT_MIN·ZERO_RESULT_TOP).
// - 주가 끝나고 30일(정형 로그 보존, docs/observability.md §10)이 지나면 그 주 줄을 모두 지우고,
//   끝난 주의 5번 미만 줄은 주 끝 1시간 [가정] 뒤에 지운다(늦게 더해지는 다른 파드의 몫을 기다리는 유예).
import { ZERO_RESULT_MIN, ZERO_RESULT_TOP } from './search.js';

export const ZERO_QUERY_STORE = Symbol('ZERO_QUERY_STORE');

/** 한 주·한 검색어의 0건 횟수(더할 몫 또는 쌓인 값) */
export interface ZeroQueryCount {
  /** 그 주 월요일(KST 날짜 YYYY-MM-DD) */
  weekStart: string;
  /** 가린 정규화 검색어(코드 포인트 1~50자) */
  query: string;
  count: number;
}

/** 지우기 경계: expiredThrough 이하 주는 모두, rareThrough 이하 주는 rareBelow 미만 줄만 지운다 */
export interface ZeroQueryPurge {
  expiredThrough: string;
  rareThrough: string;
  rareBelow: number;
}

/** 0건 검색어 저장소(운영은 core DB search_zero_query, core_ops 연결) */
export interface ZeroQueryStore {
  /** 한 주·한 검색어마다 횟수를 더한다(없으면 만든다). 여러 파드가 함께 불러도 잃지 않는다 */
  add(counts: readonly ZeroQueryCount[], at: Date): Promise<void>;
  /** 그 주에 min번 이상인 검색어를 많은 차례로, 같은 횟수는 검색어 코드 포인트 차례(PostgreSQL COLLATE "C"와 같다)로 limit개 */
  top(weekStart: string, o: { min: number; limit: number }): Promise<{ query: string; count: number }[]>;
  /** 지운 줄 수 */
  purge(o: ZeroQueryPurge): Promise<number>;
}

/** 보존: 주 끝 뒤 30일(docs/observability.md §10 정형 로그 30일과 같다) */
export const ZERO_QUERY_KEEP_DAYS = 30;
/** 끝난 주의 5번 미만 줄을 지우기 전 유예(1시간 [가정]) */
export const ZERO_QUERY_RARE_GRACE_MS = 3_600_000;

const KST_OFFSET_MS = 9 * 3_600_000;
const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** 그 시각이 든 주의 월요일(KST 날짜) */
export function kstWeekStartOf(at: number | Date): string {
  const ms = typeof at === 'number' ? at : at.getTime();
  const kst = new Date(ms + KST_OFFSET_MS);
  const sinceMonday = (kst.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), kst.getUTCDate() - sinceMonday)).toISOString().slice(0, 10);
}

/** 있는 날짜이고 월요일인가(YYYY-MM-DD) */
export function isWeekStart(date: string): boolean {
  const m = DATE.exec(date);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === date && d.getUTCDay() === 1;
}

/** 지난주 월요일(관제 목록의 기본값) */
export const previousWeekStartOf = (at: number | Date): string => kstWeekStartOf((typeof at === 'number' ? at : at.getTime()) - WEEK_MS);

/**
 * 그 시각의 지우기 경계. 주 W(월요일 0시 KST)의 끝은 W + 7일이다.
 * 모두 지움: W + 7일 + 30일 ≤ at ⟺ W ≤ (at − 37일)이 든 주의 월요일. 5번 미만만 지움: W + 7일 + 1시간 ≤ at
 */
export function zeroQueryPurgeOf(at: number | Date): ZeroQueryPurge {
  const ms = typeof at === 'number' ? at : at.getTime();
  return {
    expiredThrough: kstWeekStartOf(ms - WEEK_MS - ZERO_QUERY_KEEP_DAYS * DAY_MS),
    rareThrough: kstWeekStartOf(ms - WEEK_MS - ZERO_QUERY_RARE_GRACE_MS),
    rareBelow: ZERO_RESULT_MIN,
  };
}

// C0 제어 글자와 DEL. 공연 이름이 될 수 없고, NUL은 PostgreSQL text에 넣을 수 없다
const CONTROL = /[\u0000-\u001f\u007f]/;

/** 셀 만한 검색어인가: 비지 않았고 제어 글자가 없다(검색어 없는 목록·제어 글자는 세지 않는다 [가정]) */
export const countableZeroQuery = (query: string): boolean => query.length > 0 && !CONTROL.test(query);

/** 코드 포인트 차례 비교(UTF-8 바이트 차례, PostgreSQL COLLATE "C"와 같다. UTF-16 코드 단위 차례와는 U+E000 이상에서 다르다) */
export function compareCodePoints(a: string, b: string): number {
  const x = [...a];
  const y = [...b];
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = x[i]!.codePointAt(0)! - y[i]!.codePointAt(0)!;
    if (d !== 0) return d;
  }
  return x.length - y.length;
}

/** 횟수 목록에서 min번 이상을 많은 차례·코드 포인트 차례로 limit개(메모리 저장소가 쓴다. SQL 어댑터는 같은 차례를 ORDER BY로 낸다) */
export function rankZeroQueries(counts: Iterable<readonly [string, number]>, o: { min: number; limit: number } = { min: ZERO_RESULT_MIN, limit: ZERO_RESULT_TOP }): { query: string; count: number }[] {
  return [...counts]
    .filter(([, n]) => n >= o.min)
    .sort((a, b) => b[1] - a[1] || compareCodePoints(a[0], b[0]))
    .slice(0, o.limit)
    .map(([query, count]) => ({ query, count }));
}
