// F011C ④ 월간 경보 위생 집계의 순수 함수 시험(F-01-11-close 계획 §3.2·§4).
// 정본: docs/observability.md §5 454행 — '조치 없이 닫힌 경보'는 발생 뒤 24시간 안에 연결된 인시던트·명령·이슈가 없는 경보이고,
//       항목은 등급·종류별 경보 수, 온세일당 경보 수, 주당 호출(SEV1) 수, 조치 없이 닫힌 경보 목록이다. 월은 KST 달이다.
// 계획 §3.2: GET /internal/v1/ops-alerts/hygiene?month=YYYY-MM이 이 집계를 돌려준다.
//   - starts_at이 [from, to)인 행을 센다. from은 그달 1일 00:00 KST, to는 다음 달 1일 00:00 KST다.
//   - severity는 SEV1·SEV2·SEV3 키를 늘 갖고, kind는 그달 행의 kind별 수다. total은 그달 행 수다.
//   - onsales는 event_id가 있는 행의 서로 다른 회차 수, alertsPerOnsale = total / onsales(소수 첫째 자리, onsales 0이면 null),
//     sev1PerWeek = SEV1 수 ÷ (그달 일수 / 7)(소수 첫째 자리)다.
//   - unactioned는 RESOLVED 행만이고, starts_at부터 24시간(반열린 [starts_at, starts_at+24h)) 안에 같은 event_id의 ops_command.created_at,
//     kind='security'면 security_incident.aware_at이 있는지로 가른다. GitHub 이슈는 작업(⑥)이 더 본다.
//   - title은 저장된 2차 마스킹 글을 그대로 싣되 개인정보 꼴은 maskPiiText로 다시 가린다(멱등).
// 시험은 코드 상수를 가져오지 않고 정본·계획의 값(24시간, KST 경계, 반올림)을 직접 적는다.
import { describe, expect, test } from 'vitest';
import {
  ALERT_HYGIENE_UNACTIONED_WINDOW_MS,
  buildAlertHygieneReport,
  kstMonthRange,
  previousKstMonth,
  type AlertHygieneAlert,
  type AlertHygieneCommand,
  type AlertHygieneIncident,
} from '../src/modules/alerts/index.js';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
/** 2026-11-01 00:00 KST */
const FROM_MS = Date.parse('2026-10-31T15:00:00.000Z');
/** 2026-12-01 00:00 KST */
const TO_MS = Date.parse('2026-11-30T15:00:00.000Z');

const alert = (o: Partial<AlertHygieneAlert> & { alertId: string; startsAtMs: number }): AlertHygieneAlert => ({
  status: 'RESOLVED',
  severity: 'SEV2',
  kind: 'flow',
  title: `${o.alertId} 경보`,
  ...o,
  endsAtMs: o.endsAtMs ?? o.startsAtMs + HOUR,
});

const build = (o: {
  rows?: readonly AlertHygieneAlert[];
  commands?: readonly AlertHygieneCommand[];
  incidents?: readonly AlertHygieneIncident[];
  month?: string;
}) =>
  buildAlertHygieneReport({
    month: o.month ?? '2026-11',
    rows: o.rows ?? [],
    commands: o.commands ?? [],
    incidents: o.incidents ?? [],
  });

