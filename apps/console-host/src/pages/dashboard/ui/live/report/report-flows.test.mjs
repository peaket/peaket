// [종료 후] 탭의 리포트와 결정 기록 작성, 결정 기록 목록의 흐름(FR-068, POL-040, analytics §8.2·§10.3).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { done, isOff, ok, status } from '../../../../../shared/lib/test-render.mjs';
import { E, openPage } from '../dashboard.test.fakes.mjs';

const REPORTS = `/v1/ops/events/${E}/reports`;
const DECISIONS = '/v1/ops/decisions';
const D1 = '3c1f0a2b-0000-4000-8000-000000000001';

const report = (over = {}) => ({
  eventId: E,
  stage: 'R1',
  generatedAt: '2026-11-24T01:00:00.000Z',
  metrics: [
    { name: 'admission_to_purchase_rate', value: 0.208, numerator: 1292, denominator: 6210, target: '>= 0.83', baselineCount: 6, baselineMin: 0.241, baselineMax: 0.386, final: true },
    { name: 'entries', value: 9000, final: true },
    { name: 'cs_count', final: false },
  ],
  ruleChecks: [
    { rule: 'admission_to_purchase_rate', verdict: 'TRIGGERED', metric: 'admission_to_purchase_rate', value: 0.208, threshold: '< 0.83', ciLow: 0.198, ciHigh: 0.218 },
    { rule: 'payment_card_declined', verdict: 'NOT_TRIGGERED', borderline: true, metric: 'payment_failure_share', dimension: 'CARD_DECLINED', value: 0.545, threshold: '> 0.5', ciLow: 0.453, ciHigh: 0.634 },
    { rule: 'bot_order_share_low', verdict: 'DEFERRED', deferReason: 'NOT_FINAL' },
  ],
  quality: { coverageOk: true },
  decisionChecks: [{ decisionId: D1, metric: 'hold_conflict_rate', target: '<=0.5', observed: 0.4, suggestedResult: 'MET' }],
  ...over,
});
const versions = [
  { stage: 'R0', status: 'DONE', closedAt: '2026-11-23T14:10:00.000Z', qualityPassed: true, rulesTriggered: 1, rulesDeferred: 2 },
  { stage: 'R1', status: 'DONE', closedAt: '2026-11-24T01:00:00.000Z', qualityPassed: true, rulesTriggered: 1, rulesDeferred: 1 },
  { stage: 'R2', status: 'PENDING' },
  { stage: 'R3', status: 'DELAYED' },
];
const openReport = (t, over = {}) =>
  openPage(t, {
    url: `/dashboard?event=${E}&tab=after`,
    [`GET ${REPORTS}`]: ok(versions),
    [`GET ${REPORTS}/R1`]: ok(report()),
    [`GET ${REPORTS}/R0`]: ok(report({ stage: 'R0', ruleChecks: [], decisionChecks: [] })),
    ...over,
  });
const field = (s, label) => {
  const target = s.all((n) => n.tag === 'label' && n.children.join('').startsWith(label))[0];
  assert.ok(target, `${label} 칸이 없다`);
  return s.all((n) => n.id === target.getAttribute('for'))[0];
};
const rowOf = (s, name) => s.all((n) => n.tag === 'tr' && n.querySelectorAll('th').some((th) => th.children[0] === name))[0];
const textIn = (node) => node.children.map((c) => (typeof c === 'string' ? c : textIn(c))).join('');

