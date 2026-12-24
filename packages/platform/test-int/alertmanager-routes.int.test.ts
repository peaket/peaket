// 경보 보내는 길: 받는 곳별 경로와 Slack 문구 가림(V-T53 ①⑤, docs/verification.md V-T53, docs/observability.md §5 '경보 보내는 길'·심각도별 채널 표,
// ADR-0032, ADR-0139 결정 4). 계획 docs/review/plans/F-01-6.md §6. 받는 곳 ops-svc(OPS-140-S5-C2)는 F-01-11-s5 계획 §4.5와
// docs/observability.md §5 '콘솔이 경보를 받는 길'(심각도 있는 경보를 모두 받으므로 V-T53 ①의 '그 밖의 받는 곳 0건'에서 뺀다)을 따른다.
// 저장소의 Alertmanager 설정·문구 틀을 실제 Alertmanager(Docker)에 싣고, 받는 곳 여섯을 이 프로세스의 가짜 수신기로 둔다(바깥 계정 없음).
// 경보는 Alertmanager API v2로 넣고, 받는 곳마다 '와야 할 것'과 '오면 안 되는 것 0건'을 정확한 집합으로 본다.
// 기다림은 수신기가 기대한 것을 받을 때까지 다시 보는 것이다(고정 대기 없음, 상한 2분). 묶음 대기 같은 [가정] 시간 값은 단언하지 않는다.
import { afterAll, beforeAll, expect, test } from 'vitest';
import {
  closeReceivers,
  EVIDENCE_TOKEN,
  namesAt,
  OPS_SVC_TOKEN,
  pushAlerts,
  receiversByAlert,
  RECEIVERS,
  RELAY_TOKEN,
  secretsFor,
  startAlertmanager,
  startReceivers,
  webhookAlertNames,
  type Alertmanager,
  type Receivers,
} from './alertmanager.js';
import { until } from './observability-stores.js';

const T = 180_000;
const WAIT = 120_000;

// V-T53 ①의 경보 여섯(이름은 서로의 부분 글이 아니게 골랐다: Slack은 원문에 든 이름 글로 센다)
const SEV1 = 'VtfiveThreeSevOnePage';
const SEV2_CAUSE = 'VtfiveThreeSevTwoCause';
const SEV2_SLO = 'VtfiveThreeSevTwoBudget';
const SEV3 = 'VtfiveThreeSevThreeTicket';
const NO_SEV = 'VtfiveThreeNoSeverity';
const UNKNOWN_SEV = 'VtfiveThreeUnknownSeverity';
const ROUTE_ALERTS = [SEV1, SEV2_CAUSE, SEV2_SLO, SEV3, NO_SEV, UNKNOWN_SEV] as const;

// V-T53 ⑤: 목록 밖 라벨·description 주석에 넣는 이용자 식별값 꼴(정본 V-T53 ⑤: 이메일·전화번호·계정 ID)
const PII_SLACK = 'VtfiveThreePiiSlack';
const ACCOUNT_ID = 'acct-7f3a';
const EMAIL = 'kim@example.com';
const PHONE = '010-1234-5678';
const DESCRIPTION_MARK = 'vt53-description-mark-4e1b';
const SUMMARY = 'vt53 summary 9c2d payment latency';

const annotations = (name: string) => ({
  summary: `${name} summary`,
  runbook_url: `https://runbooks.peaket.test/${name}`,
  dashboard_url: `https://grafana.peaket.test/d/${name}`,
});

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

