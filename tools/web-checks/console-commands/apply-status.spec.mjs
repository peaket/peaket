// F-02-5-close 실서버 무대의 설정형 명령 적용 확인 다섯 상태(F025-STAGE ①~④, C-T54, 계획 docs/review/plans/F-02-5-close.md
// '다섯 상태를 만드는 법'·'공개 인터페이스'·'판정 항목별 시험'). 실행 설정: playwright.console-apply.config.mjs(pnpm run console-apply).
// 정본(단언 값은 시험 안에 적고 코드 상수를 가져오지 않는다):
// - control-tower §5 '설정형 명령의 적용 확인'·§14 C-T54: 나간 뒤 30초 [가정] 안에 받는 서비스의 준비된 파드가 모두 그 판 이상이면 '적용 확인됨',
//   못 미치면 '적용 확인 안 됨'(SEV3), Prometheus에 닿지 못하면 '확인할 수 없음', Kafka를 막으면 Outbox 지연 5초 [가정] 뒤 '보냄 · 전파 대기'와
//   "카프카가 돌아오면 이어 보냅니다. 판매 일시정지와 대체 결제사 전환은 그대로 낼 수 있습니다", 풀면 이어 보내 '적용 확인됨'. 적용 확인 안 됨 뒤 1분마다 다시 본다.
// - d5 §7.3 CMP-036 상태 표(apply-checking·apply-confirmed·apply-unconfirmed·outbox-waiting), ADR-0365 결정 14(경보 종류 settings-apply-unconfirmed,
//   unackedTargets '<파드>:<판>'·판 없으면 '<파드>:-'), 결정 20(control.settings 압축 설정 셋), ADR-0143 결정 4(Outbox 지연 5초).
// - control-tower §3: 명령 5는 commander 요청 + 다른 사람 1인 승인·둘 다 재인증(무대는 commander2가 승인, 감독 결정 D-4), 명령 8·9·12는 operator 1인 승인.
// 무대: 실제 Kafka·ops Outbox 릴레이·실제 Prometheus(저장소 긁기 규칙)·trust-svc 둘(하나는 Kafka에 닿지 못하는 늦는 파드). 상태는 무대 제어 경로
// (POST /stage/apply/kafka·prometheus·trust-lag)로만 바꾸고, 서버 API를 page.route로 가로채지 않는다. 화면 글과 서버 REST 값을 함께 단언한다.
// 시간 조건('30초가 지나도 아니다')은 서버 상태를 1초 안쪽 간격으로 다시 읽으며 그 시각까지 매번 단언한다(고정 대기 없음).
// ①은 무대 제어 경로를 부르지 않는다: 덧붙임이 없는 무대에서는 동작 단언(카드 글)으로 실패한다(계획 '실패 확인' 3).
import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { installPasskey, signIn, trackSecurity } from './accounts.mjs';
import { STAGE_URL, stageStatus } from './stage-client.mjs';
import { card, getJson, openCommands, reauthDialog, reauthenticate, selectCommand, waitServerState } from './ui.mjs';