test('F-04-21 SCR-029 종료 후 탭은 가장 뒤에 나온 판을 열어 판정·구간·보류 까닭과 지표를 우리말로 보인다', async (t) => {
  const s = await openReport(t);
  await s.until(() => s.text().includes('결정 규칙 판정'), '리포트');
  assert.equal(s.buttons(/^R1/)[0].getAttribute('aria-pressed'), 'true');
  assert.equal(isOff(s.buttons(/^R2/)[0]), true, '나오지 않은 판을 누를 수 있다');
  assert.match(s.text(), /마감 지연/);
  assert.match(s.text(), /걸림 1 · 경계 1 · 안 걸림 0 · 판정 보류 1/);
  assert.match(textIn(rowOf(s, '입장 → 구매 전환율')), /20\.8% \(19\.8%~21\.8%\).*83% 미만.*걸림/);
  assert.match(textIn(rowOf(s, '결제 실패 가운데 카드사 거절')), /경계/);
  assert.match(textIn(rowOf(s, '봇 점유율 하한(주문·좌석)')), /판정 보류.*아직 확정 전/);
  assert.match(s.text(), /목표 83% 이상 · 벗어남/);
  assert.match(s.text(), /기준선 24\.1%~38\.6%\(6회, 근거 약함\) · 1,292 ÷ 6,210/);
  assert.match(s.text(), /아직 값이 없는 지표 1개/);
  assert.match(s.text(), /홀드 경합 패배율 · 기대 50% 이하 · 이번 40%/);
  assert.doesNotMatch(s.text(), /admission_to_purchase_rate|TRIGGERED|bot_order/);

  await s.click(s.buttons(/^R0/)[0]);
  await s.until(() => s.text().includes('R0 잠정'), 'R0 판');
  assert.equal(s.server.count('GET', `${REPORTS}/R0`), 1);
});

test('F-04-21 SCR-029 리포트가 없거나 읽지 못하면 그렇다고 하고, CS 역할은 요청하지 않고 권한 안내를 본다', async (t) => {
  const none = await openReport(t, { [`GET ${REPORTS}`]: ok([]) });
  await none.until(() => none.text().includes('아직 리포트가 없습니다'), '없음');

  const failed = await openReport(t, { [`GET ${REPORTS}`]: status(500) });
  await failed.until(() => failed.alerts().includes('리포트 목록을 불러오지 못했습니다'), '오류');
  failed.server.routes[`GET ${REPORTS}`] = ok(versions);
  // 경보 패널에도 [다시 시도]가 있다. 리포트의 것은 뒤에 있다
  await failed.click(failed.buttons('다시 시도').at(-1));
  await failed.until(() => failed.text().includes('결정 규칙 판정'), '다시 읽은 리포트');

  const cs = await openReport(t, { role: 'cs_agent' });
  await cs.until(() => cs.text().includes('공연 리포트를 볼 권한이 없습니다'), '권한 안내');
  assert.equal(cs.server.count('GET', REPORTS), 0);
});

test('F-04-21 SCR-029 리포트를 Markdown 파일로 받는다', async (t) => {
  const markdown = () => new Response('# 리포트', { status: 200, headers: { 'content-type': 'text/markdown; charset=utf-8' } });
  const s = await openReport(t, { [`GET ${REPORTS}/R1`]: (req) => (req.headers.accept?.includes('text/markdown') ? markdown() : ok(report())(req)) });
  await s.until(() => s.buttons(/Markdown/).length === 1, '받기 단추');
  await s.click(s.buttons(/Markdown/)[0]);
  await s.until(() => s.downloads.length === 1, '내려받기');
  assert.match(s.downloads[0].name, /-R1\.md$/);
  assert.equal(s.downloads[0].name.includes(E), false);
});

test('F-04-21 SCR-029 조사관에게만 부정 거래 조사로 가는 길이 보인다', async (t) => {
  const hrefs = (s) => s.all((n) => n.tag === 'a').map((a) => a.getAttribute('href'));
  const cases = [
    ['cs_lead', ['FRAUD_INVESTIGATOR'], ['/investigations']],
    ['commander', ['PSEUDONYM_HANDLER'], []],
    ['commander', [], []],
    ['viewer', ['FRAUD_INVESTIGATOR', 'PSEUDONYM_HANDLER'], []],
  ];
  for (const [role, designations, expected] of cases) {
    const s = await openReport(t, { role, designations });
    await s.until(() => /리포트를 볼 권한|결정 규칙 판정/.test(s.text()), role);
    assert.deepEqual(hrefs(s).filter((h) => h === '/investigations'), expected, `${role} ${designations}`);
  }
});