test(
  'V-T53 ① 경보가 심각도대로 IRM·Slack·티켓·증거 수집기로 간다',
  async () => {
    const r = rcv!;
    const pushed = await pushAlerts(am!, [
      { labels: { alertname: SEV1, severity: 'sev1', kind: 'budget' }, annotations: annotations(SEV1) },
      { labels: { alertname: SEV2_CAUSE, severity: 'sev2', kind: 'cause', dependency: 'orders-db' }, annotations: annotations(SEV2_CAUSE) },
      { labels: { alertname: SEV2_SLO, severity: 'sev2', kind: 'slo' }, annotations: annotations(SEV2_SLO) },
      { labels: { alertname: SEV3, severity: 'sev3', kind: 'hygiene' }, annotations: annotations(SEV3) },
      { labels: { alertname: NO_SEV, kind: 'flow' }, annotations: annotations(NO_SEV) },
      { labels: { alertname: UNKNOWN_SEV, severity: 'sev9', kind: 'flow' }, annotations: annotations(UNKNOWN_SEV) },
    ]);
    expect(pushed).toBe(6);

    // 정본(V-T53 ①, observability.md §5 경로): SEV1 → IRM·Slack, SEV2 → Slack, SEV3 → 티켓, 심각도 없음·모르는 값 → Slack,
    // 증거 수집기 → SEV1과 kind cause인 SEV2, ops-svc → 심각도 sev1~sev3 모두('콘솔이 경보를 받는 길', F-01-11-s5)
    const expected: Record<string, string[]> = {
      'irm-oncall': [SEV1],
      'slack-ops': [NO_SEV, SEV1, SEV2_SLO, SEV2_CAUSE, UNKNOWN_SEV].sort(),
      'github-issues': [SEV3],
      'evidence-collector': [SEV1, SEV2_CAUSE].sort(),
      deadman: [],
      'ops-svc': [SEV1, SEV2_CAUSE, SEV2_SLO, SEV3].sort(),
    };
    const snapshot = () => Object.fromEntries(RECEIVERS.map((n) => [n, namesAt(r[n], ROUTE_ALERTS)]));
    const covered = (s: Record<string, string[]>) => Object.entries(expected).every(([n, want]) => want.every((w) => s[n]!.includes(w)));
    await until('받는 곳마다 기대한 경보 도착', WAIT, async () => snapshot(), covered, { id: am!.id, url: () => am!.url, logs: am!.logs, stop: am!.stop });

    // 받는 곳마다 정확히 같은 집합(오면 안 되는 것 0건)
    expect(snapshot()).toEqual(expected);
    // 넣은 경보가 실제로 나갔다(빈 수신이 통과로 새지 않게)
    for (const n of ['irm-oncall', 'slack-ops', 'github-issues', 'evidence-collector', 'ops-svc'] as const) expect(r[n].received.length).toBeGreaterThan(0);
    expect(r.deadman.received).toEqual([]);

    // Alertmanager가 묶음마다 고른 받는 곳도 같다(continue 경로 포함)
    const byAlert = await receiversByAlert(am!);
    expect(Object.fromEntries(ROUTE_ALERTS.map((a) => [a, byAlert[a]]))).toEqual({
      [SEV1]: ['evidence-collector', 'irm-oncall', 'ops-svc', 'slack-ops'],
      [SEV2_CAUSE]: ['evidence-collector', 'ops-svc', 'slack-ops'],
      [SEV2_SLO]: ['ops-svc', 'slack-ops'],
      [SEV3]: ['github-issues', 'ops-svc'],
      [NO_SEV]: ['slack-ops'],
      [UNKNOWN_SEV]: ['slack-ops'],
    });

    // 티켓 중계·증거 수집기 요청은 그 토큰 파일 값을 Bearer로 싣는다. 토큰을 서로 섞지 않는다
    expect([...new Set(r['github-issues'].received.map((x) => x.authorization))]).toEqual([`Bearer ${RELAY_TOKEN}`]);
    expect([...new Set(r['evidence-collector'].received.map((x) => x.authorization))]).toEqual([`Bearer ${EVIDENCE_TOKEN}`]);
    expect([...new Set(r['ops-svc'].received.map((x) => x.authorization))]).toEqual([`Bearer ${OPS_SVC_TOKEN}`]);
    for (const n of ['irm-oncall', 'slack-ops'] as const) {
      for (const x of r[n].received) {
        for (const t of [RELAY_TOKEN, EVIDENCE_TOKEN, OPS_SVC_TOKEN]) {
          expect(x.raw).not.toContain(t);
          expect(x.authorization ?? '').not.toContain(t);
        }
      }
    }
    // 웹훅 받는 곳은 Alertmanager 웹훅 판 4 몸을 받는다
    for (const n of ['irm-oncall', 'github-issues', 'evidence-collector', 'ops-svc'] as const) for (const x of r[n].received) expect(() => webhookAlertNames(x)).not.toThrow();
  },
  T,
);