describe('F011C ④ KST 달 경계와 지표 계산', () => {
  test('F011C ④-1 KST 달은 2026-10-31T15:00Z~2026-11-30T15:00Z이고 지난달은 실행 시각의 KST 달로 고른다', () => {
    expect(kstMonthRange('2026-11')).toEqual({
      month: '2026-11',
      fromMs: FROM_MS,
      toMs: TO_MS,
      from: '2026-10-31T15:00:00.000Z',
      to: '2026-11-30T15:00:00.000Z',
    });
    // 시각이 2026-12-01 00:00Z면 KST는 09:00이라 지난달은 2026-11이고, 2026-01-01 00:00Z는 KST 09:00이라 2025-12다
    expect(previousKstMonth(Date.parse('2026-12-01T00:00:00.000Z'))).toBe('2026-11');
    expect(previousKstMonth(Date.parse('2026-01-01T00:00:00.000Z'))).toBe('2025-12');
    // KST 12월 1일 00:00(2026-11-30T15:00Z)에는 이미 12월이다
    expect(previousKstMonth(Date.parse('2026-11-30T15:00:00.000Z'))).toBe('2026-11');
    for (const bad of ['2026-13', '2026-00', '2026-1', '2026-11-01', '']) expect(kstMonthRange(bad), bad).toBeNull();
  });

  test('F011C ④-2 [from, to) 경계와 등급·종류별 수, 온세일당 경보 수, 주당 SEV1을 센다', () => {
    const rows = [
      // from 정각은 들어오고 from−1ms는 빠진다
      alert({ alertId: 'a', startsAtMs: FROM_MS, severity: 'SEV1', kind: 'flow', eventId: 'E1' }),
      alert({ alertId: 'out-before', startsAtMs: FROM_MS - 1, severity: 'SEV1', kind: 'flow', eventId: 'E1' }),
      // to−1ms는 들어오고 to 정각은 빠진다
      alert({ alertId: 'c', startsAtMs: TO_MS - 1, severity: 'SEV2', kind: 'security' }),
      alert({ alertId: 'out-after', startsAtMs: TO_MS, severity: 'SEV3', kind: 'hygiene', eventId: 'E2' }),
      alert({ alertId: 'e', startsAtMs: FROM_MS + 10 * DAY, severity: 'SEV3', kind: 'hygiene', eventId: 'E2', status: 'FIRING' }),
    ];
    const report = build({ rows });
    expect(report).toMatchObject({
      month: '2026-11',
      from: '2026-10-31T15:00:00.000Z',
      to: '2026-11-30T15:00:00.000Z',
      severity: { SEV1: 1, SEV2: 1, SEV3: 1 },
      kind: { flow: 1, security: 1, hygiene: 1 },
      total: 3,
      onsales: 2,
      alertsPerOnsale: 1.5,
      // 2026-11은 30일이다. 1 ÷ (30/7) = 0.2333… → 소수 첫째 자리 0.2
      sev1PerWeek: 0.2,
    });
  });

  test('F011C ④-3 반올림은 소수 첫째 자리이고 onsales가 0이면 alertsPerOnsale은 null이다', () => {
    const rows = [
      alert({ alertId: 'r1', startsAtMs: FROM_MS + DAY, severity: 'SEV1', eventId: 'E1' }),
      alert({ alertId: 'r2', startsAtMs: FROM_MS + 2 * DAY, severity: 'SEV1', eventId: 'E2' }),
      alert({ alertId: 'r3', startsAtMs: FROM_MS + 3 * DAY, severity: 'SEV3', eventId: 'E3' }),
      alert({ alertId: 'r4', startsAtMs: FROM_MS + 4 * DAY, severity: 'SEV2' }),
    ];
    const report = build({ rows });
    // 4 / 3 = 1.333… → 1.3, 2 ÷ (30/7) = 0.4666… → 0.5
    expect(report.alertsPerOnsale).toBe(1.3);
    expect(report.sev1PerWeek).toBe(0.5);
    expect(build({ rows: [alert({ alertId: 'no-event', startsAtMs: FROM_MS + DAY })] }).alertsPerOnsale).toBeNull();
  });
});