const APPLY_REQUIRED = '적용 확인 덧붙임을 켠 무대가 아니다 — PEAKET_CONSOLE_COMMANDS_APPLY_CHECK=1';
const CORE_REQUIRED = 'core를 켠 무대가 아니다 — PEAKET_CONSOLE_STAGE_CORE=1';
/** 정본: 나간 시각부터 30초(ADR-0365 결정 14, C-T54) */
const WINDOW_MS = 30_000;
/** 정본: Outbox 지연 5초(ADR-0143 결정 4) */
const OUTBOX_WAIT_MS = 5_000;
/** 화면 시계와 서버 시계를 같은 PC에서 재도 생기는 차(무대 [가정]) */
const CLOCK_SLACK_MS = 1_000;
/** d5 §7.3 outbox-waiting 둘째 문장(추천 적용 2026-10-29) */
const OUTBOX_NOTE = '카프카가 돌아오면 이어 보냅니다. 판매 일시정지와 대체 결제사 전환은 그대로 낼 수 있습니다';
/** 확인할 수 없음의 안내 글(계획 F025-STAGE ③-1) */
const UNKNOWN_NOTE = '적용 판 번호 지표를 읽지 못해 적용 여부를 확인할 수 없습니다';
/** 정본: 경보 내부 종류(ADR-0365 결정 14). 계약 kind는 보지 않는다(계획 '감독에게' 5) */
const ALERT_KIND = 'settings-apply-unconfirmed';
/** 정본: control.settings 압축 설정(ADR-0365 결정 20) */
const COMPACT_CONFIGS = { 'cleanup.policy': 'compact', 'min.compaction.lag.ms': '86400000', 'delete.retention.ms': '604800000' };
/** 무대 파드 이름(계획 '공개 인터페이스' /stage/status applyCheck.pods) */
const PODS = {
  'purchase-svc': 'gate-f025-purchase-svc-0',
  'payment-svc': 'gate-f025-payment-svc-0',
  'core-svc': 'gate-f025-core-svc-0',
  'trust-svc': 'gate-f025-trust-svc-0',
  trustLag: 'gate-f025-trust-lag',
};
/** dry-run 승인 방식 → 화면 글(d5 §7.3, commands.spec T15 ②와 같은 표) */
const APPROVAL_TEXT = { NONE: '승인 없이 바로 실행합니다(commander 1인)', ONE: '1인 실행입니다', TWO: '2인 승인입니다(요청자가 아닌 운영자가 승인해야 실행됩니다)' };
/** 서버 상태를 다시 읽는 간격(1초 안쪽) */
const SAMPLE_MS = 500;
const REAUTH_TIMEOUT = 150_000;

let status;
const who = {};

const confirmedLine = '적용 확인됨 · 적용 판에 닿은 파드 1/1';
const confirmedDelivery = { kind: 'APPLY_CHECK', applyStatus: 'CONFIRMED', targetCount: 1, ackedCount: 1, unackedTargets: [] };
const until = (at) => Math.max(1_000, at - Date.now());
/** 조건 없이 시간이 흐르는 것을 보는 표본 간격(고정 대기가 아니라 다시 읽기 간격) */
const nextSample = () => new Promise((r) => setTimeout(r, SAMPLE_MS));

// ── 무대 제어(계획 '공개 인터페이스', 플래그를 켠 무대만) ──────────────────────────────────

