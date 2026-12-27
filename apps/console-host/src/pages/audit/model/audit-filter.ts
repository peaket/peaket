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
  { key: 'SYSTEM', label: 'SYSTEM' },
  { key: 'RUNBOOK', label: '런북 CLI' },
];
export const TYPES = ['ALL', 'KILL_SWITCH', 'ADMISSION_TARGET', 'ADMISSION_PAUSE', 'BLOCK_ASN_IP', 'BOT_LEVEL', 'DEGRADED_MODE', 'LOG_LEVEL', 'FEATURE_OFF', 'AUTOMATION_STOP', 'PG_ASSIGN', 'TAKEDOWN', 'EVENT_CANCEL', 'SALE_STOP'] as const;

export interface AuditFilterValue {
  period: PeriodKey;
  actor: AuditActorFilter;
  type: string;
  query: string;
}

export const INITIAL_FILTER: AuditFilterValue = { period: '24h', actor: 'ALL', type: 'ALL', query: '' };

/** nowMs는 '최근 24시간'을 세는 기준 시각이다 */
export function auditRowsIn(rows: readonly AuditRow[], { period, actor, type, query }: AuditFilterValue, nowMs: number): AuditRow[] {
  const span = PERIODS.find((p) => p.key === period)?.ms ?? null;
  return filterAuditRows(rows, { ...(span ? { fromMs: nowMs - span } : {}), actor, type, query });
}