async function fillDecision(s) {
  await s.change(field(s, '분석 요약'), '전환율이 기준선보다 낮다');
  await s.change(field(s, '결정'), '초기 입장 목표를 낮춘다');
  await s.change(field(s, '되돌릴 조건'), '매진이 22분을 넘으면');
}

test('F-04-21 SCR-029 commander는 걸린 규칙으로만 결정을 남기고, 거절되면 적은 글이 남으며, 답을 잃은 요청은 같은 멱등 키로 다시 보낸다', async (t) => {
  const s = await openReport(t, { [`POST ${DECISIONS}`]: status(409, 'trigger-deferred') });
  await s.until(() => s.buttons('결정 기록을 남깁니다').length === 1, '양식');
  assert.deepEqual(field(s, '계기').querySelectorAll('option').map(textIn), ['입장 → 구매 전환율 · 걸림 · R1']);

  await s.click(s.button('결정 기록을 남깁니다'));
  assert.deepEqual(s.server.writes(), [], '빈 칸이 있는데 보냈다');
  assert.match(s.text(), /무엇을 하기로 했는지 적어 주세요/);

  await fillDecision(s);
  await s.click(s.button('결정 기록을 남깁니다'));
  await s.until(() => s.alerts().includes('데이터 품질이 판정 보류인 지표로는 결정을 기록할 수 없습니다'), '거절 안내');
  assert.equal(field(s, '분석 요약').value, '전환율이 기준선보다 낮다');

  const posts = () => s.server.calls.filter((c) => c.method === 'POST');
  s.server.routes[`POST ${DECISIONS}`] = () => {
    throw new TypeError('끊김');
  };
  await s.click(s.button('결정 기록을 남깁니다'));
  await s.until(() => s.alerts().includes('처리되었는지 알 수 없습니다'), '모르는 결과 안내');
  s.server.routes[`POST ${DECISIONS}`] = done(201, { decisionId: D1 });
  await s.click(s.button('결정 기록을 남깁니다'));
  await s.until(() => s.text().includes('결정을 남겼습니다'), '성공 안내');

  const keys = posts().map((c) => c.headers['idempotency-key']);
  assert.ok(keys[0] && keys[0] !== keys.at(-1), '거절된 요청의 키를 다시 썼다');
  assert.equal(keys.at(-2), keys.at(-1), '답을 잃은 요청을 새 키로 보냈다');
  assert.deepEqual(JSON.parse(posts().at(-1).body), {
    eventId: E, triggerRule: 'admission_to_purchase_rate', triggerStage: 'R1', kind: 'OPERATING_DEFAULT', evidenceStrength: 'WEAK',
    summary: '전환율이 기준선보다 낮다', decision: '초기 입장 목표를 낮춘다',
    expectedEffect: { metric: 'admission_to_purchase_rate', target: '>=0.83', checkAfterEvents: 2 }, revertCondition: '매진이 22분을 넘으면',
  });
});

test('F-04-21 SCR-029 결정 양식은 commander의 큰 화면에만 있고, 휴대폰은 안내 카드다', async (t) => {
  for (const role of ['viewer', 'operator']) {
    const s = await openReport(t, { role });
    await s.until(() => s.text().includes('결정 기록은 총괄 책임자가 남깁니다'), role);
    assert.equal(s.buttons('결정 기록을 남깁니다').length, 0);
  }
  const phone = await openReport(t, { wide: false });
  await phone.until(() => phone.text().includes('이 작업은 태블릿이나 데스크톱에서 합니다'), '휴대폰 안내');
  assert.equal(phone.buttons('결정 기록을 남깁니다').length, 0);
});

