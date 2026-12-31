// 조사 기록의 보존 기간(docs/features/forensic-replay.md §6.7.1, ADR-0668 결정 4·6, ADR-0700).
// - split(기본): 원래 IP가 든 요청과 행동 요약은 공연일 + 30일, 단계·연결·줄인 요청은 공연일 + 1년까지 둔다.
// - all-30-days: 다섯 표를 모두 공연일 + 30일에 지운다. 법률 확인에서 1년이 어렵다고 나오면 되돌리는 길이다.
import { KEPT_TABLES, type StoredTable } from './tables.js';

export type RetentionMode = 'split' | 'all-30-days';

const RAW_DAYS = 30;
const KEPT_DAYS = 365;
const DAY_MS = 86_400_000;

/** 켜고 끄는 값. 비우면 기본(split)이고, 모르는 값이면 짧은 쪽으로 본다 */
export function retentionModeOf(env: Readonly<Record<string, string | undefined>>): RetentionMode {
  const raw = env.PEAKET_INV_KEEP_REDUCED?.trim();
  return raw === undefined || raw === '' || raw === 'on' ? 'split' : 'all-30-days';
}

/** 공연일(UTC 자정 기준)에서 센 그 표의 보존 끝. 날짜 모양이 틀리면 null */
export function retainUntilOf(performanceDate: string, table: StoredTable, mode: RetentionMode): string | null {
  const t = Date.parse(`${performanceDate}T00:00:00.000Z`);
  // 2월 31일처럼 넘친 날짜는 다시 적었을 때 달라진다
  if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== performanceDate) return null;
  const days = mode === 'split' && KEPT_TABLES.includes(table) ? KEPT_DAYS : RAW_DAYS;
  return new Date(t + days * DAY_MS).toISOString();
}
