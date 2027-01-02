// 명령 화면이 '명령이 한 일'을 보이는 자리: 명령 4·5의 효과 줄(C-T33), 셀 수 없는 대역 차단의 승인 안내(ADR-0678 결정 4), 사후 검토 보고서의 영향(C-T10 ②), 대시보드에서 고른 명령 열기(C-T52).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { ok, openConsolePage, serverOf, textOf } from '../../../shared/lib/test-render.mjs';
import { C1, E, commandState, dryRunKillSwitch } from '../model/commands.test.fakes.mjs';

const COMMANDS = '/v1/ops/commands';
const effect = (over = {}) => ({
  appliedAt: new Date().toISOString(),
  measuredAt: new Date().toISOString(),
  before: { blockedRatio: 0.012, passRate: 0.94, objections: 0 },
  after: { blockedRatio: 0.31, passRate: 0.71, objections: 8 },
  isBlockingPeople: true,
  ...over,
});
/** 방금 건 대역 차단. 목록의 건 때(executedAt)와 상세의 확인한 때(ackedAt)는 같은 때다 */
const block = ({ ackedAt = new Date(Date.now() - 60_000).toISOString(), ...over } = {}) => commandState({ commandId: C1, type: 'BLOCK_ASN_IP', state: 'ACKED', executedAt: ackedAt, ackedAt, delivery: null, dryRun: null, ...over });

async function openCommands(t, { command = block(), url = `/commands/${C1}?event=${E}`, role = 'commander' } = {}) {
  const server = serverOf({
    'GET /v1/ops/auth/sessions/me': ok({ adminAccountId: 'acc-me', role, displayName: '수진', designations: [] }),
    [`GET ${COMMANDS}`]: ok({ items: [command], nextCursor: null }),
    [`GET ${COMMANDS}/${command.commandId}`]: ok(command),
    'POST /v1/ops/command-dry-runs': ok(dryRunKillSwitch()),
  });
  return openConsolePage(t, { server, module: 'pages/commands/ui/ConnectedPage.tsx', name: 'ConnectedPage', url });
}
const strip = (s) => s.all((n) => n.getAttribute('aria-label') === '건 명령의 효과')[0];

test('C-T33 방금 건 대역 차단을 열면 앞뒤 값과 경고를 보이고, 막은 요청은 세지 않는다고 알린다', async (t) => {
  const s = await openCommands(t, { command: block({ effect: effect() }) });
  await s.until(() => strip(s), '효과 줄');
  const text = textOf(strip(s));
  assert.match(text, /차단이 사람을 막고 있을 수 있습니다/);
  assert.match(text, /추가 검증 통과율 94\.0% → 71\.0%/);
  assert.match(text, /이의 제기 0건 → 8건/);
  assert.match(text, /막은 요청은 서버에 오기 전에 끊겨 이 숫자에 없습니다/);
});

test('C-T33 지표를 읽지 못했으면 0으로 그리지 않는다', async (t) => {
  const unread = await openCommands(t, { command: block({ effect: null }) });
  await unread.until(() => strip(unread), '효과 줄');
  assert.match(textOf(strip(unread)), /효과를 읽지 못했습니다\. 0이라는 뜻이 아닙니다/);
  assert.doesNotMatch(textOf(strip(unread)), /0\.0%|0건/);
});

test('C-T33 건 지 10분이 지난 명령에는 효과 줄이 없다', async (t) => {
  const s = await openCommands(t, { command: block({ ackedAt: new Date(Date.now() - 11 * 60_000).toISOString(), effect: effect() }) });
  await s.until(() => s.all((n) => n.tag === 'article').length > 0, '명령 카드');
  assert.equal(strip(s), undefined);
});

test('C-T52 대시보드의 안내에서 고른 명령의 작성 판이 열린다', async (t) => {
  const s = await openCommands(t, { url: `/commands?event=${E}&compose=PG_FALLBACK` });
  await s.until(() => s.all((n) => n.id === 'cmd-form-reason').length === 1, '작성 판');
  assert.ok(s.text().includes('대체 결제사 전환'));
});