const decision = (over = {}) => ({
  decisionId: D1, eventId: E, triggerRule: 'hold_conflict_rate', triggerStage: 'R0', kind: 'PARTNER_RECOMMENDATION', summary: '한 등급에 몰렸다', decision: '자동 배정을 권한다',
  evidenceStrength: 'MEDIUM', expectedEffect: { metric: 'hold_conflict_rate', target: '<=0.5', checkAfterEvents: 2 }, status: 'AWAITING_CHECK', decidedBy: 'acc-me', decidedAt: '2026-11-24T02:00:00.000Z', ...over,
});
const withEtag = (body, version) => () => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', etag: `"${version}"` } });
const openDecisions = (t, over = {}) =>
  openPage(t, {
    page: 'decisions/DecisionsPage.tsx',
    name: 'DecisionsPage',
    url: '/dashboard/decisions',
    [`GET ${DECISIONS}`]: ok({ items: [decision()], nextCursor: null }),
    [`GET ${DECISIONS}/${D1}`]: withEtag(decision(), 3),
    ...over,
  });

test('F-04-21 SCR-029 결정 기록 목록은 회차 이름·계기·기대 효과를 우리말로 보이고 거르기를 서버에 넘긴다', async (t) => {
  const s = await openDecisions(t);
  await s.until(() => s.text().includes('겨울 밤 콘서트'), '회차 이름');
  assert.match(s.text(), /홀드 경합 패배율\(직접 고르기\) · 걸림 · R0/);
  assert.match(s.text(), /홀드 경합 패배율 50% 이하\(다음 2회차 뒤 확인\)/);
  assert.equal(s.text().includes('acc-me'), false, '계정 ID가 보인다');
  const status = s.all((n) => n.tag === 'select')[0];
  await s.change(status, 'CHECKED');
  await s.until(() => s.server.calls.some((c) => c.path === DECISIONS && c.query.includes('status=CHECKED')), '거른 요청');
});

test('F-04-21 SCR-029 확인 결과는 읽은 판(If-Match)으로 한 번 정하고, 다른 사람이 먼저 고쳤으면 다시 읽어 알린다', async (t) => {
  const s = await openDecisions(t, { [`PATCH ${DECISIONS}/${D1}`]: status(412, 'precondition-failed') });
  await s.until(() => s.buttons('확인 결과 정하기').length === 1, '목록');
  await s.click(s.button('확인 결과 정하기'));
  const dialog = () => s.all((n) => n.getAttribute('role') === 'dialog')[0];
  const submit = () => dialog().querySelectorAll('button').at(-1);
  await s.until(() => !s.text().includes('지금 내용을 확인하는 중'), '판 읽기');
  assert.equal(isOff(submit()), true, '고르지 않았는데 보낼 수 있다');
  const met = dialog().querySelectorAll('input')[0];
  await s.click(met);
  if (!met.checked) await s.change(met, true);

  s.server.routes[`GET ${DECISIONS}/${D1}`] = withEtag(decision(), 4);
  await s.click(submit());
  await s.until(() => s.alerts().includes('다른 사람이 먼저 고쳤습니다'), '판이 다름');
  s.server.routes[`PATCH ${DECISIONS}/${D1}`] = withEtag(decision({ status: 'CHECKED', checkResult: 'MET' }), 5);
  await s.click(submit());
  await s.until(() => s.text().includes('확인 결과를 정했습니다'), '저장');
  const patches = s.server.calls.filter((c) => c.method === 'PATCH');
  assert.deepEqual(patches.map((c) => c.headers['if-match']), ['"3"', '"4"']);
  assert.deepEqual(JSON.parse(patches[1].body), { checkResult: 'MET' });
});

test('F-04-21 SCR-029 끝난 결정과 commander가 아닌 사람, 휴대폰에는 고치는 단추가 없고 CS는 목록을 읽지 않는다', async (t) => {
  const none = (s) => assert.deepEqual(s.buttons(/^(철회|확인 결과 정하기|파트너 응답 적기)$/), []);
  const ended = await openDecisions(t, { [`GET ${DECISIONS}`]: ok({ items: [decision({ status: 'CHECKED', checkResult: 'NOT_MET' })], nextCursor: null }) });
  await ended.until(() => ended.text().includes('미달'), '끝난 결정');
  none(ended);
  for (const over of [{ role: 'viewer' }, { wide: false }]) {
    const s = await openDecisions(t, over);
    await s.until(() => s.text().includes('자동 배정을 권한다'), '목록');
    none(s);
  }
  const cs = await openDecisions(t, { role: 'cs_lead' });
  await cs.settle();
  assert.equal(cs.server.count('GET', DECISIONS), 0);
});

