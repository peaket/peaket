// 월간 경보 위생 보고의 계약과 순수 계산(F-01-11-close 계획 §3.2, docs/observability.md §5 '경보 위생 보고', docs/features/control-tower.md §8).
// 정본: ops-svc가 읽기 전용으로 그달(KST) 경보 기록을 모아 등급·종류별 수, 온세일당 경보 수, 주당 SEV1 수,
// '조치 없이 닫힌 경보' 목록을 낸다. 조치 없이 닫힌 경보는 RESOLVED 행 가운데 발생 뒤 24시간 [가정] 안에
// ① 같은 회차(event_id)의 운영 명령 ② kind='security'면 보안 사고 인지 ③ GitHub의 같은 지문 peaket-alert 이슈
// 가운데 하나도 없는 경보다. ①·②는 buildAlertHygieneReport가 가리고 ③은 보고 작업(deploy/jobs/alert-hygiene-report)이 더 본다.

/** 조치로 보는 창(발생 시각부터 24시간, 반열린 [starts_at, starts_at+24h)) [가정] */
export const ALERT_HYGIENE_UNACTIONED_WINDOW_MS = 24 * 60 * 60 * 1000;

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const MONTH = /^(\d{4})-(\d{2})$/;

export interface AlertHygieneAlert {
  readonly alertId: string;
  readonly status: 'FIRING' | 'RESOLVED';
  readonly severity: string;
  readonly kind: string;
  readonly title: string;
  readonly eventId?: string;
  readonly startsAtMs: number;
  readonly endsAtMs?: number;
}

export interface AlertHygieneCommand {
  readonly eventId: string;
  readonly createdAtMs: number;
}

export interface AlertHygieneIncident {
  readonly awareAtMs: number;
}

export interface AlertHygieneSourceRows {
  readonly rows: readonly AlertHygieneAlert[];
  readonly commands: readonly AlertHygieneCommand[];
  readonly incidents: readonly AlertHygieneIncident[];
}

/** 읽기 전용 집계 원천(PostgreSQL). fromMs·toMs는 반열린 [from, to)이다 */
export interface AlertHygieneSource {
  read(q: { fromMs: number; toMs: number }): Promise<AlertHygieneSourceRows>;
}

export interface AlertHygieneUnactioned {
  readonly alertId: string;
  readonly severity: string;
  readonly kind: string;
  readonly title: string;
  readonly eventId?: string;
  readonly startsAt: string;
}

export interface AlertHygieneReport {
  readonly month: string;
  readonly from: string;
  readonly to: string;
  readonly severity: { readonly SEV1: number; readonly SEV2: number; readonly SEV3: number };
  readonly kind: Record<string, number>;
  readonly total: number;
  readonly onsales: number;
  readonly alertsPerOnsale: number | null;
  readonly sev1PerWeek: number;
  readonly unactioned: readonly AlertHygieneUnactioned[];
}

export interface KstMonthRange {
  readonly month: string;
  readonly fromMs: number;
  readonly toMs: number;
  readonly from: string;
  readonly to: string;
}

/**
 * 'YYYY-MM'(KST 달)의 반열린 구간 [그달 1일 00:00 KST, 다음 달 1일 00:00 KST). 틀린 글은 null.
 * KST는 UTC+9이고 서머타임이 없어 Date.UTC에서 9시간을 뺀다.
 */
export function kstMonthRange(month: string): KstMonthRange | null {
  const m = MONTH.exec(month);
  if (!m) return null;
  const year = Number(m[1]);
  const monthNo = Number(m[2]);
  if (!Number.isInteger(year) || year < 1970 || year > 9999 || monthNo < 1 || monthNo > 12) return null;
  const startUtc = Date.UTC(year, monthNo - 1, 1);
  const endUtc = Date.UTC(year, monthNo, 1);
  const fromMs = startUtc - KST_OFFSET_MS;
  const toMs = endUtc - KST_OFFSET_MS;
  return {
    month: `${String(year).padStart(4, '0')}-${String(monthNo).padStart(2, '0')}`,
    fromMs,
    toMs,
    from: new Date(fromMs).toISOString(),
    to: new Date(toMs).toISOString(),
  };
}

/** 실행 시각의 KST 달 바로 앞 달 'YYYY-MM'(보고 작업의 기본 달) */
export function previousKstMonth(nowMs: number): string {
  const kst = new Date(nowMs + KST_OFFSET_MS);
  const year = kst.getUTCFullYear();
  const monthNo = kst.getUTCMonth() + 1;
  return monthNo === 1 ? `${year - 1}-12` : `${year}-${String(monthNo - 1).padStart(2, '0')}`;
}