test('C-T52 주소에 모르는 명령 이름이 오면 작성 판을 열지 않는다', async (t) => {
  const s = await openCommands(t, { url: `/commands?event=${E}&compose=constructor` });
  await s.until(() => s.all((n) => n.id === 'h-cmd').length === 1, '명령 목록');
  assert.equal(s.all((n) => n.id === 'cmd-form-reason').length, 0);
});

test('C-T6 대역 차단의 모의 결과는 셀 수 없다고 밝히고, 두 번째 승인자가 볼 것을 적는다', async () => {
  const { DryRunPanel, dryRunView } = await import('../../../entities/command/index.ts');
  const unavailable = (...keys) => keys.map((key) => ({ key, source: 'not-wired', reason: 'source-not-wired' }));
  const draw = (raw) => renderToString(createElement(DryRunPanel, { view: dryRunView({ approvalMode: 'TWO', reauthRequired: true, ...raw }) })).replace(/<[^>]*>/g, '');
  const text = draw({ unavailable: unavailable('requests5m', 'entryAttempts5m') });
  assert.match(text, /이 대역에서 오는 요청이 몇 건인지는 셀 수 없습니다/);
  assert.match(text, /사유에 이 대역을 막는 근거/);
  assert.match(text, /대역이 근거보다 넓지 않은가/);
  assert.doesNotMatch(text, /세지 못한 값|아직 없습니다/);
  assert.doesNotMatch(draw({ unavailable: unavailable('waiting') }), /셀 수 없습니다/, '다른 명령에는 없다');
});

test('C-T10 사후 검토 보고서는 서버가 센 영향을 글로 보이고, 바뀐 회차가 없으면 그렇다고 적는다', async () => {
  const { impactLinesOf } = await import('../model/post-review.ts');
  const stop = { stopped: true, stopDurationSec: null };
  assert.deepEqual(
    impactLinesOf({ ...stop, admissionTargets: [{ eventId: E, before: 1500, after: 1000 }], errorBudget: [{ journey: 'payment_confirm', allowed: 12, usedBefore: 3, usedAfter: 9 }], preTurnAdmissions: 0, etaRatioP90: 1.34 }),
    [
      { label: '동시 예매 인원 변화', texts: ['1,500명 → 1,000명'] },
      { label: '허용한 실패 가운데 쓴 건수', texts: ['결제 확정 3건 → 9건(허용 12건)'] },
      { label: '차례 전 입장', texts: ['0건'] },
      { label: '예상 대기 시간 오차', texts: ['열에 아홉은 처음 보인 예상의 1.3배 안에 들어감'] },
    ],
  );
  assert.deepEqual(impactLinesOf({ ...stop, completedPayments: 1234, admissionTargets: [] }), [
    { label: '정지 동안 끝난 결제', texts: ['1,234건'] },
    { label: '동시 예매 인원 변화', texts: ['바뀐 회차 없음'] },
  ]);
  assert.deepEqual(impactLinesOf(stop), []);
});

test('C-T33-strip ① 명령을 열지 않아도 방금 건 명령의 효과가 위 줄에 보이고, 그 줄에서 명령을 연다', async (t) => {
  const s = await openCommands(t, { url: `/commands?event=${E}`, command: block({ effect: effect() }) });
  await s.until(() => strip(s), '효과 줄');
  assert.equal(s.all((n) => n.tag === 'article').length, 0);
  await s.click(s.button('명령 열고 되돌리기'));
  await s.until(() => s.all((n) => n.tag === 'article').length > 0, '명령 카드');
  assert.equal(s.buttons('명령 열고 되돌리기').length, 0, '이미 연 명령에 여는 단추가 남았다');
});

for (const [name, isBlockingPeople] of [['사람을 막고 있으면 되돌리기가 명령 내용보다 앞에', true], ['막고 있지 않으면 내용 뒤에', false]]) {
  test(`C-T33-strip ② ${name} 온다`, async (t) => {
    const s = await openCommands(t, { command: block({ effect: effect({ isBlockingPeople }) }) });
    await s.until(() => s.all((n) => n.tag === 'article').length > 0, '명령 카드');
    const inside = s.all((n) => n.closest('article') !== null);
    const facts = inside.findIndex((n) => n.tag === 'dl');
    const revert = inside.findIndex((n) => n.tag === 'button' && /해제|되돌리기/.test(textOf(n)));
    assert.ok(facts >= 0 && revert >= 0);
    assert.equal(revert < facts, isBlockingPeople);
  });
}