const INCIDENTS = '/v1/ops/incidents';
const KILL = '3c1f0a2b-0000-4000-8000-0000000000d1';
const INCIDENT = '3c1f0a2b-0000-4000-8000-0000000000e1';
const sections = {
  stageFlow: [
    { kind: 'STAGE', line: 'ENTERED', count: 200, isCounted: true },
    { kind: 'STAGE', line: 'ADMITTED', count: 100, isCounted: true },
    { kind: 'STAGE', line: 'FIRST_HOLD', isCounted: false },
    { kind: 'FILTERED', line: 'BOT_ORDER', count: 2, isCounted: true },
  ],
  minuteFlow: [],
  salesCurve: [
    { tier: 'R', tierName: 'R석', seats: 40, soldOutMinute: 12, points: [{ minute: 12, soldSeats: 40 }] },
    { tier: 'S', tierName: 'S석', seats: 60, isSoldOutUnknown: false, points: [] },
    { tier: 'A', tierName: 'A석', seats: 80, isSoldOutUnknown: true, points: [] },
    { tier: 'B', tierName: 'B석', seats: 80, points: [] },
  ],
  seatContention: [{ tier: 'R', tierName: 'R석', minuteFrom: 0, attempts: 20, conflicts: 5 }],
  paymentFailures: [{ name: 'CARD_DECLINED', count: 3, share: 0.75 }],
  paymentProviders: [{ pg: 'TOSS', approvalRate: 0.9, approvedCount: 90, attemptCount: 100, p99Ms: 2000 }],
  refunds: [{ route: 'SELF', count: 2, amount: 135000 }],
  botReview: { reviewedCount: 200, targetCount: 200, missedBotRate: 0.02, ci95Low: 0.008, ci95High: 0.05, postLabelBotSessions: 1 },
  timeline: [{ kind: 'COMMAND', at: '2026-11-23T11:04:00.000Z', commandId: KILL, commandType: 'KILL_SWITCH', stage: 'ACKED' }, { kind: 'ALERT', at: '2026-11-23T11:03:00.000Z', severity: 'SEV1', title: '결제 승인이 느림' }],
  quality: { coverageOk: true, realtimeDiffSeats: 0, realtimeDiffSalesWon: 0, realtimeDiffFunnelRatio: 0, notes: ['봇 판정과 이어지지 않은 구매 세션 3 / 100'] },
};
const todo = { status: 'TODO', origin: 'COMMAND', eventId: E, commandId: KILL, commandType: 'KILL_SWITCH', occurredAt: '2026-11-23T11:04:00.000Z' };
const declared = { ...todo, status: 'DECLARED', incidentId: INCIDENT, summary: '결제가 멈춤', noticedAt: todo.occurredAt, declaredAt: '2026-11-23T11:06:00.000Z', detectionPath: 'ALERT', firstAlertAt: '2026-11-23T11:03:00.000Z' };

