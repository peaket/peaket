// SCR-048 판매 승인의 쓰기(S-T41, LCH-080, LCH-090, ADR-0123, ADR-0606): 승인·규모 올리기·판매 중지 요청을 눌러 서버가 받은 것을 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { done, freshQueryClient, held, offline, ok, open, serverOf, status, textOf } from '../../../shared/lib/test-render.mjs';

const LIST = '/v1/ops/sale-reviews';
const COMMANDS = '/v1/ops/commands';
const REAUTH = '/v1/ops/auth/reauthentications';
const event = (id, over = {}) => ({ eventId: id, openAt: '2027-01-10T10:00:00.000Z', startsAt: '2027-02-01T10:00:00.000Z', status: 'SCHEDULED', scale: null, ...over });
const detail = (n, over = {}) => ({ productionId: `prod-${n}`, title: `가짜 공연 ${n}`, status: 'SUBMITTED', submittedAt: '2026-12-20T00:00:00.000Z', promoterId: 'p-1', events: [event(`event-${n}`)], artists: [], ...over });
const approved = (n, over = {}) => detail(n, { status: 'APPROVED', events: [event(`event-${n}-a`, { scale: 'SMALL' }), event(`event-${n}-b`, { scale: 'LARGE' })], ...over });

const reviewServer = (first, routes = {}, second = detail(2)) =>
  serverOf({
    [`GET ${LIST}`]: ok({ items: [first, second].map(({ events, artists, ...item }) => item), nextCursor: null }),
    [`GET ${LIST}/prod-1`]: ok(first),
    [`GET ${LIST}/prod-2`]: ok(second),
    [`POST ${REAUTH}`]: ok({ next: 'DONE', reauthToken: 'reauth-token', factors: ['password', 'totp', 'passkey'], expiresInSeconds: 300 }),
    ...routes,
  });

async function openReviews(t, server, role = 'operator') {
  const { useHostStore } = await import('../../../features/preview-host/model/host.ts');
  useHostStore.getState().setSession({ name: '민호', initial: '민', email: '', role, designations: [] });
  t.after(() => useHostStore.getState().setSession(null));
  const path = '/sale-reviews/prod-1';
  let router;
  const s = await open(t, {
    pathname: path,
    server,
    wide: true,
    screen: async () => {
      const { ConnectedPage } = await import('./ConnectedPage.tsx');
      const element = createElement(ConnectedPage);
      router = createMemoryRouter([{ path: '/sale-reviews', element }, { path: '/sale-reviews/:productionId', element }], { initialEntries: [path] });
      return createElement(QueryClientProvider, { client: await freshQueryClient() }, createElement(RouterProvider, { router }));
    },
  });
  await s.until(() => !s.text().includes('불러오는 중'), '읽기');
  const byId = (id) => s.all((n) => n.id === id)[0];
  return Object.assign(s, {
    byId,
    labelled: (name) => s.all((n) => n.getAttribute('aria-label') === name)[0],
    dialogs: () => s.all((n) => ['dialog', 'alertdialog'].includes(n.getAttribute('role'))),
    inDialog: (name) => s.buttons(name).find((b) => b.closest('[aria-modal="true"]')),
    sent: (path) => s.server.calls.filter((c) => c.method === 'POST' && c.path === path),
    goTo: async (to) => { await router.navigate(to); await s.settle(); },
  });
}
const bodyOf = (call) => JSON.parse(call.body);
const approveButton = (s) => s.buttons('판매 승인').find((b) => !b.closest('[aria-modal="true"]'));

async function passReauth(s) {
  const [password, code] = s.all((n) => n.tag === 'input' && n.closest('[aria-labelledby="reauth-h"]'));
  await s.change(password, 'test-password');
  await s.change(code, '123456');
  await s.click(s.button('확인하고 계속'));
}

