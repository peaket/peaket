// 처리량 급감 경보의 억제 경로(V-T11 ②, F-01-11-s4 계획 docs/review/plans/F-01-11-s4.md §5.3).
// 정본: docs/verification.md V-T11('같은 여정의 예산 SEV1이 있으면 경로 시험에서 억제된다'), docs/observability.md §5 '처리량 급감 신호'
// ('같은 회차·여정의 예산 SEV1이 울리면 억제된다')·'경보 묶기와 억제'(equal: [event_id, journey]).
// 경보 라벨은 저장소 규칙 파일(alerts/ops-140.yaml)에서 읽어 넣는다: 규칙이 정본 라벨(sev2·flow·journey)을 달지 않으면 여기서 잡는다.
// 실제 Alertmanager(Docker)와 가짜 수신기로 본다(F-01-6·F-01-7 도우미 alertmanager.ts 그대로). 기다림은 수신기 조건이다(고정 대기 없음).
import { afterAll, beforeAll, expect, test } from 'vitest';
import { closeReceivers, pushAlerts, secretsFor, startAlertmanager, startReceivers, webhookAlertNames, type Alertmanager, type Receivers } from './alertmanager.js';
import { parseYaml, readRepo, until } from './observability-stores.js';

const T = 180_000;
const WAIT = 120_000;
const RULES = 'deploy/platform/observability/alerts/ops-140.yaml';

let rcv: Receivers | undefined;
let am: Alertmanager | undefined;

beforeAll(async () => {
  rcv = await startReceivers();
  am = await startAlertmanager({ secrets: secretsFor(rcv) });
}, 240_000);

afterAll(async () => {
  am?.stop();
  await closeReceivers(rcv);
});

interface Rule {
  alert?: string;
  labels?: Record<string, string>;
}

/** 규칙 파일에서 경보 하나의 labels(없으면 던진다: 구현 전 트리의 실패) */
function ruleLabels(name: string): Record<string, string> {
  const doc = parseYaml(readRepo(RULES)) as { spec?: { groups?: Array<{ rules?: Rule[] }> } };
  const hits = (doc.spec?.groups ?? []).flatMap((g) => g.rules ?? []).filter((r) => r.alert === name);
  expect(hits, `${RULES}의 ${name}`).toHaveLength(1);
  return hits[0]!.labels ?? {};
}

interface AmAlert {
  labels: Record<string, string>;
  fingerprint: string;
  status: { state: string; inhibitedBy: string[] | null };
}

async function alertList(): Promise<AmAlert[]> {
  const res = await fetch(`${am!.url}/api/v2/alerts`);
  expect(res.status).toBe(200);
  return (await res.json()) as AmAlert[];
}

/** 웹훅 받는 곳(온콜)이 받은 경보 가운데 이름과 회차가 같은 것의 수 */
function webhookCount(name: 'irm-oncall', alertname: string, eventId: string): number {
  let n = 0;
  for (const r of rcv![name].received) {
    const body = JSON.parse(r.raw) as { alerts?: Array<{ labels?: Record<string, string> }> };
    expect(webhookAlertNames(r).length).toBe((body.alerts ?? []).length);
    n += (body.alerts ?? []).filter((a) => a.labels?.alertname === alertname && a.labels?.event_id === eventId).length;
  }
  return n;
}

const slackHas = (marker: string) => rcv!['slack-ops'].received.some((m) => m.raw.includes(marker));
const annotations = (marker: string) => ({ summary: `${marker} 요약`, runbook_url: `https://runbooks.peaket.test/${marker}`, dashboard_url: '/d/peaket-onsale' });

test(
  'C-T35 V-T11 ② 같은 회차·여정의 예산 SEV1이 있으면 결제 쪽 처리량 급감은 눌리고 첫 홀드 쪽과 다른 회차는 닿는다',
  async () => {
    const pay = ruleLabels('throughput_drop_payment_accept');
    const hold = ruleLabels('throughput_drop_hold');
    // 정본 라벨: SEV2(§5 처리량 급감 '온세일(SEV2, kind flow)'), journey는 ADR-0145 결정 8의 이름
    expect(pay).toEqual({ severity: 'sev2', kind: 'flow', journey: 'payment_accept' });
    expect(hold).toEqual({ severity: 'sev2', kind: 'flow', journey: 'hold' });

    const E1 = 'vt11-flow-e1';
    const E2 = 'vt11-flow-e2';
    const BURN = 'VtElevenBudgetBurnPaymentAccept';
    const M_PAY_E1 = 'vt11-marker-pay-e1';
    const M_HOLD_E1 = 'vt11-marker-hold-e1';
    const M_PAY_E2 = 'vt11-marker-pay-e2';
    expect(
      await pushAlerts(am!, [
        // 예산 SEV1(같은 회차·여정 payment_accept)
        { labels: { alertname: BURN, severity: 'sev1', kind: 'slo', event_id: E1, journey: 'payment_accept' }, annotations: annotations('vt11-marker-burn') },
        { labels: { alertname: 'throughput_drop_payment_accept', ...pay, event_id: E1 }, annotations: annotations(M_PAY_E1) },
        { labels: { alertname: 'throughput_drop_hold', ...hold, event_id: E1 }, annotations: annotations(M_HOLD_E1) },
        { labels: { alertname: 'throughput_drop_payment_accept', ...pay, event_id: E2 }, annotations: annotations(M_PAY_E2) },
      ]),
    ).toBe(4);
    const c = { id: am!.id, url: () => am!.url, logs: am!.logs, stop: am!.stop };
    // 눌리지 않는 둘(같은 회차 첫 홀드, 다른 회차 결제)이 Slack에 닿을 때까지 기다린다
    await until('눌리지 않는 처리량 급감 둘 도착', WAIT, async () => [slackHas(M_HOLD_E1), slackHas(M_PAY_E2)], (s) => s.every(Boolean), c);

    const list = await alertList();
    const source = list.filter((a) => a.labels.alertname === BURN);
    const payE1 = list.filter((a) => a.labels.alertname === 'throughput_drop_payment_accept' && a.labels.event_id === E1);
    const holdE1 = list.filter((a) => a.labels.alertname === 'throughput_drop_hold' && a.labels.event_id === E1);
    const payE2 = list.filter((a) => a.labels.alertname === 'throughput_drop_payment_accept' && a.labels.event_id === E2);
    expect([source.length, payE1.length, holdE1.length, payE2.length]).toEqual([1, 1, 1, 1]);
    // 눌린 경보는 지우지 않고 목록에 suppressed로 남으며 누른 쪽은 그 SEV1이다
    expect(payE1[0]!.status.state).toBe('suppressed');
    expect(payE1[0]!.status.inhibitedBy ?? []).toEqual([source[0]!.fingerprint]);
    expect(holdE1[0]!.status).toMatchObject({ state: 'active' });
    expect(holdE1[0]!.status.inhibitedBy ?? []).toEqual([]);
    expect(payE2[0]!.status).toMatchObject({ state: 'active' });
    expect(payE2[0]!.status.inhibitedBy ?? []).toEqual([]);
    // 눌린 결제 쪽은 Slack·온콜 어디에도 0건(Slack 문구에 요약이 실린다는 것은 위 두 표시가 닿은 것으로 본다)
    expect(slackHas(M_PAY_E1)).toBe(false);
    expect(webhookCount('irm-oncall', 'throughput_drop_payment_accept', E1)).toBe(0);
  },
  T,
);