async function stageApply(path, body) {
  const r = await fetch(`${STAGE_URL}/stage/apply/${path}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const text = await r.text();
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = text;
  }
  return { status: r.status, body: parsed };
}

async function setPaused(what, paused) {
  const r = await stageApply(what, { paused });
  expect(r.status, `POST /stage/apply/${what} ${JSON.stringify(r.body)}`).toBe(200);
  expect(r.body).toEqual({ paused });
}

async function setTrustLag(running) {
  const r = await stageApply('trust-lag', { running });
  expect(r.status, `POST /stage/apply/trust-lag ${JSON.stringify(r.body)}`).toBe(200);
  expect(r.body).toEqual({ running, pod: PODS.trustLag });
}

/** 플래그·core·파드 이름을 먼저 본다(②~④). 아니면 까닭 글로 실패한다 */
async function requireApplyStage({ core = false } = {}) {
  const s = await stageStatus();
  expect(s.applyCheck?.enabled, APPLY_REQUIRED).toBe(true);
  if (core) expect(s.core, CORE_REQUIRED).toEqual({ enabled: true, ready: true });
  expect(s.applyCheck.pods).toEqual(PODS);
  expect(s.applyCheck.prometheusUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  // 무대 Prometheus의 up은 운영 긁기 규칙(deploy/local/observability.yaml pods 작업)이 붙이는 대상 라벨만 갖는다:
  // app(서비스 이름)·pod·namespace는 있고 service는 없다(틀린 구현 표본 M2: service 대상 라벨을 더해 up{service} 결함을 덮지 않는다, TR-01)
  const scraped = [
    ['purchase-svc', PODS['purchase-svc']],
    ['payment-svc', PODS['payment-svc']],
    ['trust-svc', PODS['trust-svc']],
    ...(s.core?.enabled ? [['core-svc', PODS['core-svc']]] : []),
  ];
  for (const [service, pod] of scraped) {
    await expect.poll(async () => (await upSeriesOf(s.applyCheck.prometheusUrl, pod))?.length ?? 0, { message: `무대 Prometheus에 ${pod}의 up 시계열이 하나가 아니다`, timeout: 15_000 }).toBe(1);
    const [{ metric }] = await upSeriesOf(s.applyCheck.prometheusUrl, pod);
    expect(
      { app: metric.app, pod: metric.pod, namespace: typeof metric.namespace === 'string' && metric.namespace !== '', service: 'service' in metric },
      `무대 Prometheus의 ${pod} up 대상 라벨이 운영 긁기 규칙과 다르다(app=서비스·pod·namespace가 있고 service가 없어야 한다. service 대상 라벨은 up{service} 질의 결함을 덮는다, M2): ${JSON.stringify(metric)}`,
    ).toEqual({ app: service, pod, namespace: true, service: false });
  }
  // 앞 시험이 남긴 상태가 없다(시험마다 finally에서 되돌린다)
  expect({ kafkaPaused: s.applyCheck.kafkaPaused, prometheusPaused: s.applyCheck.prometheusPaused, trustLagRunning: s.applyCheck.trustLagRunning }).toEqual({
    kafkaPaused: false,
    prometheusPaused: false,
    trustLagRunning: false,
  });
  return s;
}

/** 무대 Prometheus에서 그 파드의 up 시계열(라벨과 값). 성공 응답이 아니면 null */
async function upSeriesOf(prometheusUrl, pod) {
  const r = await fetch(`${prometheusUrl}/api/v1/query?query=${encodeURIComponent(`up{pod="${pod}"}`)}`);
  const body = await r.json().catch(() => null);
  if (r.status !== 200 || body?.status !== 'success') return null;
  return body.data.result.map((x) => ({ metric: x.metric, value: x.value[1] }));
}

/** 무대 Prometheus에서 그 파드의 up 값들(성공 응답이 아니면 null) */
async function upOf(prometheusUrl, pod) {
  return (await upSeriesOf(prometheusUrl, pod))?.map((x) => x.value) ?? null;
}

// ── 콘솔(실제 서버) ─────────────────────────────────────────────────────────────

async function openAs(browser, key) {
  const account = status.accounts[key];
  expect(account?.role, `무대 계정 ${key}`).toBe(key === 'operator' ? 'operator' : 'commander');
  const context = await browser.newContext();
  const page = await context.newPage();
  const security = await trackSecurity(page);
  await signIn(page, account, status.previewUrl);
  await installPasskey(page, account);
  return { key, account, context, page, security };
}

async function expectNoSecurityViolations(who1) {
  const s = await who1.security();
  expect(s.violations, `${who1.key} CSP·Trusted Types 위반: ${JSON.stringify(s.violations)}`).toEqual([]);
}

const more = (page) => page.locator('section[aria-labelledby="more-h"]');

/** 재인증 대화상자가 뜨면 재인증한다(뜨지 않고 응답이 먼저 오면 그대로). 재인증했는지 돌려준다 */
async function reauthIfAsked(page, account, pending) {
  const shown = reauthDialog(page)
    .waitFor({ state: 'visible', timeout: REAUTH_TIMEOUT })
    .then(
      () => true,
      () => false,
    );
  const asked = await Promise.race([pending.then(() => false, () => false), shown]);
  if (asked) await reauthenticate(page, account);
  return asked;
}

/**
 * '그 밖의 명령'에서 명령 하나를 채워 보낸다. 사유를 마지막에 채우면 화면이 dry-run을 부르고, 그 결과(승인 방식)가 그려진 뒤 보낸다.
 * → { created(201 본문), dry(200 본문), reauthed }
 */
async function sendMore(page, account, { kind, tag, reason, fill }) {
  const m = more(page);
  await m.getByRole('combobox', { name: '명령', exact: true }).selectOption(kind);
  await fill(m);
  const dryRun = page.waitForResponse((r) => r.url().endsWith('/v1/ops/command-dry-runs') && r.request().method() === 'POST' && (r.request().postData() ?? '').includes(tag), {
    timeout: 60_000,
  });
  await m.getByLabel('실행 사유(필수)').fill(reason);
  const dryRes = await dryRun;
  const dry = await dryRes.json();
  expect(dryRes.status(), JSON.stringify(dry)).toBe(200);
  await expect(m.getByLabel('실행 전 모의 결과')).toContainText(APPROVAL_TEXT[dry.approvalMode] ?? `알 수 없는 승인 방식 ${dry.approvalMode}`);
  const posted = page.waitForResponse((r) => r.url().endsWith('/v1/ops/commands') && r.request().method() === 'POST', { timeout: REAUTH_TIMEOUT });
  await m.getByRole('button', { name: '보내기', exact: true }).click();
  const reauthed = await reauthIfAsked(page, account, posted);
  const res = await posted;
  const created = await res.json();
  expect(res.status(), JSON.stringify(created)).toBe(201);
  // 보낸 본문은 고른 명령과 이 시험의 사유다(응답 CommandState에는 유형이 없다)
  expect(JSON.parse(res.request().postData() ?? '{}')).toMatchObject({ type: kind, reason });
  return { created, dry, reauthed };
}

async function commandOf(page, commandId) {
  const r = await getJson(page, `/v1/ops/commands/${commandId}`);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body;
}

/** 시험 시작 뒤 열린 적용 확인 안 됨 경보(GET /v1/ops/alerts, sourceKind로 고른다) */
async function settingsAlertsSince(page, since) {
  const r = await getJson(page, '/v1/ops/alerts');
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return (r.body.items ?? []).filter((a) => a.sourceKind === ALERT_KIND && Date.parse(a.startsAt) >= since - CLOCK_SLACK_MS);
}

const reasonOf = (label) => {
  const tag = randomUUID();
  return { tag, reason: `F-02-5-close ${label} ${tag}` };
};

test.beforeAll(async ({ browser }) => {
  status = await stageStatus();
  who.operator = await openAs(browser, 'operator');
});

test.afterAll(async () => {
  await who.operator?.context.close();
});

test('F025-STAGE ① C-T54 ①-1 operator가 그 밖의 명령에서 명령 8(purchase-svc DEBUG)을 보내면 서버 ACKED 뒤 20초 안에 카드가 적용 확인됨 · 1/1이고 delivery가 CONFIRMED다 ①-2 무대 Kafka의 control.settings가 압축 설정 셋과 그 키를 가진다', async () => {
  const op = who.operator;
  const { page } = op;
  const { tag, reason } = reasonOf('F025-STAGE ① 명령 8');
  await openCommands(page, randomUUID());
  const { created, dry } = await sendMore(page, op.account, {
    kind: 'LOG_LEVEL',
    tag,
    reason,
    fill: async (m) => {
      // 입력 칸은 <label><span>글</span><input></label> 꼴이라 글 앞머리로 찾는다(command7·notices-actual의 '회차'와 같은 꼴)
      await m.getByLabel(/^서비스/).fill('purchase-svc');
      await m.getByRole('combobox', { name: '레벨(30분 자동 복귀)', exact: true }).selectOption('DEBUG');
    },
  });
  // 명령 8은 operator 1인 승인(control-tower §3)
  expect(dry.approvalMode).toBe('ONE');
  const acked = await waitServerState(page, created.commandId, ['ACKED', 'FAILED'], 15_000);
  expect(acked.state, JSON.stringify(acked.body)).toBe('ACKED');
  await selectCommand(page, reason);

  // ①-1 [가정] 20초 = 확인 바퀴 5초 + 카드 다시 읽기 3초 + 릴레이·긁기
  await expect(card(page)).toContainText(confirmedLine, { timeout: until(acked.at + 20_000) });
  expect((await commandOf(page, created.commandId)).delivery).toEqual(confirmedDelivery);

  // ①-2 진짜 릴레이가 진짜 사건을 같은 선언으로 만든 압축 토픽에 쌓았다
  const topic = await stageApply('control-settings');
  expect(topic.status, JSON.stringify(topic.body)).toBe(200);
  expect(topic.body.configs).toMatchObject(COMPACT_CONFIGS);
  expect(topic.body.keys).toContain('PLATFORM:LOG_LEVEL:purchase-svc');

  await expectNoSecurityViolations(op);
});

test('F025-STAGE ② C-T54 ②-1 늦는 trust 파드를 띄운 채 명령 5(강화)를 commander가 재인증해 내고 commander2가 재인증해 승인하면 적용 확인 중 1/2 ②-2 나간 뒤 30초에 적용 확인 안 됨과 못 미친 파드 ②-3 SEV3 경보 하나 ②-4 늦는 파드를 내리면 적용 확인됨 1/1과 경보 풀림', async ({ browser }) => {
  const s = await requireApplyStage();
  const testStart = Date.now();
  const opened = [];
  let lagRunning = false;
  try {
    // ②-1 늦는 파드: 관리 포트는 답해 실제 Prometheus에서 up 1이 되지만 Kafka에는 닿지 못한다
    await setTrustLag(true);
    lagRunning = true;
    expect((await stageStatus()).applyCheck.trustLagRunning).toBe(true);
    await expect.poll(() => upOf(s.applyCheck.prometheusUrl, PODS.trustLag), { timeout: 30_000 }).toEqual(['1']);
    await expect.poll(() => upOf(s.applyCheck.prometheusUrl, PODS['trust-svc']), { timeout: 30_000 }).toEqual(['1']);

    // 두 계정의 로그인은 서로 다른 TOTP 시드라 같은 30초 칸에서 함께 한다
    const [commander, commander2] = await Promise.all([openAs(browser, 'commander'), openAs(browser, 'commander2')]);
    opened.push(commander, commander2);

    const { tag, reason } = reasonOf('F025-STAGE ② 명령 5');
    await openCommands(commander.page, randomUUID());
    const { created, dry, reauthed } = await sendMore(commander.page, commander.account, {
      kind: 'BOT_LEVEL',
      tag,
      reason,
      fill: async (m) => {
        await m.getByRole('combobox', { name: '강도', exact: true }).selectOption('AGGRESSIVE');
      },
    });
    // 명령 5는 2인 승인이고 요청도 재인증이다(control-tower §3)
    expect(dry.approvalMode).toBe('TWO');
    expect(reauthed, '명령 5 요청에 재인증을 묻지 않았다').toBe(true);
    expect(created.state).toBe('PENDING_APPROVAL');

    // commander2가 다른 브라우저 문맥에서 재인증해 승인한다(감독 결정 D-4)
    const page = commander2.page;
    await openCommands(page, randomUUID());
    await selectCommand(page, reason);
    await expect(card(page)).toContainText('승인 대기');
    const approval = page.waitForResponse((r) => r.url().endsWith(`/v1/ops/commands/${created.commandId}/approvals`) && r.request().method() === 'POST', { timeout: REAUTH_TIMEOUT });
    await card(page).getByRole('button', { name: '승인', exact: true }).click();
    await reauthenticate(page, commander2.account);
    const approvalRes = await approval;
    expect(approvalRes.status(), await approvalRes.text()).toBe(200);
    const acked = await waitServerState(page, created.commandId, ['ACKED', 'FAILED'], 15_000);
    expect(acked.state, JSON.stringify(acked.body)).toBe('ACKED');

    // ②-1 30초 창 안: 받는 파드 둘 가운데 하나만 그 판이다
    await expect(card(page)).toContainText('적용 확인 중 · 적용 판에 닿은 파드 1/2', { timeout: until(acked.at + WINDOW_MS - CLOCK_SLACK_MS) });

    // ②-2 [가정] 처음 보이는 시각: 30초 정각 − 시계 차 1초 이상, + 확인 바퀴 5초 + 카드 3초 + 여유로 45초 이하
    await expect(card(page)).toContainText('적용 확인 안 됨', { timeout: until(acked.at + 45_000 + CLOCK_SLACK_MS) });
    const unconfirmedAt = Date.now();
    expect(unconfirmedAt - acked.at, `적용 확인 안 됨까지 ${unconfirmedAt - acked.at}ms`).toBeGreaterThanOrEqual(WINDOW_MS - CLOCK_SLACK_MS);
    expect(unconfirmedAt - acked.at, `적용 확인 안 됨까지 ${unconfirmedAt - acked.at}ms`).toBeLessThanOrEqual(45_000);
    const alertLine = card(page).getByRole('alert').filter({ hasText: '적용 확인 안 됨' });
    await expect(alertLine).toContainText('판에 못 미친 파드 1개');
    await expect(alertLine).toContainText('적용 판에 닿은 파드 1/2');
    await expect(card(page).getByRole('listitem').filter({ hasText: PODS.trustLag })).toHaveText(`${PODS.trustLag} · 판 없음(설정을 받지 못함)`);
    expect((await commandOf(page, created.commandId)).delivery).toEqual({
      kind: 'APPLY_CHECK',
      applyStatus: 'UNCONFIRMED',
      targetCount: 2,
      ackedCount: 1,
      unackedTargets: [`${PODS.trustLag}:-`],
    });

    // ②-3 SEV3 하나(경보 kind는 보지 않는다, 계획 '감독에게' 5)
    const firing = (await settingsAlertsSince(page, testStart)).filter((a) => a.status === 'firing');
    expect(firing, JSON.stringify(firing)).toHaveLength(1);
    expect(firing[0]).toMatchObject({ severity: 'SEV3', sourceKind: ALERT_KIND, status: 'firing' });
    const alertId = firing[0].alertId;

    // ②-4 늦는 파드를 내리면 up 0이라 준비된 파드에서 빠지고, 1분 다시 보기에서 적용 확인됨이 된다 [가정: 1분 + 바퀴 + 카드 = 90초]
    await setTrustLag(false);
    lagRunning = false;
    await expect(card(page)).toContainText(confirmedLine, { timeout: 90_000 });
    expect((await commandOf(page, created.commandId)).delivery).toEqual(confirmedDelivery);
    await expect
      .poll(async () => (await settingsAlertsSince(page, testStart)).find((a) => a.alertId === alertId)?.status, { timeout: 30_000 })
      .toBe('resolved');
    expect((await settingsAlertsSince(page, testStart)).filter((a) => a.status === 'firing')).toEqual([]);

    await expectNoSecurityViolations(commander);
    await expectNoSecurityViolations(commander2);
  } finally {
    if (lagRunning) await setTrustLag(false).catch(() => undefined);
    for (const o of opened) await o.context.close();
  }
});

test('F025-STAGE ③ C-T54 ③-1 Prometheus를 멈춘 채 operator가 새 회차에 명령 12(기본 토스)를 내면 확인할 수 없음 ③-2 ACKED + 40초까지 매번 UNKNOWN이고 적용 확인 안 됨·경보가 없다 ③-3 풀면 20초 안에 적용 확인됨 1/1', async () => {
  await requireApplyStage({ core: true });
  const op = who.operator;
  const { page } = op;
  const testStart = Date.now();
  let paused = false;
  try {
    await setPaused('prometheus', true);
    paused = true;
    expect((await stageStatus()).applyCheck.prometheusPaused).toBe(true);

    // 판매 승인 전 새 회차: core 판매 설정이 없어 온세일 창 밖이다
    const eventId = randomUUID().toLowerCase();
    const { tag, reason } = reasonOf('F025-STAGE ③ 명령 12');
    await openCommands(page, eventId);
    const { created, dry } = await sendMore(page, op.account, {
      kind: 'PG_ASSIGN',
      tag,
      reason,
      fill: async (m) => {
        await m.getByLabel(/^회차/).fill(eventId);
        await m.getByRole('combobox', { name: '기본 결제사', exact: true }).selectOption('TOSS');
      },
    });
    expect(dry.approvalMode).toBe('ONE');
    const acked = await waitServerState(page, created.commandId, ['ACKED', 'FAILED'], 15_000);
    expect(acked.state, JSON.stringify(acked.body)).toBe('ACKED');
    await selectCommand(page, reason);

    // ③-1
    await expect(card(page)).toContainText('확인할 수 없음', { timeout: 20_000 });
    await expect(card(page)).toContainText(UNKNOWN_NOTE);

    // ③-2 30초를 지나도 UNKNOWN에서 UNCONFIRMED로 가지 않는다(틀린 구현 표본 M6)
    const end = acked.at + 40_000;
    let samples = 0;
    let lastAt = 0;
    while (Date.now() <= end) {
      const d = await commandOf(page, created.commandId);
      lastAt = Date.now();
      expect(d.delivery?.applyStatus, `ACKED + ${lastAt - acked.at}ms의 applyStatus`).toBe('UNKNOWN');
      await expect(card(page)).not.toContainText('적용 확인 안 됨', { timeout: SAMPLE_MS });
      samples += 1;
      await nextSample();
    }
    expect(lastAt - acked.at, '마지막 표본이 ACKED + 40초에 닿지 않았다').toBeGreaterThanOrEqual(40_000 - SAMPLE_MS * 2);
    expect(samples, '표본 수').toBeGreaterThanOrEqual(15);
    expect(await settingsAlertsSince(page, testStart)).toEqual([]);

    // ③-3 [가정] 20초: 카드가 UNKNOWN에서도 다시 읽고(M7) 서버가 다시 본다
    await setPaused('prometheus', false);
    paused = false;
    await expect(card(page)).toContainText(confirmedLine, { timeout: 20_000 });
    expect((await commandOf(page, created.commandId)).delivery).toEqual(confirmedDelivery);

    await expectNoSecurityViolations(op);
  } finally {
    if (paused) await setPaused('prometheus', false).catch(() => undefined);
  }
});

test('F025-STAGE ④ C-T54 ④-1 Kafka를 멈춘 채 operator가 명령 9(reviews)를 내면 5초 뒤 보냄 · 전파 대기와 정본 문장 ④-2 ACKED + 35초까지 매번 OUTBOX_WAITING ④-3 풀면 적용 확인됨 1/1이고 core 후기 경로가 503 review-feature-off ④-4 되돌리면 REVERTED이고 core 후기 경로가 503이 아니다', async () => {
  const s = await requireApplyStage({ core: true });
  expect(s.applyCheck.coreUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  const reviews = `${s.applyCheck.coreUrl}/v1/events/${randomUUID()}/reviews`;
  // 장애 전: 후기 기능은 켜져 있다(뒤의 503이 이 명령 때문임을 본다)
  expect((await fetch(reviews)).status, '명령 9 전부터 후기 경로가 503이다').not.toBe(503);
  const op = who.operator;
  const { page } = op;
  let paused = false;
  try {
    await setPaused('kafka', true);
    paused = true;
    expect((await stageStatus()).applyCheck.kafkaPaused).toBe(true);

    const { tag, reason } = reasonOf('F025-STAGE ④ 명령 9');
    await openCommands(page, randomUUID());
    const { created, dry } = await sendMore(page, op.account, {
      kind: 'FEATURE_OFF',
      tag,
      reason,
      fill: async (m) => {
        await m.getByLabel(/^기능 플래그/).fill('reviews');
      },
    });
    expect(dry.approvalMode).toBe('ONE');
    const acked = await waitServerState(page, created.commandId, ['ACKED', 'FAILED'], 15_000);
    expect(acked.state, JSON.stringify(acked.body)).toBe('ACKED');
    await selectCommand(page, reason);

    // ④-1 [가정] 처음 보이는 시각은 ACKED + 5,001ms − 시계 차 1초 이상
    await expect(card(page)).toContainText('보냄 · 전파 대기', { timeout: 20_000 });
    const shownAt = Date.now();
    expect(shownAt - acked.at, `보냄 · 전파 대기까지 ${shownAt - acked.at}ms`).toBeGreaterThanOrEqual(OUTBOX_WAIT_MS + 1 - CLOCK_SLACK_MS);
    await expect(card(page)).toContainText(OUTBOX_NOTE);

    // ④-2 30초는 나간 시각부터 센다: 명령 시각부터 35초가 지나도 OUTBOX_WAITING이다(틀린 구현 표본 M5)
    const end = acked.at + 35_000;
    let samples = 0;
    let lastAt = 0;
    while (Date.now() <= end) {
      const d = await commandOf(page, created.commandId);
      lastAt = Date.now();
      expect(d.delivery?.applyStatus, `ACKED + ${lastAt - acked.at}ms의 applyStatus`).toBe('OUTBOX_WAITING');
      samples += 1;
      await nextSample();
    }
    expect(lastAt - acked.at, '마지막 표본이 ACKED + 35초에 닿지 않았다').toBeGreaterThanOrEqual(35_000 - SAMPLE_MS * 2);
    expect(samples, '표본 수').toBeGreaterThanOrEqual(15);

    // ④-3 [가정] 90초: Kafka 재연결과 릴레이 다시 시도. core-svc가 실제로 받아 후기 경로를 막는다
    await setPaused('kafka', false);
    paused = false;
    await expect(card(page)).toContainText(confirmedLine, { timeout: 90_000 });
    expect((await commandOf(page, created.commandId)).delivery).toEqual(confirmedDelivery);
    const off = await fetch(reviews);
    const problem = await off.json().catch(() => null);
    expect(off.status, JSON.stringify(problem)).toBe(503);
    expect(String(problem?.type)).toContain('review-feature-off');

    // ④-4 카드에서 되돌린다(무대 정리 겸)
    const reverted = page.waitForResponse((r) => r.url().endsWith(`/v1/ops/commands/${created.commandId}/reversions`) && r.request().method() === 'POST', { timeout: REAUTH_TIMEOUT });
    await card(page).getByRole('button', { name: '되돌리기', exact: true }).click();
    const dialog = page.locator('section[aria-labelledby="revert-h"]');
    await dialog.locator('#revert-reason').fill(`후기 기능을 다시 켭니다(F025-STAGE ④-4 ${tag})`);
    await dialog.getByRole('button', { name: '되돌리기', exact: true }).click();
    await reauthIfAsked(page, op.account, reverted);
    const revertRes = await reverted;
    expect(revertRes.status(), await revertRes.text()).toBe(200);
    const done = await waitServerState(page, created.commandId, ['REVERTED'], 15_000);
    expect(done.state).toBe('REVERTED');
    await expect.poll(async () => (await fetch(reviews)).status, { timeout: 30_000 }).not.toBe(503);

    await expectNoSecurityViolations(op);
  } finally {
    if (paused) await setPaused('kafka', false).catch(() => undefined);
  }
});