test('C-T33-strip ③ 열람자는 상세를 읽을 수 없어 효과를 묻지 않는다', async (t) => {
  const s = await openCommands(t, { role: 'viewer', url: `/commands?event=${E}`, command: block({ effect: effect() }) });
  await s.settle();
  assert.equal(strip(s), undefined);
  assert.equal(s.server.calls.filter((c) => c.path === `${COMMANDS}/${C1}`).length, 0);
});

const { hostActions } = await import('../../../shared/model/live-host.ts');
const MIN = 60_000;
/** 그만큼 전에 정한 동시 예매 인원 */
const target = (minutesAgo, over = {}) => {
  const at = new Date(Date.now() - minutesAgo * MIN).toISOString();
  return commandState({ commandId: C1, type: 'ADMISSION_TARGET', state: 'ACKED', eventId: E, params: { eventId: E, target: 1500 }, createdAt: at, executedAt: at, delivery: null, dryRun: null, ...over });
};
const holdEnd = (s) => s.all((n) => n.id === 'hold-end-h')[0];
async function openWithTarget(t, command, { kind = 'ok', role = 'operator' } = {}) {
  t.after(() => hostActions.forgetPerson());
  const s = await openCommands(t, { url: `/commands?event=${E}`, role, command });
  hostActions.control({ eventId: E, kind });
  await s.settle();
  return s;
}

test('C-T9-confirm ① 정한 인원의 15분이 끝나면 묻고, 확인하면 그 명령을 되돌려 자동 조절을 다시 시작한다', async (t) => {
  const s = await openWithTarget(t, target(16));
  await s.until(() => holdEnd(s), '확인 창');
  s.server.routes[`POST ${COMMANDS}/${C1}/reversions`] = ok(target(16, { state: 'REVERTED' }));
  s.server.routes[`GET ${COMMANDS}`] = ok({ items: [], nextCursor: null });
  await s.click(s.button('자동 조절로 돌리기'));
  await s.until(() => !holdEnd(s), '창 닫힘');
  const sent = s.server.calls.filter((c) => c.method === 'POST' && c.path.endsWith('/reversions'));
  assert.deepEqual(sent.map((c) => JSON.parse(c.body)), [{ reason: '정한 15분이 끝나 자동 조절로 돌립니다' }]);
});

for (const [name, minutesAgo, over, options] of [['15분이 남았으면', 5], ['이미 되돌렸으면', 16, { state: 'REVERTED' }], ['다른 까닭으로 멈춰 있으면', 16, {}, { kind: 'paused' }], ['열람자면', 16, {}, { role: 'viewer' }]]) {
  test(`C-T9-confirm ② ${name} 묻지 않는다`, async (t) => {
    const s = await openWithTarget(t, target(minutesAgo, over), options);
    assert.equal(holdEnd(s) === undefined, true);
  });
}

test('C-T9-confirm ③ 그대로 두면 닫고, 아무것도 보내지 않는다', async (t) => {
  const s = await openWithTarget(t, target(16));
  await s.until(() => holdEnd(s), '확인 창');
  await s.click(s.button('지금 인원 그대로 두기'));
  assert.equal(holdEnd(s) === undefined, true);
  assert.equal(s.server.calls.filter((c) => c.path.endsWith('/reversions')).length, 0);
});