test('F-04-25 C-09·C-10·C-11 종료 후 탭은 거른 수·판매·결제·공정·시간순 기록·차이를 우리말로 보인다', async (t) => {
  const s = await openReport(t, { [`GET ${REPORTS}/R1`]: ok(report(sections)) });
  await s.until(() => s.text().includes('어디서 얼마나 걸렀나'), '절');
  assert.match(textIn(rowOf(s, '입장')), /100.*50%.*100/);
  assert.match(textIn(rowOf(s, '첫 좌석 잡기')), /아직 셀 수 없습니다.*좌석 잡기 기록이 없습니다/);
  assert.match(textIn(rowOf(s, '토스페이먼츠')), /90%.*90 ÷ 100.*2초 안/);
  assert.match(textIn(rowOf(s, '본인 취소')), /135,000원/);
  // 유보석 기록이 없는 옛 회차와 이 칸이 생기기 전의 리포트는 매진되지 않았다고 말하지 않는다
  assert.match(s.text(), /R석 12분에 매진 · S석 매진되지 않음 · A석 셀 수 없음 · B석 셀 수 없음/);
  assert.match(s.text(), /2% \(95% 구간 0\.8%~5%\) · 표본 200\/200건 확인/);
  assert.match(s.text(), /판매 일시정지 · 적용 확인/);
  assert.match(s.text(), /결제 승인이 느림/);
  assert.match(s.text(), /이어지지 않은 구매 세션 3/);
  assert.match(s.text(), /견주지 않음/);
  assert.doesNotMatch(s.text(), /KILL_SWITCH|CARD_DECLINED|BOT_ORDER|SEAT_CONFLICT/);
});

test('A-T28 ⑨ 종료 후 탭은 단계별 목표를 지켰는지와 고객센터에 열린 일을 보이고, 셀 수 없으면 0이라고 하지 않는다(ADR-0726)', async (t) => {
  const counted = {
    ...sections,
    stageTargets: [{ journey: 'hold', requestCount: 10000, failedCount: 2, target: 0.9995, budgetUsed: 0.4 }, { journey: 'queue_entry', requestCount: 1000, failedCount: 3, target: 0.999, budgetUsed: 3 }],
    csCases: [{ kind: 'TICKET_NOT_ISSUED', count: 5 }, { kind: 'INQUIRY', count: 2 }],
  };
  const s = await openReport(t, { [`GET ${REPORTS}/R1`]: ok(report(counted)) });
  await s.until(() => s.text().includes('고객센터에 열린 일'), '신뢰 절');
  assert.match(textIn(rowOf(s, '좌석 홀드')), /10,000.*2.*99\.95%.*40%$/);
  assert.match(textIn(rowOf(s, '대기열 진입')), /99\.9%.*300% · 목표를 놓침/);
  assert.match(s.text(), /고객센터에 열린 일: 7건 · 결제 뒤 미발권 5 · 문의 2/);

  const unknown = await openReport(t, { [`GET ${REPORTS}/R1`]: ok(report(sections)) });
  await unknown.until(() => unknown.text().includes('고객센터에 열린 일'), '신뢰 절');
  assert.match(unknown.text(), /이 회차의 단계별 기록이 없습니다/);
  assert.match(unknown.text(), /고객센터에 열린 일: 아직 셀 수 없습니다/);
});

test('F-04-25 절을 담기 전의 판은 그렇다고 알리고, CS 역할에게는 봇 표본 검토로 가는 길을 둔다', async (t) => {
  const old = await openReport(t);
  await old.until(() => old.text().includes('담기 전에 만들어졌습니다'), '옛 판');
  const cs = await openPage(t, { url: `/dashboard?event=${E}&tab=after`, role: 'cs_lead' });
  await cs.until(() => cs.text().includes('이 회차의 봇 표본 검토'), 'CS 안내');
  assert.equal(cs.server.count('GET', INCIDENTS), 0, '볼 수 없는 인시던트를 물었다');
});

test('C-T34 SCR-029 판매 일시정지를 냈으면 선언할 일을 알리고, 선언하면 할 일이 사라지고 초안을 받을 수 있다', async (t) => {
  const s = await openReport(t, { [`GET ${INCIDENTS}`]: ok({ items: [todo] }), [`POST ${INCIDENTS}`]: done(201, declared) });
  await s.until(() => s.text().includes('선언할 인시던트가 있습니다'), '할 일');
  await s.click(s.buttons('선언하기')[0]);
  await s.until(() => s.text().includes('무슨 일인가(필수)'), '대화상자');
  const dialogButton = () => s.buttons('선언하기').at(-1);
  assert.equal(isOff(dialogButton()), true, '빈 내용으로 선언할 수 있다');
  // 뒤의 결정 양식에도 글 칸이 있다. 대화상자의 칸은 이름으로 찾는다
  const summary = s.all((n) => n.tag === 'label' && textIn(n).startsWith('무슨 일인가'))[0].querySelectorAll('textarea')[0];
  await s.change(summary, '결제가 멈춤');
  s.server.routes[`GET ${INCIDENTS}`] = ok({ items: [declared] });
  await s.click(dialogButton());
  await s.until(() => s.text().includes('사후 분석 초안 받기'), '선언한 뒤');
  assert.doesNotMatch(s.text(), /선언할 인시던트가 있습니다/);
  const sent = s.server.calls.find((c) => c.method === 'POST');
  assert.ok(sent.headers['idempotency-key']);
  assert.deepEqual(JSON.parse(sent.body), { summary: '결제가 멈춤', noticedAt: todo.occurredAt, isReportedFromOutside: false, commandId: KILL });
});