test(
  'V-T53 ⑤ [ASVS v5.0.0-14.2.3] Slack 문구에 이용자 식별값이 없다',
  async () => {
    const slack = rcv!['slack-ops'];
    expect(
      await pushAlerts(am!, [
        {
          labels: { alertname: PII_SLACK, severity: 'sev2', kind: 'slo', account_id: ACCOUNT_ID },
          annotations: {
            summary: SUMMARY,
            description: `${DESCRIPTION_MARK} 문의자 ${EMAIL} 연락처 ${PHONE}`,
            runbook_url: `https://runbooks.peaket.test/${PII_SLACK}`,
            dashboard_url: `https://grafana.peaket.test/d/${PII_SLACK}`,
          },
        },
      ]),
    ).toBe(1);

    const mine = () => slack.received.filter((x) => x.raw.includes(PII_SLACK));
    await until('Slack 문구 도착', WAIT, async () => mine().length, (n) => n > 0, { id: am!.id, url: () => am!.url, logs: am!.logs, stop: am!.stop });

    const raw = mine()
      .map((x) => x.raw)
      .join('\n');
    // 싣는 칸(summary)은 있다: 빈 문구가 통과로 새지 않게
    expect(raw).toContain(SUMMARY);
    // 목록 밖 라벨 값, description 주석(표지와 안의 값)은 원문 어디에도 없다
    expect(raw).not.toContain(ACCOUNT_ID);
    expect(raw).not.toContain(EMAIL);
    expect(raw).not.toContain(PHONE);
    expect(raw).not.toContain(DESCRIPTION_MARK);
    // 목록 밖 라벨 이름도 싣지 않는다(라벨 전부를 늘어놓는 문구가 아니다)
    expect(raw).not.toContain('account_id');
  },
  T,
);

