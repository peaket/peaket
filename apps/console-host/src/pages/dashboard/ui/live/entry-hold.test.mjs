// No-Go 뒤 들여보내기 멈춤과 대기실 공지를 한 번에 보내는 흐름(C-T25 ②, ADR-0677 결정 3)과, 예산을 다 썼을 때의 안내(C-T52, ADR-0678 결정 1).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { done, ok, status, textOf } from '../../../../shared/lib/test-render.mjs';
import { E, OPENS, openPage, readiness } from './dashboard.test.fakes.mjs';

const COMMANDS = '/v1/ops/commands';
const TEMPLATES = '/v1/ops/notice-templates';
const T30 = `/dashboard?event=${E}&tab=t30`;
const texts = { ko: '오픈이 늦어집니다', en: 'Delayed', ja: '遅れます', zh: '延迟' };
const templates = ok({ items: [{ templateId: 'open-delay', title: '오픈 지연', status: 'APPROVED', texts }, { templateId: 'ko-only', title: '번역 없음', status: 'APPROVED', texts: { ko: '늦어요' } }], nextCursor: null });
const noGo = readiness({ stage: 't30', items: [{ key: 'datastores', group: 'required', status: 'fail' }], preview: { verdict: 'no-go', failedRequired: ['datastores'], failedRecommended: [] } });
const sent = (s) => s.server.calls.filter((c) => c.method === 'POST' && c.path === COMMANDS);
const dialog = (s) => s.all((n) => n.getAttribute('role') === 'dialog')[0];
const bodyOf = (call) => JSON.parse(call.body);
const accepted = (req) => done(201, { commandId: 'c-1', type: bodyOf(req).type, state: 'ACKED' })(req);

async function openHold(t, routes = {}) {
  const s = await openPage(t, {
    url: T30,
    role: 'operator',
    [`GET /v1/ops/events/${E}/readiness`]: ok(noGo),
    [`POST /v1/ops/events/${E}/go-no-go-judgements`]: done(201, { verdict: 'no-go', sequence: 1 }),
    [`GET ${TEMPLATES}`]: templates,
    [`POST ${COMMANDS}`]: accepted,
    ...routes,
  });
  await s.until(() => s.buttons('Go/No-Go 판정하기').length === 1, '판정 단추');
  await s.click(s.button('Go/No-Go 판정하기'));
  await s.click(s.button('판정 기록'));
  await s.until(() => s.text().includes('들여보내기를 멈추고 대기실에 알리기'), '보내는 창');
  return s;
}

test('C-T25 No-Go를 기록하면 보내는 창이 열리고, 보내기 전에는 아무 명령도 나가지 않으며 오픈은 그대로라고 알린다', async (t) => {
  const s = await openHold(t);
  assert.match(textOf(dialog(s)), /보내지 않으면 오픈은 예정대로 열립니다/);
  assert.equal(sent(s).length, 0);
  await s.click(s.button('보내지 않고 닫기'));
  assert.equal(sent(s).length, 0);
  // 창을 닫아도 점검 화면에서 다시 열 수 있다
  await s.click(s.button('들여보내기 멈춤과 공지 보내기'));
  assert.ok(dialog(s));
});

test('XO-T14 ⑤ 추가 오픈 앞에는 어느 오픈의 점검인지 알리고, 멈춰도 산 표와 순번이 그대로라고 적는다', async (t) => {
  const extra = { ...noGo, opening: { opensAt: '2026-12-30T11:00:00.000Z', isExtra: true } };
  const s = await openPage(t, { url: T30, role: 'operator', [`GET /v1/ops/events/${E}/readiness`]: ok(extra) });
  await s.until(() => s.buttons('Go/No-Go 판정하기').length === 1, '판정 단추');
  assert.match(s.text(), /12\/30\(수\) 20:00 KST 추가 오픈을 앞두고 첫 오픈과 같은 항목을 봅니다/);
  assert.match(s.text(), /No-Go여도 추가 오픈은 저절로 멈추지 않습니다/);
  assert.match(s.text(), /이미 산 표와 줄 선 사람의 순번은 그대로입니다/);
  assert.match(s.text(), /이번 추가 오픈의 판정이 아직 없습니다/);
});

test('C-T80 ⑩ 문구를 고르면 다음 안내 시각을 함께 고를 수 있고, 고른 시각만 실어 보낸다', async (t) => {
  const s = await openHold(t);
  const select = (i) => dialog(s).querySelectorAll('select')[i];
  await s.until(() => select(0).querySelectorAll('option').length === 2, '승인된 문구');
  assert.equal(select(1), undefined, '문구가 없으면 시각도 없다');
  await s.change(select(0), 'open-delay');
  const at = select(1).querySelectorAll('option')[2].value;
  await s.change(select(1), at);
  await s.click(s.button('멈춤과 공지 보내기'));
  await s.until(() => sent(s).length === 2, '두 명령');
  assert.deepEqual(bodyOf(sent(s)[1]).params, { eventId: E, templateId: 'open-delay', nextNoticeAt: at });
});

test('C-T25 단추 하나로 멈춤과 공지를 차례로 보내고, 네 언어가 없는 문구는 고를 수 없다', async (t) => {
  const s = await openHold(t);
  const select = dialog(s).querySelectorAll('select')[0];
  await s.until(() => select.querySelectorAll('option').length === 2, '승인된 문구');
  await s.change(select, 'open-delay');
  await s.click(s.button('멈춤과 공지 보내기'));
  await s.until(() => sent(s).length === 2, '두 명령');
  assert.deepEqual(
    sent(s).map(bodyOf),
    [
      { type: 'ADMISSION_PAUSE', reason: '오픈 전 점검 실패: 저장소 상태(Redis·Kafka·PostgreSQL)', params: { eventId: E } },
      { type: 'LOBBY_BANNER', reason: '오픈 전 점검 실패: 저장소 상태(Redis·Kafka·PostgreSQL)', params: { eventId: E, templateId: 'open-delay' } },
    ],
  );
  const keys = sent(s).map((c) => c.headers['idempotency-key']);
  assert.equal(new Set(keys).size, 2, '명령마다 멱등 키가 다르다');
  await s.until(() => s.text().includes('대기실 공지: 보냈습니다'), '보낸 결과');
});