test('C-T34 SCR-029 운영자에게는 할 일만 보이고 선언 단추가 없다', async (t) => {
  const s = await openReport(t, { role: 'operator', [`GET ${INCIDENTS}`]: ok({ items: [todo] }) });
  await s.until(() => s.text().includes('선언은 총괄 책임자가 합니다'), '안내');
  assert.equal(s.buttons('선언하기').length, 0);
  assert.equal(s.buttons('인시던트 선언').length, 0);
});

test('A-T31 SCR-029 리포트 아래에 고정한 차트가 이 회차의 값으로 보이고, 이 회차에 없는 이름이면 그렇다고 알린다', async (t) => {
  const [P1, P2] = ['aaaaaaaa-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000002'];
  const pin = (pinId, title) => ({ pinId, title, createdAt: '2026-12-31T00:00:00.000Z' });
  const drawn = {
    pinId: P1, title: '등급별 판 좌석', state: 'READY', missingName: null,
    provenance: { source: 'AI_SQL', needsCheck: true, restated: '등급마다 판 좌석', period: '오픈 뒤 0~9분', closeStage: '최종(R3)', asOf: null, events: ['겨울 콘서트'], conditions: ['오픈 뒤 0~9분'], hasUntranslatedCondition: false, tierTotals: null },
    block: { template: 'bars', title: '등급별 판 좌석', label: 't', value: 'n', series: null, total: null, points: [] },
    table: { columns: [{ name: 't', label: '등급', unit: 'NONE', type: 'TEXT' }, { name: 'n', label: '판 좌석', unit: 'SEAT', type: 'NUMBER' }], rows: [['VIP석', 31]], rowUnits: [] },
  };
  const s = await openReport(t, {
    'GET /v1/ops/analysis-assistant': ok({ state: 'READY', canUseSql: false, isReviewer: false, canManage: false, remainingToday: 50, suggestions: [] }),
    'GET /v1/ops/analysis-pins': ok({ items: [pin(P1, '등급별 판 좌석'), pin(P2, 'VIP 판매')] }),
    [`GET /v1/ops/events/${E}/analysis-pins/${P1}`]: ok(drawn),
    [`GET /v1/ops/events/${E}/analysis-pins/${P2}`]: ok({ pinId: P2, title: 'VIP 판매', state: 'NAME_NOT_IN_EVENT', missingName: 'VIP석', provenance: null, block: null, table: null }),
  });
  await s.until(() => s.text().includes('31석') && s.text().includes("이 회차에는 'VIP석'이(가) 없습니다"), '고정한 차트');
  assert.match(s.text(), /AI가 쓴 계산확인 필요/);
});

test('A-T31 SCR-029 급한 탭(T=0·판매 중)에서는 분석 도우미를 숨기고 종료 후 탭에서는 보인다', async (t) => {
  const { useAssistantStore } = await import('../../../../../widgets/analysis-assistant/model/assistant-store.ts');
  for (const [tab, isHidden] of [['t0', true], ['live', true], ['after', false]]) {
    const s = await openReport(t, { url: `/dashboard?event=${E}&tab=${tab}` });
    await s.settle();
    assert.equal(useAssistantStore.getState().isHidden, isHidden, tab);
  }
});