test('LCH-080 고른 규모·연결한 아티스트와 공연장·휠체어석 확인이 승인 본문에 실리고, 답을 기다리는 동안 다시 보내지 않는다', async (t) => {
  const first = detail(1, {
    artists: [{ artistId: null, name: '새 밴드' }],
    placeId: null,
    placeName: '새 공연장',
    requestedPlace: true,
    accessibleSeating: { confirmed: true, shortfallReason: null },
  });
  const answer = held(status(204));
  const s = await openReviews(t, reviewServer(first, {
    'GET /v1/ops/artists': ok({ items: [{ artistId: 'artist-9', name: '새 밴드' }], nextCursor: null }),
    'GET /v1/ops/places': ok({ items: [], nextCursor: null }),
    'POST /v1/ops/places': done(201, { placeId: 'place-9' }),
    [`POST ${LIST}/prod-1/approvals`]: answer,
  }));
  assert.equal(approveButton(s).props.disabled, true);
  assert.match(s.described(approveButton(s)), /모든 회차의 규모/);
  await s.check(s.byId('scale-event-1-LARGE'));
  assert.match(s.described(approveButton(s)), /새 이름 아티스트마다/);
  await s.click(s.buttons('찾기')[0]);
  await s.change(s.labelled('새 밴드 연결할 아티스트'), 'artist-9');
  assert.match(s.described(approveButton(s)), /새 공연장 요청은/);
  await s.click(s.buttons('새로 만들기').at(-1));
  assert.equal(s.byId('sr-place-name').value, '새 공연장');
  await s.change(s.byId('sr-place-address'), '가짜로 1');
  await s.change(s.byId('sr-place-region'), '서울');
  await s.change(s.byId('sr-place-reason'), '파트너 요청');
  await s.click(s.button('만들고 연결'));
  assert.ok(s.text().includes("공연장 '새 공연장'을(를) 만들고 연결했습니다."));
  assert.ok(s.text().includes('연결함'));
  await s.check(s.byId('sr-seating-checked'));

  await s.click(approveButton(s));
  assert.ok(textOf(s.dialogs()[0]).includes('새 공연장'));
  await s.click(s.inDialog('판매 승인'));
  await s.click(s.inDialog('승인하는 중…'));
  answer.release();
  await s.until(() => s.text().includes('판매를 승인했습니다'), '승인');
  const sent = s.sent(`${LIST}/prod-1/approvals`);
  assert.equal(sent.length, 1);
  assert.deepEqual(bodyOf(sent[0]), { scales: [{ eventId: 'event-1', scale: 'LARGE' }], placeId: 'place-9', artists: [{ name: '새 밴드', artistId: 'artist-9' }], accessibleSeatingCheck: true });
  assert.deepEqual(s.dialogs(), []);
  assert.deepEqual([s.server.count('GET', LIST), s.server.count('GET', `${LIST}/prod-1`)], [2, 2]);
});

test('ADR-0401 상세를 다시 읽으면 고르던 규모와 휠체어석 확인을 비워, 앞 판을 본 확인으로 승인하지 않는다', async (t) => {
  const s = await openReviews(t, reviewServer(detail(1, { accessibleSeating: { confirmed: true } })));
  await s.check(s.byId('scale-event-1-LARGE'));
  await s.check(s.byId('sr-seating-checked'));
  assert.equal(approveButton(s).props.disabled, false);
  await s.click(s.button('새로 고침'));
  await s.until(() => s.server.count('GET', `${LIST}/prod-1`) === 2 && approveButton(s).props.disabled, '다시 읽기');
  assert.deepEqual([s.byId('scale-event-1-LARGE').props.checked, s.byId('sr-seating-checked').props.checked], [false, false]);
});

test('S-T41 ⑫ 다시 읽지 못한 공연은 승인도 반려도 보내지 않는다', async (t) => {
  const s = await openReviews(t, reviewServer(detail(1)));
  await s.check(s.byId('scale-event-1-LARGE'));
  s.server.routes[`GET ${LIST}/prod-1`] = status(403, 'role-not-allowed');
  await s.click(s.button('새로 고침'));
  await s.until(() => s.described(approveButton(s)).includes('다시 읽지 못했습니다'), '막기');
  await s.click(s.buttons('반려').at(-1));
  await s.change(s.byId('sr-reject-reason'), '서류가 모자랍니다');
  assert.equal(s.inDialog('반려').props.disabled, true);
  assert.deepEqual(s.server.writes(), []);
});

test('S-T41 ⑫ 승인 대기가 아니라는 답(409)이면 창을 닫고 까닭을 알린 뒤 다시 읽고, 권한이 없다는 답(403)이면 화면을 닫는다', async (t) => {
  const s = await openReviews(t, reviewServer(detail(1), { [`POST ${LIST}/prod-1/approvals`]: status(409, 'sale-review-not-submitted') }));
  const approve = async () => {
    await s.check(s.byId('scale-event-1-LARGE'));
    await s.click(approveButton(s));
    await s.click(s.inDialog('판매 승인'));
  };
  await approve();
  await s.until(() => s.server.count('GET', `${LIST}/prod-1`) === 2, '다시 읽기');
  assert.notEqual(s.alerts(), '');
  assert.deepEqual(s.dialogs(), []);
  s.server.routes[`POST ${LIST}/prod-1/approvals`] = status(403, 'role-not-allowed');
  await approve();
  await s.until(() => s.text().includes('메뉴에 없습니다'), '권한 없음');
});