test('C-T50-events ② 회차를 더해 멈추면 확인 창이 몇 개인지 그대로 적게 하고, 고른 회차를 모두 보낸다', async (t) => {
  const OTHER = 'b0000000-0000-4000-8000-000000000001';
  const event = (eventId, title) => ({ eventId, title, status: 'SCHEDULED', openAt: '2026-12-01T11:00:00Z', saleEndsAt: '2099-12-27T09:00:00Z', startsAt: '2099-12-28T09:00:00Z' });
  const s = await openCommands(t, { url: `/commands?event=${E}` });
  s.server.routes['GET /v1/ops/events'] = ok({ items: [event(E, '첫째 공연'), event(OTHER, '둘째 공연')], hasMore: false });
  await s.click(s.all((n) => n.getAttribute('class') === 'cmd-pick').find((n) => textOf(n).includes('판매 일시정지')));
  await s.change(s.all((n) => n.id === 'cmd-form-reason')[0], '결제사 장애');
  await s.click(s.button('함께 멈출 회차 더하기'));
  await s.until(() => s.all((n) => n.getAttribute('class') === 'event-choice').length === 2, '회차 목록');
  await s.click(s.all((n) => n.getAttribute('class') === 'event-choice')[1]);
  const dryRuns = () => s.server.calls.filter((c) => c.path === '/v1/ops/command-dry-runs').map((c) => JSON.parse(c.body).params);
  await s.until(() => dryRuns().length > 0, '미리보기');
  assert.deepEqual(dryRuns().at(-1), { scope: 'EVENT', eventIds: [E, OTHER] });
  await s.click(s.button('! 판매를 전면 중단합니다'));
  await s.change(s.all((n) => n.id === 'kill-phrase')[0], '첫째 공연');
  assert.ok(s.button('다시 인증하고 실행').props.disabled, '회차 하나의 이름만 적고 여럿을 멈출 수 있다');
  await s.change(s.all((n) => n.id === 'kill-phrase')[0], '회차 2개 판매 중지');
  assert.ok(!s.button('다시 인증하고 실행').props.disabled);
});

const cutStrip = (s) => s.all((n) => n.getAttribute('aria-label') === '정한 인원이 줄었음')[0];
/** 3분 전에 정한 1,500명을 시스템이 1분 전에 줄였다 */
const cutControl = (over = {}) => ({ eventId: E, kind: 'raise-stopped', budgetHoldAt: new Date(Date.now() - MIN).toISOString(), lastDecrease: { reason: 'budget_alert', from: 1500, to: 1000 }, ...over });
async function openAfterCut(t, control, command = target(3)) {
  t.after(() => hostActions.forgetPerson());
  const s = await openCommands(t, { url: `/commands?event=${E}`, role: 'operator', command });
  hostActions.control(control);
  await s.settle();
  return s;
}

test('SCR-030-cut ① 사람이 정한 인원을 시스템이 줄였으면 이전과 이후를 알리고, 다시 정하는 판을 연다', async (t) => {
  const s = await openAfterCut(t, cutControl());
  await s.until(() => cutStrip(s), '줄었다는 안내');
  assert.match(textOf(cutStrip(s)), /운영자가 정한 동시 예매 인원을 새 소진 경보로 줄였습니다\(1,500명 → 1,000명\)/);
  await s.click(s.button('인원 다시 정하기'));
  await s.until(() => s.all((n) => n.id === 'cmd-form-reason').length === 1, '작성 판');
});

for (const [name, control, minutesAgo] of [['자동으로 정한 인원에서 줄인 것이면', { lastDecrease: { reason: 'budget_alert', from: 4000, to: 2000 } }, 3], ['경보가 아닌 까닭으로 줄였으면', { lastDecrease: { reason: 'seat_store', from: 1500, to: 1000 } }, 3], ['15분이 이미 끝난 뒤에 줄였으면', {}, 30], ['지금은 멈춰 있지 않으면', { kind: 'ok' }, 3]]) {
  test(`SCR-030-cut ② ${name} 사람이 정한 것을 줄였다고 하지 않는다`, async (t) => {
    const s = await openAfterCut(t, cutControl(control), target(minutesAgo));
    assert.equal(cutStrip(s) === undefined, true);
  });
}

test('SCR-030-cut ③ 경보가 이어서 두 번 울려도 사람이 정한 인원부터 지금 인원까지를 알린다', async (t) => {
  const s = await openAfterCut(t, cutControl({ lastDecrease: { reason: 'budget_50', from: 1200, to: 1000 } }));
  await s.until(() => cutStrip(s), '줄었다는 안내');
  assert.match(textOf(cutStrip(s)), /\(1,500명 → 1,000명\)/);
});