// OPS-140-S5-C2 받는 곳 ops-svc의 실제 경로(F-01-11-s5 계획 §3.1·§4.5, docs/observability.md §5 '콘솔이 경보를 받는 길', ADR-0447 결정 3).
// 위 시험들과 같은 Alertmanager를 쓰지 않고 이 시험만의 수신기·Alertmanager를 띄운다(Watchdog을 넣으므로 V-T53 ①의 데드맨 0건과 섞이지 않게).
// 누르는 예산 SEV1을 먼저 넣어 ops-svc에 닿은 뒤 나머지를 넣는다(억제가 확실히 걸린 뒤의 경로를 본다).
test(
  'OPS-140-S5-C2 C-T32 ① 같은 회차·여정의 예산 SEV1에 눌린 SEV2는 Slack·온콜로 가지 않는다. ops-svc에는 SEV1·kind cause SEV2·아닌 SEV2·SEV3이 경보 하나씩 시험 토큰과 함께 오고, Watchdog·OpsApprovalPending·심각도 없음·예산 SEV1에 눌린 SEV2는 0건이다',
  async () => {
    const own = await startReceivers();
    const am2 = await startAlertmanager({ secrets: secretsFor(own) });
    const ctx = { id: am2.id, url: () => am2.url, logs: am2.logs, stop: am2.stop };
    try {
      const BURN = 'SfiveCtwoBudgetBurn';
      const S1 = 'SfiveCtwoSevOne';
      const CAUSE = 'SfiveCtwoSevTwoCause';
      const SLO = 'SfiveCtwoSevTwoBudget';
      const S3 = 'SfiveCtwoSevThree';
      const INHIBITED = 'SfiveCtwoInhibitedSevTwo';
      const NOSEV = 'SfiveCtwoNoSeverity';
      const all = [BURN, S1, CAUSE, SLO, S3, INHIBITED, NOSEV, 'Watchdog', 'OpsApprovalPending'];
      await pushAlerts(am2, [{ labels: { alertname: BURN, severity: 'sev1', kind: 'slo', event_id: 'c2-e', journey: 'hold' }, annotations: annotations(BURN) }]);
      await until('누르는 SEV1이 ops-svc에 닿음', WAIT, async () => namesAt(own['ops-svc'], all), (got) => got.includes(BURN), ctx);
      await pushAlerts(am2, [
        { labels: { alertname: S1, severity: 'sev1', kind: 'slo' }, annotations: annotations(S1) },
        { labels: { alertname: CAUSE, severity: 'sev2', kind: 'cause', dependency: 'orders-db' }, annotations: annotations(CAUSE) },
        { labels: { alertname: SLO, severity: 'sev2', kind: 'slo' }, annotations: annotations(SLO) },
        { labels: { alertname: S3, severity: 'sev3', kind: 'hygiene' }, annotations: annotations(S3) },
        { labels: { alertname: INHIBITED, severity: 'sev2', kind: 'slo', event_id: 'c2-e', journey: 'hold' }, annotations: annotations(INHIBITED) },
        { labels: { alertname: NOSEV, kind: 'flow' }, annotations: annotations(NOSEV) },
        { labels: { alertname: 'Watchdog', severity: 'none', kind: 'control' }, annotations: { summary: 'Watchdog' } },
        { labels: { alertname: 'OpsApprovalPending', severity: 'none', kind: 'control' }, annotations: { summary: '2인 승인 대기' } },
      ]);
      // ops-svc 넷과, ops-svc로 가지 않는 경보들이 제 받는 곳에 닿을 때까지(그래야 '0건'이 아직 안 와서가 아니다)
      await until(
        'ops-svc 넷·데드맨·온콜·운영 채널 도착',
        WAIT,
        async () => ({ ops: namesAt(own['ops-svc'], all), deadman: namesAt(own.deadman, ['Watchdog']), irm: namesAt(own['irm-oncall'], ['OpsApprovalPending']), slack: namesAt(own['slack-ops'], [BURN, SLO, NOSEV]) }),
        (s) => [S1, CAUSE, SLO, S3].every((n) => s.ops.includes(n)) && s.deadman.length === 1 && s.irm.length === 1 && s.slack.length === 3,
        ctx,
      );
      expect(namesAt(own['ops-svc'], all)).toEqual([BURN, S1, CAUSE, SLO, S3].sort());
      // C-T32 ① 눌린 SEV2는 Slack·온콜에 없다. 누른 SEV1과 누르지 않는 SEV2는 Slack에 왔으므로(위 기다림) 늦게 온 것이 아니다
      expect(namesAt(own['slack-ops'], all)).not.toContain(INHIBITED);
      expect(namesAt(own['irm-oncall'], all)).toContain(BURN);
      expect(namesAt(own['irm-oncall'], all)).not.toContain(INHIBITED);
      // 경보 하나씩(group_by ['...']): 몸마다 경보 하나, 이름마다 몸 하나
      const bodies = own['ops-svc'].received.map((x) => webhookAlertNames(x));
      expect(bodies.filter((b) => b.length !== 1)).toEqual([]);
      expect(Object.fromEntries([BURN, S1, CAUSE, SLO, S3].map((n) => [n, bodies.filter((b) => b[0] === n).length]))).toEqual({ [BURN]: 1, [S1]: 1, [CAUSE]: 1, [SLO]: 1, [S3]: 1 });
      expect([...new Set(own['ops-svc'].received.map((x) => x.authorization))]).toEqual([`Bearer ${OPS_SVC_TOKEN}`]);
      // 눌린 SEV2는 Alertmanager 목록에 suppressed로 남는다(그래서 ops-svc는 목록 읽기로 받는다, 계획 §3.5)
      const listed = (await (await fetch(`${am2.url}/api/v2/alerts`)).json()) as Array<{ labels: Record<string, string>; status: { state: string } }>;
      expect(listed.find((a) => a.labels.alertname === INHIBITED)?.status.state).toBe('suppressed');
    } finally {
      am2.stop();
      await closeReceivers(own);
    }
  },
  300_000,
);
