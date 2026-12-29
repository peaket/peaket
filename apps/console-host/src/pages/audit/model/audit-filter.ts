// SCR-031 감사 기록의 거르기 값과 고를 수 있는 것들(d5 §7.4).
import { filterAuditRows, type AuditActorFilter, type AuditRow } from './audit';

type PeriodKey = '1h' | '24h' | '7d' | 'all';
const HOUR = 60 * 60_000;

export const PERIODS: readonly { key: PeriodKey; label: string; ms: number | null }[] = [
  { key: '1h', label: '최근 1시간', ms: HOUR },
  { key: '24h', label: '최근 24시간', ms: 24 * HOUR },
  { key: '7d', label: '최근 7일', ms: 7 * 24 * HOUR },
  { key: 'all', label: '전체', ms: null },
];
export const ACTORS: readonly { key: AuditActorFilter; label: string }[] = [
  { key: 'ALL', label: '모든 행위자' },
  { key: 'HUMAN', label: '사람' },
  { key: 'SYSTEM', label: '시스템' },
];

export interface AuditFilterValue {
  period: PeriodKey;
  actor: AuditActorFilter;
  type: string;
  query: string;
}

export const INITIAL_FILTER: AuditFilterValue = { period: '24h', actor: 'ALL', type: 'ALL', query: '' };

/** 고른 기간의 길이. '전체'면 null */
export const periodSpanOf = (period: PeriodKey): number | null => PERIODS.find((p) => p.key === period)?.ms ?? null;

/** 고른 기간의 시작. '전체'면 0. nowMs는 '최근 24시간'을 세는 기준 시각이다 */
export function periodStartOf({ period }: AuditFilterValue, nowMs: number): number {
  const span = periodSpanOf(period);
  return span === null ? 0 : nowMs - span;
}

export function auditRowsIn(rows: readonly AuditRow[], filter: AuditFilterValue, nowMs: number): AuditRow[] {
  const { actor, type, query } = filter;
  return filterAuditRows(rows, { fromMs: periodStartOf(filter, nowMs), actor, type, query });
}

/** 받은 기록이 고른 기간을 다 덮지 못했는가. 서버에 더 오래된 기록이 있고, 받은 가장 오래된 것도 기간 안일 때다 */
export function isPeriodPartial(rows: readonly AuditRow[], hasMore: boolean, startMs: number): boolean {
  const oldest = rows.at(-1);
  return hasMore && (oldest === undefined || (oldest.createdAtMs ?? oldest.atMs) >= startMs);
}
