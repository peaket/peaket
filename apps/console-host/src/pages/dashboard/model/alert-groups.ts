// 경보 패널 나누기·접기(docs/features/control-tower.md §8, C-T32 ②③, d5 §3.3 '경보 패널 묶음', ADR-0069).
// - 맨 위: 걸린 SEV1은 어느 회차·종류든 모은다. 아래 묶음에는 다시 두지 않는다
// - 이 회차 판단: 고른 회차의 경보와, 회차 이름 없이 오는 온세일 경로 경보(의존성 원인·제어 입력 없음)
// - 플랫폼·위생·법정: 그 밖
// - 걸린 위 경보에 foldedUnder로 붙은 경보는 그 아래 접힌 줄로 든다. 위 상태 바 SEV 수는 펼친 걸린 경보만 센다
import { firingCounts, foldAlerts } from '@/shared/model/alert-fold';
import type { LiveAlert } from '@/shared/model/live-host';

export interface AlertRow {
  alert: LiveAlert;
  /** 이 경보 아래 접힌 경보 */
  folded: LiveAlert[];
}

export interface AlertGroups {
  sev1: AlertRow[];
  event: AlertRow[];
  platform: AlertRow[];
  counts: { sev1: number; sev2: number; sev3: number };
}

/** 회차와 상관없이 플랫폼 묶음에 두는 종류 */
const PLATFORM_KINDS = new Set(['hygiene', 'legal']);
/** 회차 이름 없이 와도 온세일 경로의 원인이라 이 회차 판단에 드는 종류 */
const ONSALE_PATH_KINDS = new Set(['cause', 'control']);
const SEV_ORDER: Record<string, number> = { SEV1: 1, SEV2: 2, SEV3: 3 };

const byPriority = (a: AlertRow, b: AlertRow): number => {
  const s = (SEV_ORDER[a.alert.severity] ?? 9) - (SEV_ORDER[b.alert.severity] ?? 9);
  if (s !== 0) return s;
  // 걸린 것 먼저, 같으면 최근에 시작한 것 먼저
  const f = (a.alert.status === 'firing' ? 0 : 1) - (b.alert.status === 'firing' ? 0 : 1);
  if (f !== 0) return f;
  return (Date.parse(b.alert.startsAt) || 0) - (Date.parse(a.alert.startsAt) || 0);
};

export const isAlertOf = (alert: Pick<LiveAlert, 'eventId'>, eventId: string | null | undefined): boolean =>
  Boolean(eventId) && alert.eventId?.toLowerCase() === eventId?.toLowerCase();

function isForEvent(alert: LiveAlert, eventId: string | null | undefined): boolean {
  if (!eventId || PLATFORM_KINDS.has(alert.kind)) return false;
  if (alert.eventId) return isAlertOf(alert, eventId);
  return ONSALE_PATH_KINDS.has(alert.kind) || Boolean(alert.dependency);
}

const isFiringSev1 = ({ alert }: AlertRow): boolean => alert.severity === 'SEV1' && alert.status === 'firing';

export function groupAlerts(alerts: readonly LiveAlert[], eventId: string | null | undefined): AlertGroups {
  const { shown, foldedBy } = foldAlerts(alerts);
  const rows = shown.map((a) => ({ alert: a, folded: foldedBy.get(a.alertId) ?? [] })).sort(byPriority);
  const rest = rows.filter((r) => !isFiringSev1(r));
  return {
    sev1: rows.filter(isFiringSev1),
    event: rest.filter((r) => isForEvent(r.alert, eventId)),
    platform: rest.filter((r) => !isForEvent(r.alert, eventId)),
    counts: firingCounts(shown),
  };
}