test('LCH-090 규모 올리기는 고른 회차로 1번만 보내고, 답을 듣지 못하면 모른다고 알리고 다시 읽는다', async (t) => {
  const path = '/v1/ops/events/event-1-a/scale-changes';
  const s = await openReviews(t, reviewServer(approved(1), { [`POST ${path}`]: offline }));
  assert.equal(s.buttons('규모 올리기').length, 1, '대형 회차에는 단추가 없다');
  await s.click(s.button('규모 올리기'));
  assert.equal(s.inDialog('규모 올리기').props.disabled, true);
  await s.change(s.byId('sr-raise-scale'), 'MEDIUM');
  await s.change(s.byId('sr-raise-reason'), ' 구독자가 많다 ');
  await s.click(s.inDialog('규모 올리기'));
  await s.until(() => s.text().includes('처리되었는지 알 수 없습니다'), '모름');
  assert.deepEqual(s.sent(path).map(bodyOf), [{ scale: 'MEDIUM', reason: '구독자가 많다' }]);
  assert.equal(s.server.count('GET', `${LIST}/prod-1`), 2);
  assert.equal(s.byId('sr-raise-reason').value, ' 구독자가 많다 ', '쓰던 사유가 남는다');
});

const chosenCodes = (s) => s.all((n) => n.props.name === 'sr-suspend-code' && n.props.checked).map((n) => n.id);
async function askStop(s) {
  await s.click(s.button('판매 중지 요청'));
  assert.deepEqual(chosenCodes(s), ['sr-suspend-code-0']);
  await s.check(s.byId('sr-suspend-code-2'));
  assert.deepEqual(chosenCodes(s), ['sr-suspend-code-2']);
  await s.change(s.byId('sr-suspend-reason'), '사기가 의심된다');
  await s.click(s.button('판매 중지를 요청합니다'));
}

test('LCH-090 ㉣ 판매 중지는 재인증 뒤에만 회차마다 보내고, 도중에 멈추면 못 보낸 회차만 같은 멱등 키와 참조로 잇는다', async (t) => {
  const answers = [done(202, {}), status(503, 'reauth-unavailable'), done(202, {})];
  const s = await openReviews(t, reviewServer(approved(1), { [`POST ${COMMANDS}`]: (req) => answers.shift()(req) }));
  await askStop(s);
  assert.deepEqual(s.server.writes(), [], '재인증 전에는 아무것도 보내지 않는다');
  // 재인증을 그만두었다 다시 눌러도 요청 묶음은 그대로다
  await s.click(s.button('취소'));
  assert.equal(s.byId('sr-suspend-reason').props.disabled, true);
  await s.click(s.button('판매 중지를 요청합니다'));
  await passReauth(s);
  await s.until(() => s.text().includes('이미 1/2건을 보냈습니다'), '도중 멈춤');
  await s.click(s.button('남은 요청 이어서 보내기'));
  await passReauth(s);
  await s.until(() => s.text().includes('판매 중지 요청 2건을 보냈습니다'), '모두 보냄');

  const sent = s.sent(COMMANDS);
  assert.deepEqual(sent.map((c) => bodyOf(c).params.eventId), ['event-1-a', 'event-1-b', 'event-1-b']);
  const keys = sent.map((c) => c.headers['idempotency-key']);
  assert.notEqual(keys[0], keys[1]);
  assert.equal(keys[1], keys[2]);
  assert.equal(new Set(sent.map((c) => bodyOf(c).params.suspensionRef)).size, 1);
  assert.deepEqual([...new Set(sent.map((c) => `${bodyOf(c).type} ${bodyOf(c).params.reasonCode} ${bodyOf(c).reason} ${c.headers['x-reauth-token']}`))], ['SALE_STOP FRAUD_SUSPECTED 사기가 의심된다 reauth-token']);
  assert.deepEqual(s.dialogs(), []);
});

test('LCH-090 ㉣ 보낸 판매 중지 요청은 다른 공연에 다녀와도 기억해 같은 요청을 다시 보내지 못한다', async (t) => {
  const s = await openReviews(t, reviewServer(approved(1), { [`POST ${COMMANDS}`]: done(202, {}) }));
  await askStop(s);
  await passReauth(s);
  await s.until(() => s.text().includes('요청 2건을 보냈습니다'), '보냄');
  await s.goTo('/sale-reviews/prod-2');
  await s.goTo('/sale-reviews/prod-1');
  await s.until(() => s.buttons('판매 중지 요청').length === 1, '돌아오기');
  assert.equal(s.button('판매 중지 요청').props.disabled, true);
  assert.ok(s.text().includes('판매 중지 승인을 기다립니다'));
});

test('LCH-090 ㉣ 상태가 바뀌었다는 답(409)이면 요청 묶음을 버리고 창을 닫은 뒤 다시 읽는다', async (t) => {
  const s = await openReviews(t, reviewServer(approved(1), { [`POST ${COMMANDS}`]: status(409, 'state-conflict') }));
  await askStop(s);
  await passReauth(s);
  await s.until(() => s.server.count('GET', `${LIST}/prod-1`) === 2, '다시 읽기');
  assert.deepEqual(s.dialogs(), []);
  assert.equal(s.sent(COMMANDS).length, 1);
  assert.notEqual(s.alerts(), '');
});