test('C-T25 공지만 실패하면 까닭을 보이고, 다시 보내면 멈춤은 두 번 보내지 않는다', async (t) => {
  let isDown = true;
  const s = await openHold(t, { [`POST ${COMMANDS}`]: (req) => (isDown && bodyOf(req).type === 'LOBBY_BANNER' ? status(503, 'unavailable')(req) : accepted(req)) });
  const select = dialog(s).querySelectorAll('select')[0];
  await s.until(() => select.querySelectorAll('option').length === 2, '승인된 문구');
  await s.change(select, 'open-delay');
  await s.click(s.button('멈춤과 공지 보내기'));
  await s.until(() => s.text().includes('대기실 공지: 지금은 처리하지 못했습니다'), '실패한 공지');
  assert.match(s.text(), /대기열 들여보내기 멈춤: 보냈습니다/);
  isDown = false;
  await s.click(s.button('못 보낸 것 다시 보내기'));
  await s.until(() => s.text().includes('대기실 공지: 보냈습니다'), '다시 보낸 공지');
  assert.deepEqual(sent(s).map((c) => bodyOf(c).type), ['ADMISSION_PAUSE', 'LOBBY_BANNER', 'LOBBY_BANNER']);
});

test('C-T25 멈춤이 실패하면 공지는 보내지 않는다(멈추지 않았는데 늦어진다고 알리지 않게)', async (t) => {
  const s = await openHold(t, { [`POST ${COMMANDS}`]: status(503, 'unavailable') });
  const select = dialog(s).querySelectorAll('select')[0];
  await s.until(() => select.querySelectorAll('option').length === 2, '승인된 문구');
  await s.change(select, 'open-delay');
  await s.click(s.button('멈춤과 공지 보내기'));
  await s.until(() => s.text().includes('대기열 들여보내기 멈춤: 지금은 처리하지 못했습니다'), '실패한 멈춤');
  assert.deepEqual(sent(s).map((c) => bodyOf(c).type), ['ADMISSION_PAUSE']);
  assert.equal(s.buttons('못 보낸 것 다시 보내기').length, 1);
});

for (const [who, over] of [
  ['열람자', { role: 'viewer' }],
  ['휴대폰', { wide: false }],
]) {
  test(`C-T25 ${who}에는 보내는 단추가 없고 저절로 멈추지 않는다는 안내만 있다`, async (t) => {
    const s = await openPage(t, { url: T30, [`GET /v1/ops/events/${E}/readiness`]: ok(noGo), ...over });
    await s.until(() => s.text().includes('No-Go여도 오픈은 저절로 멈추지 않습니다'), '안내');
    assert.equal(s.buttons('들여보내기 멈춤과 공지 보내기').length, 0);
  });
}

const journey = (name, used, allowed) => ({ journey: name, linked: true, used, allowed, remaining: allowed === null ? null : Math.max(0, allowed - used) });
const budget = (...journeys) => ok({ widgetKey: 'ops-budget.journeys', source: 'prometheus', at: OPENS, eventId: E, journeys });
const guideOf = (s) => s.all((n) => n.getAttribute('aria-labelledby') === 'budget-guide-h')[0];

test('C-T52 허용한 실패를 다 쓴 여정마다 켤 수 있는 모드를 명령 작성 판으로 이어 주고, 켤 것이 없으면 인원 낮추기를 안내한다', async (t) => {
  const s = await openPage(t, { url: `/dashboard?event=${E}&tab=live`, 'GET /v1/ops/widgets/ops-budget.journeys': budget(journey('payment_confirm', 12, 12), journey('hold', 41, 40), journey('queue_entry', 49, 50), journey('seat_status', 0, 0)) });
  await s.until(() => guideOf(s), '안내');
  const text = textOf(guideOf(s));
  assert.match(text, /결제 확정: 허용한 실패 12건을 모두 썼습니다/);
  assert.match(text, /좌석 홀드: 허용한 실패 40건을 모두 썼습니다/);
  assert.doesNotMatch(text, /대기열 진입|좌석 상태 전파/, '남았거나 요청이 없는 여정');
  assert.match(text, /저절로 켜지지 않습니다/);
  assert.deepEqual(guideOf(s).querySelectorAll('a').map((a) => [textOf(a), a.getAttribute('href')]), [
    ['대체 결제사 전환', `/commands?event=${E}&compose=PG_FALLBACK`],
    ['동시 예매 인원 낮추기', `/commands?event=${E}&compose=ADMISSION_TARGET`],
  ]);
});

test('C-T52 자동화를 멈춘 동안에는 안내가 없고, 값을 받지 못했을 때도 다 썼다고 하지 않는다', async (t) => {
  const s = await openPage(t, { url: `/dashboard?event=${E}&tab=live`, 'GET /v1/ops/widgets/ops-budget.journeys': budget(journey('payment_confirm', 12, 12), journey('hold', null, null)) });
  await s.until(() => guideOf(s), '안내');
  const { hostActions } = await import('../../../../shared/model/live-host.ts');
  hostActions.control({ kind: 'emergency-stop', eventId: E });
  await s.until(() => !guideOf(s), '사라진 안내');
});
