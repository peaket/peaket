// 월간 경보 위생 보고의 순수 계산(F-01-11-close 계획 §3.2). title은 저장된 2차 마스킹 글을 그대로 싣되
// 개인정보 꼴은 다시 maskPiiText로 가린다(멱등). 조치 판정의 규칙은 domain/alert-hygiene.ts 머리 주석과 같다.
import { maskPiiText } from '@peaket/platform';
import {
  ALERT_HYGIENE_UNACTIONED_WINDOW_MS,
  type AlertHygieneAlert,
  type AlertHygieneCommand,
  type AlertHygieneIncident,
  type AlertHygieneReport,
  type AlertHygieneUnactioned,
  kstMonthRange,
} from '../domain/alert-hygiene.js';

const DAY_MS = 24 * 60 * 60 * 1000;

const round1 = (n: number): number => Math.round(n * 10) / 10;

const withinDay = (alertsAtMs: number, connectedAtMs: number): boolean =>
  connectedAtMs >= alertsAtMs && connectedAtMs < alertsAtMs + ALERT_HYGIENE_UNACTIONED_WINDOW_MS;

/** 그달 경보 기록과 연결 사건(명령·보안 사고)으로 위생 보고를 만든다(순수 함수). GitHub 이슈 연결은 보고 작업이 더 본다 */
export function buildAlertHygieneReport(o: {
  month: string;
  rows: readonly AlertHygieneAlert[];
  commands: readonly AlertHygieneCommand[];
  incidents: readonly AlertHygieneIncident[];
}): AlertHygieneReport {
  const range = kstMonthRange(o.month);
  if (!range) throw new Error(`KST 달이 아니다: ${o.month}`);
  const inMonth = o.rows.filter((r) => r.startsAtMs >= range.fromMs && r.startsAtMs < range.toMs);

  const severity = { SEV1: 0, SEV2: 0, SEV3: 0 };
  const kind: Record<string, number> = {};
  for (const r of inMonth) {
    if (r.severity === 'SEV1' || r.severity === 'SEV2' || r.severity === 'SEV3') severity[r.severity] += 1;
    kind[r.kind] = (kind[r.kind] ?? 0) + 1;
  }
  const sortedKind: Record<string, number> = {};
  for (const k of Object.keys(kind).sort()) sortedKind[k] = kind[k]!;

  const total = inMonth.length;
  const onsales = new Set(inMonth.flatMap((r) => (r.eventId === undefined ? [] : [r.eventId]))).size;
  const days = (range.toMs - range.fromMs) / DAY_MS;
  const sev1PerWeek = round1(severity.SEV1 / (days / 7));

  const actioned = (r: AlertHygieneAlert): boolean =>
    r.eventId !== undefined && o.commands.some((c) => c.eventId === r.eventId && withinDay(r.startsAtMs, c.createdAtMs));

  // 발생 시각 차례, 같은 시각이면 종류(flow < security 등) 차례다. 같은 둘이면 읽어 온 차례(입력 차례)를 지킨다(안정 정렬)
  const candidates = inMonth
    .filter((r) => r.status === 'RESOLVED')
    .sort((a, b) => a.startsAtMs - b.startsAtMs || (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0));
  // 보안 사고 인지는 한 보안 경보의 조치로 본다(한 사고가 여러 경보를 덮는다고 보지 않는다).
  // 이른 사고부터 짝지어, 발생 + 24시간 밖의 사고만 남은 경보는 조치 없이 닫힌 것이다
  const incidents = [...o.incidents].sort((a, b) => a.awareAtMs - b.awareAtMs);
  const usedIncident = new Set<number>();
  const unactioned: AlertHygieneUnactioned[] = [];
  for (const r of candidates) {
    if (actioned(r)) continue;
    if (r.kind === 'security') {
      const idx = incidents.findIndex((i, k) => !usedIncident.has(k) && withinDay(r.startsAtMs, i.awareAtMs));
      if (idx >= 0) {
        usedIncident.add(idx);
        continue;
      }
    }
    unactioned.push({
      alertId: r.alertId,
      severity: r.severity,
      kind: r.kind,
      title: maskPiiText(r.title),
      ...(r.eventId !== undefined ? { eventId: r.eventId } : {}),
      startsAt: new Date(r.startsAtMs).toISOString(),
    });
  }

  return {
    month: range.month,
    from: range.from,
    to: range.to,
    severity,
    kind: sortedKind,
    total,
    onsales,
    alertsPerOnsale: onsales === 0 ? null : round1(total / onsales),
    sev1PerWeek,
    unactioned,
  };
}