describe('F011C ④ 조치 없이 닫힌 경보', () => {
  const START = FROM_MS + 5 * DAY;

  test('F011C ④-4 RESOLVED만 보고 FIRING은 조치 없이 닫힌 목록에 넣지 않는다', () => {
    const report = build({
      rows: [
        alert({ alertId: 'resolved', startsAtMs: START }),
        alert({ alertId: 'firing', startsAtMs: START, status: 'FIRING', endsAtMs: undefined }),
      ],
    });
    expect(report.unactioned.map((u) => u.alertId)).toEqual(['resolved']);
  });

  test('F011C ④-5 같은 회차 명령이 발생 뒤 24시간 안(포함)이면 조치로 보고, 정확히 24시간이거나 그 전·다른 회차면 조치 없이 닫힌 경보다', () => {
    expect(ALERT_HYGIENE_UNACTIONED_WINDOW_MS).toBe(DAY);
    const rows = [
      alert({ alertId: 'cmd-in', startsAtMs: START, eventId: 'E1' }),
      alert({ alertId: 'cmd-exact', startsAtMs: START, eventId: 'E2' }),
      alert({ alertId: 'cmd-before', startsAtMs: START, eventId: 'E3' }),
      alert({ alertId: 'cmd-other-event', startsAtMs: START, eventId: 'E4' }),
      alert({ alertId: 'cmd-none', startsAtMs: START, eventId: 'E5' }),
    ];
    const report = build({
      rows,
      commands: [
        { eventId: 'E1', createdAtMs: START + DAY - 1 },
        // 반열린 [starts_at, starts_at + 24h): 정확히 +24h는 조치가 아니다
        { eventId: 'E2', createdAtMs: START + DAY },
        { eventId: 'E3', createdAtMs: START - 1 },
        { eventId: 'E9', createdAtMs: START + HOUR },
      ],
    });
    expect(report.unactioned.map((u) => u.alertId)).toEqual(['cmd-exact', 'cmd-before', 'cmd-other-event', 'cmd-none']);
  });

  test('F011C ④-6 보안 경보는 발생 뒤 24시간 안의 보안 사고 인지가 조치이고, 그 밖 종류는 보안 사고로 조치되지 않는다', () => {
    const rows = [
      alert({ alertId: 'sec-in', startsAtMs: START, kind: 'security' }),
      alert({ alertId: 'sec-exact', startsAtMs: START, kind: 'security' }),
      alert({ alertId: 'flow-incident-only', startsAtMs: START, kind: 'flow' }),
    ];
    const report = build({
      rows,
      incidents: [{ awareAtMs: START + DAY - 1 }, { awareAtMs: START + DAY }],
    });
    expect(report.unactioned.map((u) => u.alertId)).toEqual(['flow-incident-only', 'sec-exact']);
  });

  test('F011C ④-7 발생 뒤 24시간 밖의 명령·인시던트는 연결로 보지 않고 24시간 안의 FIRING도 닫힌 목록에 없다', () => {
    const rows = [
      alert({ alertId: 'late', startsAtMs: START, eventId: 'E1' }),
      alert({ alertId: 'late-incident', startsAtMs: START, kind: 'security' }),
      alert({ alertId: 'firing', startsAtMs: START, eventId: 'E1', kind: 'security', status: 'FIRING', endsAtMs: undefined }),
    ];
    const report = build({
      rows,
      commands: [{ eventId: 'E1', createdAtMs: START + DAY + 1 }],
      incidents: [{ awareAtMs: START + DAY + 1 }],
    });
    expect(report.unactioned.map((u) => u.alertId)).toEqual(['late', 'late-incident']);
  });

  test('F011C ④-8 title은 저장된 2차 마스킹 글을 그대로 싣고 개인정보 꼴은 다시 가리며, 목록은 발생 시각·지문 차례다', () => {
    const report = build({
      rows: [
        alert({ alertId: 'z', startsAtMs: START + HOUR, title: '결제 실패 user@example.com' }),
        alert({ alertId: 'a', startsAtMs: START, title: '이미 [REDACTED]' }),
        alert({ alertId: 'm', startsAtMs: START, title: '전화 010-1234-5678' }),
      ],
    });
    expect(report.unactioned.map((u) => ({ alertId: u.alertId, title: u.title }))).toEqual([
      { alertId: 'a', title: '이미 [REDACTED]' },
      { alertId: 'm', title: '전화 [REDACTED]' },
      { alertId: 'z', title: '결제 실패 [REDACTED]' },
    ]);
    expect(report.unactioned[0]).toMatchObject({ severity: 'SEV2', kind: 'flow', startsAt: new Date(START).toISOString() });
  });
});