test('S-T41 ⑫ 승인을 보내는 도중 다른 공연을 열면 답이 올 때까지 그 공연도 정하지 못하고, 늦은 답이 그 공연의 고른 값을 지우지 않는다', async (t) => {
  const answer = held(status(204));
  const s = await openReviews(t, reviewServer(detail(1), { [`POST ${LIST}/prod-1/approvals`]: answer }));
  await s.check(s.byId('scale-event-1-LARGE'));
  await s.click(approveButton(s));
  await s.click(s.inDialog('판매 승인'));
  await s.goTo('/sale-reviews/prod-2');
  await s.until(() => s.byId('scale-event-2-SMALL'), '둘째 공연');
  await s.check(s.byId('scale-event-2-SMALL'));
  assert.equal(approveButton(s).props.disabled, true);
  answer.release();
  await s.until(() => s.text().includes('판매를 승인했습니다'), '늦은 답');
  assert.equal(s.byId('scale-event-2-SMALL').props.checked, true);
  assert.equal(approveButton(s).props.disabled, false);
  assert.deepEqual(s.server.writes(), [`POST ${LIST}/prod-1/approvals`]);
  assert.equal(s.server.count('GET', `${LIST}/prod-2`), 1);
});

test('ADR-0606 다른 공연을 열면 앞 공연에 연 창과 쓰던 반려 사유가 따라오지 않는다', async (t) => {
  const s = await openReviews(t, reviewServer(detail(1)));
  await s.click(s.buttons('반려').at(-1));
  await s.change(s.byId('sr-reject-reason'), '앞 공연의 사유');
  await s.goTo('/sale-reviews/prod-2');
  await s.until(() => s.byId('scale-event-2-SMALL'), '둘째 공연');
  assert.deepEqual(s.dialogs(), []);
  await s.click(s.buttons('반려').at(-1));
  assert.equal(s.byId('sr-reject-reason').value, '');
});

test('S-T41 ⑫ viewer에게는 승인·반려 단추가 없고 판매 중지 요청이 꺼져 있다', async (t) => {
  const s = await openReviews(t, reviewServer(approved(1)), 'viewer');
  assert.equal(approveButton(s), undefined);
  assert.equal(s.button('판매 중지 요청').props.disabled, true);
  assert.equal(s.button('규모 올리기').props.disabled, true);
});

test('LCH-090 ㉣ 한 공연에 보낸 판매 중지 요청은 다른 공연에서 승인 대기로 보이지 않고, 둘 다 보내도 각각 기억한다', async (t) => {
  const s = await openReviews(t, reviewServer(approved(1), { [`POST ${COMMANDS}`]: done(202, {}) }, approved(2)));
  const stopSale = async () => {
    await askStop(s);
    await passReauth(s);
    await s.until(() => s.text().includes('요청 2건을 보냈습니다'), '보냄');
  };
  const show = async (n) => {
    await s.goTo(`/sale-reviews/prod-${n}`);
    await s.until(() => s.byId(`sr-panel`) && s.all((x) => x.tag === 'h3' && textOf(x) === `가짜 공연 ${n}`).length === 1, `공연 ${n}`);
  };
  await stopSale();
  await show(2);
  assert.equal(s.button('판매 중지 요청').props.disabled, false, '보내지 않은 공연의 판매를 멈추지 못한다');
  assert.ok(!s.text().includes('판매 중지 승인을 기다립니다'));
  await stopSale();
  for (const n of [1, 2]) {
    await show(n);
    assert.equal(s.button('판매 중지 요청').props.disabled, true);
  }
});

test('LCH-080 공연장 만들기의 답을 기다리는 동안 다시 눌러도 한 번만 보낸다', async (t) => {
  const answer = held(done(201, { placeId: 'place-9' }));
  const s = await openReviews(t, reviewServer(detail(1, { placeId: null, placeName: '새 공연장', requestedPlace: true }), {
    'GET /v1/ops/places': ok({ items: [], nextCursor: null }),
    'POST /v1/ops/places': answer,
  }));
  await s.click(s.buttons('새로 만들기').at(-1));
  for (const [id, value] of [['address', '가짜로 1'], ['region', '서울'], ['reason', '파트너 요청']]) await s.change(s.byId(`sr-place-${id}`), value);
  await s.click(s.button('만들고 연결'));
  await s.click(s.button('만들고 연결'));
  answer.release();
  await s.until(() => s.text().includes('만들고 연결했습니다'), '만듦');
  assert.equal(s.sent('/v1/ops/places').length, 1);
});
