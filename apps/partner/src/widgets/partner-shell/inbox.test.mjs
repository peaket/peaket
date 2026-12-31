// 파트너 콘솔의 알림함(ADR-0509, ADR-0505, d5 §3.2·§9.1, SCR-062). 계획 FEAT-partner-inbox-2026-12-22 PI-12~PI-16, 정산·회차 취소 판정은 FEAT-partner-inbox-settle-2026-12-22 PS-13·PS-14(ADR-0517), 긴급 공지는 FEAT-partner-urgent-notice-2026-12-22 UN-15(ADR-0518). 팝업은 urgent-notice.test.mjs가 본다.
// 콘솔을 실제로 열어 누르고, 서버에 간 요청·이동·보이는 글을 본다. 시안(?state=)의 알림함은 preview-shell.test.mjs가 본다(PI-17).
// 서버 대역의 답은 docs/api/openapi.yaml의 네 경로와 core-svc의 오류 꼴(처리기의 404 notification-not-found, 예상 못한 오류의 about:blank)을 따른다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flat, held, nameOf, offline, ok, status, textOf } from '../../shared/lib/render.test.harness.mjs';
import { bellKnowsNothing, consoleServer, everyFrame, inboxBadge, inboxButton, inboxPanel, MOCK_WORDS, NOTICES, openConsole, openInbox, READ_ALL, SESSION, sessionOf, TOUCHED_KEY, UNREAD } from '../../shared/lib/render.test.console.mjs';

// 실행 환경의 시간대에 기대 날짜·시각을 그리면 드러나게, UTC보다 늦은 곳에 고정한다(KST PC에서 우연히 맞는 일을 막는다)
process.env.TZ = 'America/New_York';

const EMPTY = '아직 알림이 없습니다';
/** 이제 모이는 종류를 모이지 않는다고 하던 옛 안내(PS-14, UN-15) */
const NOT_HERE = /모이지 않습니다|정산·회차 취소/;
const UNREAD_MARK = '읽지 않음';
const REFRESH = 'POST /v1/partner/auth/access-tokens';
const LIST_PATH = '/v1/partner/notifications';
const COUNT_PATH = '/v1/partner/notification-unread-count';
const PRODUCTION = '0b8f1f2e-4a1d-4c1e-9b5a-000000000001';
const ENDPOINT = '0b8f1f2e-4a1d-4c1e-9b5a-0000000000e1';
const words = (node) => textOf(node).replace(/\s+/g, ' ').trim();
const idOf = (n) => `7a1d0000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const noticeOf = (n, over = {}) => ({ notificationId: idOf(n), kind: 'PAYOUT_POSTPONED', vars: { payoutDate: '2026-12-24' }, targetId: null, createdAt: '2026-12-21T15:30:00.000Z', readAt: null, ...over });
const approved = (n, title, over = {}) => noticeOf(n, { kind: 'SALE_REVIEW_APPROVED', vars: { productionTitle: title, reapproval: false }, targetId: PRODUCTION, ...over });
const readOf = (n) => `POST ${LIST_PATH}/${idOf(n)}/read`;

/** 읽음을 기억하는 서버. 배지를 스스로 줄이든 다시 묻든 같은 수를 본다 */
function inboxServer(items, routes = {}) {
  const rows = items.map((i) => ({ ...i }));
  const mark = (pick) => () => {
    for (const r of rows.filter(pick)) r.readAt ??= '2026-12-22T02:00:00.000Z';
    return status(204)();
  };
  const reads = Object.fromEntries(rows.map((r) => [`POST ${LIST_PATH}/${r.notificationId}/read`, mark((x) => x === r)]));
  const count = () => rows.filter((r) => r.readAt === null).length;
  return consoleServer({
    [UNREAD]: () => ok({ count: Math.min(count(), 100), capped: count() >= 100 })(),
    [NOTICES]: () => ok({ items: rows, nextCursor: null })(),
    [READ_ALL]: mark(() => true),
    ...reads,
    ...routes,
  });
}
const badgeIs = (s, want) => s.until(() => inboxBadge(s) === want, `배지 '${want}'`);
const panelHas = (s, word) => s.until(() => textOf(inboxPanel(s)).includes(word), `알림함에 '${word}'`);
/** 그 글이 든 알림의 누를 자리(링크나 버튼, 없으면 글 자체) */
function itemWith(s, word) {
  const hit = flat(inboxPanel(s)).filter((n) => textOf(n).includes(word)).at(-1);
  assert.ok(hit, `알림함에 '${word}'가 없다: ${words(inboxPanel(s))}`);
  return hit.closest('a') ?? hit.closest('button') ?? hit;
}
/** 누르고 간 곳. 링크든 라우터든 문서 이동이든 구현이 고른다. 가지 않으면 null */
async function follow(s, node) {
  const before = s.moves.length;
  const link = await s.click(node);
  return link ?? s.moves.slice(before).at(-1)?.replace(/^router:/, '') ?? null;
}
const panelButton = (s, name) => s.buttons(name).find((b) => inboxPanel(s).contains(b));
const press = async (s, name) => {
  const b = panelButton(s, name);
  assert.ok(b, `알림함에 [${name}]이 없다: ${words(inboxPanel(s))}`);
  return s.click(b);
};
const noFalseWords = (s) => {
  for (const [i, frame] of everyFrame(s).entries()) for (const word of [...MOCK_WORDS, '0건', '모두 읽었', '알림이 없']) assert.ok(!frame.text.includes(word), `${i}번째 그림에 '${word}'이(가) 보인다`);
};

/* ---------- PI-12 배지 ---------- */

for (const [n, answer, badge] of [['①', { count: 3, capped: false }, '3'], ['②', { count: 99, capped: false }, '99'], ['③', { count: 100, capped: true }, '99+']]) {
  test(`PI-12 ${n} 읽지 않은 수가 ${answer.count}이면 위 바의 알림함 버튼 배지가 '${badge}'이고 버튼 이름에도 그 수가 있다`, async (t) => {
    const s = await openConsole(t, { server: consoleServer({ [UNREAD]: ok(answer) }) });
    await badgeIs(s, badge);
    assert.ok(nameOf(inboxButton(s)).includes(badge.replace('+', '')), nameOf(inboxButton(s)));
    // 100 이상은 세지 않은 수다. 100건이라고 말하지 않는다
    assert.ok(!nameOf(inboxButton(s)).includes('100'));
  });
}

test('PI-12 ④ 읽지 않은 알림이 0이면 버튼만 있고 배지가 없다', async (t) => {
  const s = await openConsole(t, { server: consoleServer() });
  await s.until(() => s.server.count('GET', COUNT_PATH) === 1, '수 묻기');
  await s.settle();
  assert.equal(inboxBadge(s), '');
  assert.doesNotMatch(nameOf(inboxButton(s)), /\d/);
});

for (const [n, what, answer] of [['⑤', '500', status(500)], ['⑥', '503', status(503)]]) {
  test(`PI-12 ${n} 수를 읽지 못하면(${what}) 배지 없이 버튼만 보이고 0건이라고 말하지 않는다`, async (t) => {
    const s = await openConsole(t, { server: consoleServer({ [UNREAD]: answer, [NOTICES]: ok({ items: [approved(1, '봄 연극')], nextCursor: 'bmV4dA' }) }) });
    await s.until(() => s.server.count('GET', COUNT_PATH) >= 1, '수 묻기');
    await s.settle();
    assert.equal(inboxBadge(s), '');
    // 수를 모르는 채로 열어도 모두 읽었다거나 0건이라고 하지 않는다
    await openInbox(s);
    await panelHas(s, '봄 연극');
    noFalseWords(s);
    bellKnowsNothing(s);
  });
}

test('PI-12 ⑦ 수를 읽는 동안에도 버튼이 있고, 시안의 3건도 0건도 보이지 않으며, 답이 오면 그 수가 된다', async (t) => {
  const answer = held(ok({ count: 7, capped: false }));
  const s = await openConsole(t, { server: consoleServer({ [UNREAD]: answer }) });
  await s.until(() => s.server.count('GET', COUNT_PATH) === 1, '수 묻기');
  assert.equal(inboxBadge(s), '');
  noFalseWords(s);
  bellKnowsNothing(s);
  answer.release();
  await badgeIs(s, '7');
});

/* ---------- PI-13 목록 ---------- */

/** 읽는 중이라는 표시: '불러오는 중' 글, 글이 있는 role=status, aria-busy 가운데 보이는 것 */
function busySigns(s) {
  const all = [inboxPanel(s), ...flat(inboxPanel(s))];
  return [
    ...(words(inboxPanel(s)).includes('불러오는 중') ? ['글'] : []),
    ...(all.some((n) => n.getAttribute('aria-busy') === 'true') ? ['aria-busy'] : []),
    ...all.filter((n) => n.getAttribute('role') === 'status' && words(n) !== '').map((n) => `status:${words(n)}`),
  ];
}

test('PI-13 ① UN-15 알림함을 열 때 목록을 읽고, 읽는 동안 빈 목록이라고도 실패라고도 하지 않으며, 온 차례대로 보인다', async (t) => {
  const answer = held(ok({ items: [approved(2, '봄 연극'), approved(1, '여름 페스티벌', { readAt: '2026-12-22T00:00:00.000Z' })], nextCursor: null }));
  const s = await openConsole(t, { server: consoleServer({ [UNREAD]: ok({ count: 1, capped: false }), [NOTICES]: answer }) });
  await badgeIs(s, '1');
  assert.equal(s.server.count('GET', LIST_PATH), 0, '열기 전에 목록을 읽었다');
  await openInbox(s);
  await s.until(() => s.server.count('GET', LIST_PATH) === 1, '목록 읽기');
  const loading = words(inboxPanel(s));
  assert.ok(!loading.includes(EMPTY) && !panelButton(s, '다시 시도'), loading);
  const busy = busySigns(s);
  assert.ok(busy.length > 0, `읽는 중이라는 표시가 없다: ${loading}`);
  noFalseWords(s);
  answer.release();
  await panelHas(s, '봄 연극');
  assert.deepEqual(busySigns(s).filter((sign) => busy.includes(sign)), [], '다 읽었는데 읽는 중 표시가 남았다');
  const text = words(inboxPanel(s));
  assert.ok(text.indexOf('봄 연극') < text.indexOf('여름 페스티벌'), text);
  assert.doesNotMatch(text, NOT_HERE);
  assert.ok(!panelButton(s, '더 보기'), '다음 쪽이 없는데 [더 보기]가 있다');
  // 읽지 않은 것에만 표시가 있다
  assert.ok(textOf(itemWith(s, '봄 연극')).includes(UNREAD_MARK));
  assert.ok(!textOf(itemWith(s, '여름 페스티벌')).includes(UNREAD_MARK));
});

test(`PI-13 ② UN-15 알림이 없으면 "${EMPTY}"라고 하고, 모이지 않는 종류가 있다는 옛 안내는 없다`, async (t) => {
  const s = await openConsole(t, { server: consoleServer() });
  await openInbox(s);
  await panelHas(s, EMPTY);
  assert.doesNotMatch(words(inboxPanel(s)), NOT_HERE);
  assert.ok(!panelButton(s, '다시 시도'));
});

test('PI-13 ③ UN-15 목록을 읽지 못하면 빈 목록이라고 하지 않고 [다시 시도]를 보이며, 누르면 다시 읽는다', async (t) => {
  const s = await openConsole(t, { server: consoleServer({ [NOTICES]: status(500) }) });
  await openInbox(s);
  await s.until(() => panelButton(s, '다시 시도'), '[다시 시도]');
  assert.ok(!words(inboxPanel(s)).includes(EMPTY));
  assert.doesNotMatch(words(inboxPanel(s)), NOT_HERE);
  assert.deepEqual(busySigns(s).filter((sign) => sign === '글' || sign === 'aria-busy'), [], '실패했는데 읽는 중이라고 한다');
  s.server.routes[NOTICES] = ok({ items: [approved(1, '봄 연극')], nextCursor: null });
  await press(s, '다시 시도');
  await panelHas(s, '봄 연극');
  assert.ok(!panelButton(s, '다시 시도'));
});

test('PI-13 ④ 다음 쪽이 있으면 [더 보기]가 받은 커서로 이어 읽고, 실패해도 읽은 알림이 남아 다시 할 수 있다', async (t) => {
  const cursor = 'b3BhcXVl+/=';
  let fail = true;
  const pages = (req) => {
    const asked = new URLSearchParams(req.query).get('cursor');
    if (asked === null) return ok({ items: [approved(1, '봄 연극')], nextCursor: cursor })();
    assert.equal(asked, cursor);
    return fail ? status(500)() : ok({ items: [approved(2, '여름 페스티벌')], nextCursor: null })();
  };
  const s = await openConsole(t, { server: consoleServer({ [NOTICES]: pages }) });
  await openInbox(s);
  await panelHas(s, '봄 연극');
  await press(s, '더 보기');
  await s.until(() => s.server.count('GET', LIST_PATH) === 2, '다음 쪽 읽기');
  await s.settle();
  assert.ok(words(inboxPanel(s)).includes('봄 연극'), '다음 쪽이 실패하자 읽은 알림이 사라졌다');
  fail = false;
  await press(s, /^(더 보기|다시 시도)$/);
  await panelHas(s, '여름 페스티벌');
  assert.ok(words(inboxPanel(s)).includes('봄 연극'));
  assert.ok(!panelButton(s, '더 보기'));
});

test('PI-13 ⑤ 닫았다가 다시 열면 목록을 새로 읽는다', async (t) => {
  const s = await openConsole(t, { server: consoleServer({ [NOTICES]: ok({ items: [approved(1, '봄 연극')], nextCursor: null }) }) });
  await openInbox(s);
  await panelHas(s, '봄 연극');
  await s.click(inboxButton(s));
  assert.equal(s.all((n) => n.getAttribute('aria-label') === '알림함' && n.getAttribute('role') === 'dialog').length, 0, '닫히지 않았다');
  s.server.routes[NOTICES] = ok({ items: [approved(2, '여름 페스티벌'), approved(1, '봄 연극')], nextCursor: null });
  await openInbox(s);
  await panelHas(s, '여름 페스티벌');
  assert.equal(s.server.count('GET', LIST_PATH), 2);
});

/* ---------- PI-14 글과 가는 곳, PI-15 읽음과 이동 ---------- */

const KINDS = [
  { n: '①', kind: 'SALE_REVIEW_APPROVED', vars: { productionTitle: '봄 연극', reapproval: false }, targetId: PRODUCTION, title: '판매가 승인되었습니다', also: ['봄 연극'], to: `/events/${PRODUCTION}` },
  { n: '②', kind: 'SALE_REVIEW_APPROVED', vars: { productionTitle: '봄 연극', reapproval: true }, targetId: PRODUCTION, title: '변경한 내용이 승인되었습니다', also: ['봄 연극'], to: `/events/${PRODUCTION}` },
  { n: '③', kind: 'SALE_REVIEW_REJECTED', vars: { productionTitle: '봄 연극', reason: '신고번호 누락', reapproval: false }, targetId: PRODUCTION, title: '판매 승인이 반려되었습니다', also: ['봄 연극', '신고번호 누락'], to: `/events/${PRODUCTION}/sale-review` },
  { n: '④', kind: 'SALE_REVIEW_REJECTED', vars: { productionTitle: '봄 연극', reason: '포스터 교체', reapproval: true }, targetId: PRODUCTION, title: '변경 승인이 반려되었습니다', also: ['봄 연극', '포스터 교체'], to: `/events/${PRODUCTION}/sale-review` },
  { n: '⑤', kind: 'SELLER_CHANGE_DECIDED', vars: { result: 'APPROVED' }, targetId: null, title: '판매자 정보 변경이 반영되었습니다', to: '/settings/seller' },
  { n: '⑥', kind: 'SELLER_CHANGE_DECIDED', vars: { result: 'REJECTED' }, targetId: null, title: '판매자 정보 변경이 반려되었습니다', to: '/settings/seller' },
  { n: '⑦', kind: 'WEBHOOK_DELIVERY_FAILED', vars: { date: '2026-12-22' }, targetId: ENDPOINT, title: '웹훅을 받지 못한 건이 있습니다', also: ['12월 22일(화)'], to: '/settings/webhooks' },
  { n: '⑧', kind: 'WEBHOOK_DISABLED', vars: {}, targetId: ENDPOINT, title: '계속 실패해 웹훅 보내기를 멈췄습니다', to: '/settings/webhooks' },
  { n: '⑨', kind: 'PAYOUT_POSTPONED', vars: { payoutDate: '2026-12-24' }, targetId: null, title: '정산 지급일이 바뀌었습니다', also: ['12월 24일(목)'], to: '/settings/payout' },
  { n: '⑫', kind: 'PAYOUT_POSTPONED', vars: { payoutDate: '2027-01-05' }, targetId: null, title: '정산 지급일이 바뀌었습니다', also: ['1월 5일(화)'], to: '/settings/payout' },
  { n: '⑬', kind: 'PRODUCTION_IMAGE_TAKEN_DOWN', vars: { productionTitle: '봄 연극', imageKind: 'POSTER', basis: 'RIGHTS', reason: '사진 사용 허락 없음' }, targetId: PRODUCTION, title: '운영팀이 포스터를 내렸습니다', also: ['봄 연극', '권리 침해', '사진 사용 허락 없음'], to: `/events/${PRODUCTION}` },
  { n: '⑭', kind: 'PRODUCTION_IMAGE_RESTORED', vars: { productionTitle: '봄 연극', imageKind: 'DETAIL', basis: 'POLICY', reason: '다시 확인함' }, targetId: PRODUCTION, title: '상세 이미지가 다시 공개되었습니다', also: ['봄 연극', '다시 확인함'], to: `/events/${PRODUCTION}` },
  { n: 'N-T52 ⑦', kind: 'PAYOUT_ACCOUNT_CHANGED', vars: { changedAt: '2026-12-21T15:30:00.000Z', holdUntil: '2026-12-28T15:30:00.000Z' }, targetId: null, title: '정산 계좌가 바뀌었습니다', also: ['직접 바꾸지 않았다면', '12/29'], to: '/settings/payout' },
  { n: 'N-T52 ⑪', kind: 'PAYOUT_ACCOUNT_CHANGED', vars: { changedAt: '2026-12-21T15:30:00.000Z', holdUntil: '2026-12-21T15:30:00.000Z' }, targetId: null, title: '정산 계좌가 등록되었습니다', also: ['직접 등록하지 않았다면'], to: '/settings/payout' },
  { n: 'N-T52 ⑧', kind: 'PAYOUT_HELD', vars: { statementKind: 'PRODUCT', periodStart: '2026-12-14', periodEnd: '2026-12-20', reason: 'KYC' }, targetId: null, title: '정산금 지급을 보류했습니다', also: ['판매자 확인이 필요합니다', '12월 14일(월)~12월 20일(일)'], to: '/settings/payout' },
  { n: 'N-T52 ⑨', kind: 'PAYOUT_FAILED', vars: { statementKind: 'PRODUCT', periodStart: '2026-12-14', periodEnd: '2026-12-20' }, targetId: null, title: '정산금을 보내지 못했습니다', to: '/products?tab=settle' },
  { n: 'N-T52 ⑩', kind: 'MERCH_RETURN_REQUESTED', vars: { orderNumber: 'M261221000001' }, targetId: '0b8f1f2e-4a1d-4c1e-9b5a-0000000000e1', title: '반품 요청이 들어왔습니다', also: ['M261221000001'], to: '/products/orders' },
  { n: '⑮ BX-T17 ⑩', kind: 'BOX_OFFICE_UNSETTLED', vars: { productionTitle: '겨울 콘서트', eventId: ENDPOINT, startsAt: '2026-12-31T10:00:00.000Z' }, targetId: PRODUCTION, title: '매표소에 끝나지 않은 판매가 있습니다', also: ['겨울 콘서트', 'PEAKET이 결제사에 확인해 마무리합니다'], to: `/events/${PRODUCTION}/staff?round=${ENDPOINT}` },
  { n: 'S-T62 ⑨', kind: 'EVENT_OPEN_DELAYED', vars: { productionTitle: '겨울 콘서트', startsAt: '2027-01-31T10:00:00.000Z', fromOpenAt: '2026-12-31T11:00:00.000Z', openAt: '2026-12-31T11:30:00.000Z', reason: '결제사 장애' }, targetId: PRODUCTION, title: '예매 오픈이 미뤄졌습니다', also: ['겨울 콘서트', '20:30', '결제사 장애'], to: `/events/${PRODUCTION}` },
  { n: 'XO-T3 ⑤', kind: 'EXTRA_OPEN_CANCELLED', vars: { productionTitle: '겨울 콘서트', eventId: ENDPOINT, startsAt: '2027-01-31T10:00:00.000Z', openAt: '2027-01-02T11:00:00.000Z', reason: '결제사 점검' }, targetId: PRODUCTION, title: 'PEAKET이 추가 오픈을 취소했습니다', also: ['겨울 콘서트', '20:00', '결제사 점검', '풀 시각을 지워 주세요'], to: `/events/${PRODUCTION}/reserved-seats?round=${ENDPOINT}` },
  { n: 'XO-T3 ⑥ 회차가 없는 옛 알림', kind: 'EXTRA_OPEN_CANCELLED', vars: { productionTitle: '겨울 콘서트', startsAt: '2027-01-31T10:00:00.000Z', openAt: '2027-01-02T11:00:00.000Z', reason: '결제사 점검' }, targetId: PRODUCTION, title: 'PEAKET이 추가 오픈을 취소했습니다', also: ['겨울 콘서트', '20:00', '결제사 점검', '풀 시각을 지워 주세요'], to: `/events/${PRODUCTION}/reserved-seats` },
];
for (const { n, kind, vars, targetId, title, also = [], to } of KINDS) {
  test(`PI-14 ${n} PI-15 ${kind}은 "${title}"로 보이고, 누르면 읽음을 보내고 ${to}로 간다`, async (t) => {
    const s = await openConsole(t, { server: inboxServer([noticeOf(1, { kind, vars, targetId })]) });
    await openInbox(s);
    await panelHas(s, title);
    const text = words(inboxPanel(s));
    // 만든 시각 15:30Z는 KST로 다음 날 00:30이다
    for (const word of [...also, '12/22', '00:30']) assert.ok(text.includes(word), `'${word}'이(가) 없다: ${text}`);
    // 날짜는 값 그대로도, 0을 채운 꼴로도 보이지 않는다
    assert.doesNotMatch(text, /\d{4}-\d{2}-\d{2}|\b0\d(월|일)/);
    assert.equal(await follow(s, itemWith(s, title)), to);
    await s.until(() => s.server.writes().length > 0, '읽음 보내기');
    assert.deepEqual(s.server.writes(), [readOf(1)]);
  });
}

/* ---------- PS-13 정산과 회차 취소 판정 ---------- */

const EVENT_ID = '0b8f1f2e-4a1d-4c1e-9b5a-0000000000f1';
/** KST로는 다음 날인 2027-02-25(목) 01:00 */
const ROUND = { productionTitle: '봄 연극', eventId: EVENT_ID, startsAt: '2027-02-24T16:00:00.000Z' };
const ROUND_TEXT = [/봄 연극/, /2(월 |\/)25일?\(목\)/, /01:00/];
const WEEK = { statementKind: 'PRODUCT', periodStart: '2026-12-14', periodEnd: '2026-12-20' };
const WEEK_TEXT = [/12월 14일\(월\)/, /12월 20일\(일\)/];
const SETTLEMENT = `/events/${PRODUCTION}/settlement?round=${EVENT_ID}`;
const PRODUCTS = '/products?tab=settle';
/** 회차 취소 화면이 그 회차를 고른 채 열린다(PS-17) */
const CANCELLATION = `/events/${PRODUCTION}/cancellation?round=${EVENT_ID}`;
const DECIDED = 'EVENT_CANCELLATION_DECIDED';
const SETTLE_KINDS = [
  { n: '①', kind: 'SETTLEMENT_NOTIFIED', vars: { statementKind: 'EVENT', reason: 'FIRST', ...ROUND }, title: '정산서가 나왔습니다', also: ROUND_TEXT, to: SETTLEMENT },
  { n: '②', kind: 'SETTLEMENT_NOTIFIED', vars: { statementKind: 'EVENT', reason: 'REVISED', ...ROUND }, title: '정산서가 정정되었습니다', also: ROUND_TEXT, to: SETTLEMENT },
  { n: '③', kind: 'SETTLEMENT_NOTIFIED', vars: { statementKind: 'EVENT', reason: 'DISPUTE_DISMISSED', ...ROUND }, title: '정산 이의가 받아들여지지 않았습니다', also: ROUND_TEXT, to: SETTLEMENT },
  { n: '④', kind: 'SETTLEMENT_NOTIFIED', vars: { reason: 'FIRST', ...WEEK }, targetId: null, title: '정산서가 나왔습니다', also: WEEK_TEXT, to: PRODUCTS },
  { n: '⑤', kind: 'PAYOUT_COMPLETED', vars: { statementKind: 'EVENT', ...ROUND }, title: '정산금이 지급되었습니다', also: ROUND_TEXT, to: SETTLEMENT },
  { n: '⑥', kind: 'PAYOUT_COMPLETED', vars: WEEK, targetId: null, title: '정산금이 지급되었습니다', also: WEEK_TEXT, to: PRODUCTS },
  { n: '⑦', kind: DECIDED, vars: { requestKind: 'CANCEL', result: 'CONFIRMED', ...ROUND }, title: '회차 취소가 확정되었습니다', also: ROUND_TEXT, to: CANCELLATION },
  // 연기가 확정되면 회차의 시각도 새 시각으로 바뀌어 온다. 새 시작 2027-03-06(토) 00:00 KST가 보이면 된다
  { n: '⑧', kind: DECIDED, vars: { requestKind: 'POSTPONE', result: 'CONFIRMED', ...ROUND, startsAt: '2027-03-05T15:00:00.000Z', newStartsAt: '2027-03-05T15:00:00.000Z' }, title: '회차 연기가 확정되었습니다', also: [/봄 연극/, /3(월 |\/)6일?\(토\)/, /00:00/], to: CANCELLATION },
  { n: '⑨', kind: DECIDED, vars: { requestKind: 'CANCEL', result: 'REJECTED', reason: '증빙이 모자랍니다', ...ROUND }, title: '회차 취소 요청이 반려되었습니다', also: [...ROUND_TEXT, /증빙이 모자랍니다/], to: CANCELLATION },
  { n: '⑩', kind: DECIDED, vars: { requestKind: 'POSTPONE', result: 'REJECTED', reason: '대관이 확정되지 않았습니다', ...ROUND }, title: '회차 연기 요청이 반려되었습니다', also: [...ROUND_TEXT, /대관이 확정되지 않았습니다/], to: CANCELLATION },
];
for (const { n, kind, vars, targetId = PRODUCTION, title, also, to } of SETTLE_KINDS) {
  test(`PS-13 ${n} ${kind}은 "${title}"로 보이고, 누르면 읽음을 보내고 ${to}로 간다`, async (t) => {
    const s = await openConsole(t, { server: inboxServer([noticeOf(1, { kind, vars, targetId })]) });
    await openInbox(s);
    await panelHas(s, title);
    const text = words(inboxPanel(s));
    for (const word of [...also, /12\/22/, /00:30/]) assert.match(text, word);
    // 값 그대로의 날짜·0을 채운 날짜·코드 값은 보이지 않는다
    assert.doesNotMatch(text, /\d{4}-\d{2}-\d{2}|\b0\d(월|일)|FIRST|REVISED|DISMISSED|CONFIRMED|REJECTED|POSTPONE|CANCEL|PRODUCT|undefined|null|—/);
    assert.ok(!text.includes(EVENT_ID), text);
    assert.equal(await follow(s, itemWith(s, title)), to);
    await s.until(() => s.server.writes().length > 0, '읽음 보내기');
    assert.deepEqual(s.server.writes(), [readOf(1)]);
  });
}

for (const [n, what, startsAt] of [['⑫', '회차 시각이 이미 새 시각이어도 한 번만 보인다', '2027-03-05T15:00:00.000Z'], ['⑬', '회차 시각이 아직 옛 시각이어도(반영이 늦음) 옛 시각은 보이지 않는다', ROUND.startsAt]]) {
  test(`PS-13 ${n} 연기 확정은 새 시작만 보인다: ${what}`, async (t) => {
    const vars = { requestKind: 'POSTPONE', result: 'CONFIRMED', ...ROUND, startsAt, newStartsAt: '2027-03-05T15:00:00.000Z' };
    const s = await openConsole(t, { server: inboxServer([noticeOf(1, { kind: DECIDED, vars, targetId: PRODUCTION })]) });
    await openInbox(s);
    await panelHas(s, '회차 연기가 확정되었습니다');
    const text = words(inboxPanel(s));
    assert.equal(text.match(/00:00/g)?.length, 1, text);
    assert.equal(text.match(/3(월 |\/)6일?\(토\)/g)?.length, 1, text);
    assert.doesNotMatch(text, /2(월 |\/)25|01:00/);
  });
}

test('PS-13 ⑪ 회차 취소 반려 사유와 공연 이름의 태그는 해석하지 않고 글자 그대로 보인다 [ASVS v5.0.0-1.2.1]', async (t) => {
  const reason = '<img src=x onerror=alert(1)>&amp;<b>굵게</b>';
  const s = await openConsole(t, { server: inboxServer([noticeOf(1, { kind: DECIDED, vars: { requestKind: 'CANCEL', result: 'REJECTED', ...ROUND, productionTitle: '<i>봄</i>', reason }, targetId: PRODUCTION })]) });
  await openInbox(s);
  await panelHas(s, reason);
  assert.ok(textOf(inboxPanel(s)).includes('<i>봄</i>'));
  assert.deepEqual(flat(inboxPanel(s)).filter((x) => x.tag === 'img' || x.props.dangerouslySetInnerHTML !== undefined).map((x) => x.tag), []);
});

/* ---------- UN-15 긴급 공지 ---------- */

for (const [n, phase, prefix] of [['①', 'OCCURRED', '[발생]'], ['②', 'ONGOING', '[진행]'], ['③', 'RESOLVED', '[해결]']]) {
  test(`UN-15 ${n} 긴급 공지는 "${prefix} 제목"과 본문·시각으로 보이고, 누르면 읽음만 되고 다른 화면으로 가지 않는다`, async (t) => {
    // 이메일로만 보낸 공지라 팝업이 가리지 않는다
    const vars = { phase, title: '결제 지연', body: '첫 줄입니다.\n둘째 줄입니다.', popup: false, email: true };
    const s = await openConsole(t, { server: inboxServer([noticeOf(1, { kind: 'URGENT_NOTICE', vars }), approved(2, '봄 연극')]) });
    await badgeIs(s, '2');
    await openInbox(s);
    await panelHas(s, `${prefix} 결제 지연`);
    const text = words(inboxPanel(s));
    for (const word of ['첫 줄입니다.', '둘째 줄입니다.', '12/22', '00:30']) assert.ok(text.includes(word), `'${word}'이(가) 없다: ${text}`);
    assert.doesNotMatch(text, /OCCURRED|ONGOING|RESOLVED|undefined|true|false|새 알림이 있습니다/);
    assert.equal(await follow(s, itemWith(s, '결제 지연')), null);
    await badgeIs(s, '1');
    assert.deepEqual(s.server.writes(), [readOf(1)]);
    assert.ok(!textOf(itemWith(s, '결제 지연')).includes(UNREAD_MARK), '누른 공지의 읽지 않음 표시가 남았다');
  });
}

test('UN-15 ④ 긴급 공지의 제목과 본문의 태그는 해석하지 않고 글자 그대로 보인다 [ASVS v5.0.0-1.2.1]', async (t) => {
  const vars = { phase: 'OCCURRED', title: '<i>급함</i>', body: '<img src=x onerror=alert(1)>&amp;<b>굵게</b>', popup: false, email: true };
  const s = await openConsole(t, { server: inboxServer([noticeOf(1, { kind: 'URGENT_NOTICE', vars })]) });
  await openInbox(s);
  await panelHas(s, vars.body);
  assert.ok(textOf(inboxPanel(s)).includes('[발생] <i>급함</i>'));
  assert.deepEqual(flat(inboxPanel(s)).filter((x) => x.tag === 'img' || x.props.dangerouslySetInnerHTML !== undefined).map((x) => x.tag), []);
});

test('PI-14 ⑩ 모르는 종류는 건너뛰지 않고 "새 알림이 있습니다"로 보이고, 눌러도 다른 화면으로 가지 않는다', async (t) => {
  const s = await openConsole(t, { server: inboxServer([noticeOf(1, { kind: 'STATEMENT_NOTIFIED', vars: {}, targetId: PRODUCTION })]) });
  await openInbox(s);
  await panelHas(s, '새 알림이 있습니다');
  assert.ok(!words(inboxPanel(s)).includes('STATEMENT_NOTIFIED'));
  assert.equal(await follow(s, itemWith(s, '새 알림이 있습니다')), null);
});

test('PI-14 ⑪ 반려 사유와 공연 이름의 태그는 해석하지 않고 글자 그대로 보인다 [ASVS v5.0.0-1.2.1]', async (t) => {
  const reason = '<img src=x onerror=alert(1)>&amp;<b>굵게</b>';
  const s = await openConsole(t, { server: inboxServer([noticeOf(1, { kind: 'SALE_REVIEW_REJECTED', vars: { productionTitle: '<i>봄</i>', reason, reapproval: false }, targetId: PRODUCTION })]) });
  await openInbox(s);
  await panelHas(s, reason);
  assert.ok(textOf(inboxPanel(s)).includes('<i>봄</i>'));
  assert.deepEqual(flat(inboxPanel(s)).filter((x) => x.tag === 'img' || x.props.dangerouslySetInnerHTML !== undefined).map((x) => x.tag), []);
});

test('PI-15 ① 하나를 누르면 그 알림만 읽음이 되어 표시가 사라지고 배지가 하나 준다', async (t) => {
  const s = await openConsole(t, { server: inboxServer([approved(1, '봄 연극'), approved(2, '여름 페스티벌')]) });
  await badgeIs(s, '2');
  await openInbox(s);
  await panelHas(s, '봄 연극');
  await s.click(itemWith(s, '봄 연극'));
  await badgeIs(s, '1');
  assert.deepEqual(s.server.writes(), [readOf(1)]);
  // 누른 뒤 알림함을 닫든 열어 두든 구현이 고른다. 닫혔으면 다시 연다
  if (s.all((n) => n.getAttribute('role') === 'dialog' && n.getAttribute('aria-label') === '알림함').length === 0) await openInbox(s);
  await panelHas(s, '봄 연극');
  await s.until(() => !textOf(itemWith(s, '봄 연극')).includes(UNREAD_MARK), '누른 알림의 표시가 사라짐');
  assert.ok(textOf(itemWith(s, '여름 페스티벌')).includes(UNREAD_MARK), '누르지 않은 알림의 표시가 사라졌다');
});

for (const [n, what, answer] of [['②', '500', status(500)], ['③', '연결 실패', offline], ['④', '404', status(404, 'notification-not-found')]]) {
  test(`PI-15 ${n} 읽음이 실패해도(${what}) 그 화면으로 간다`, async (t) => {
    const s = await openConsole(t, { server: inboxServer([approved(1, '봄 연극')], { [readOf(1)]: answer }) });
    await openInbox(s);
    await panelHas(s, '봄 연극');
    assert.equal(await follow(s, itemWith(s, '봄 연극')), `/events/${PRODUCTION}`);
    await s.until(() => s.server.writes().length > 0, '읽음 보내기');
    assert.deepEqual(s.server.writes(), [readOf(1)]);
  });
}

test('PI-15 ⑤ [모두 읽음]은 성공하면 배지와 읽지 않음 표시가 모두 사라진다', async (t) => {
  const s = await openConsole(t, { server: inboxServer([approved(1, '봄 연극'), approved(2, '여름 페스티벌')]) });
  await badgeIs(s, '2');
  await openInbox(s);
  await panelHas(s, UNREAD_MARK);
  await press(s, '모두 읽음');
  await badgeIs(s, '');
  await s.until(() => !textOf(inboxPanel(s)).includes(UNREAD_MARK), '표시가 사라짐');
  assert.ok(words(inboxPanel(s)).includes('봄 연극'));
  assert.deepEqual(s.server.writes(), [READ_ALL]);
});

for (const [n, what, answer] of [['⑥', '500', status(500)], ['⑦', '연결 실패', offline]]) {
  test(`PI-15 ${n} [모두 읽음]이 실패하면(${what}) 배지와 표시가 그대로 남고 알리며, 다시 누를 수 있다`, async (t) => {
    const s = await openConsole(t, { server: inboxServer([approved(1, '봄 연극'), approved(2, '여름 페스티벌')], { [READ_ALL]: answer }) });
    await badgeIs(s, '2');
    await openInbox(s);
    await panelHas(s, UNREAD_MARK);
    assert.equal(s.alerts(), '');
    await press(s, '모두 읽음');
    await s.until(() => s.alerts() !== '', '실패 알림');
    assert.equal(inboxBadge(s), '2');
    for (const title of ['봄 연극', '여름 페스티벌']) assert.ok(textOf(itemWith(s, title)).includes(UNREAD_MARK), `${title}의 표시가 사라졌다`);
    await press(s, '모두 읽음');
    await s.until(() => s.server.count('POST', '/v1/partner/notification-read-all') === 2, '다시 보내기');
  });
}

/* ---------- PI-16 1분마다 묻기 ---------- */

/** 1분 조회가 한 번 도는 시간. 주기에 ±20%를 흩으므로(docs/frontend.md §3.1.1) 늦어도 이때까지는 한 번, 더 일찍 돌아도 한 번이다 */
const POLL = 72_000;
/** 공용 가드의 401(packages/platform auth.ts의 UnauthorizedException과 도전 머리 → problem-filter.ts의 이름 없는 오류) */
const unauthorized = () =>
  new Response(JSON.stringify({ type: 'about:blank', title: 'Unauthorized', status: 401, traceId: '00000000000000000000000000000001' }), {
    status: 401,
    headers: { 'content-type': 'application/problem+json', 'www-authenticate': 'Cookie realm="peaket"' },
  });
/** 갱신 거절(identity-svc admin-token.controller.ts) */
const refused = status(401, 'refresh-token-invalid');
/** 멈춘 시계로 콘솔을 연다. pass(ms)는 그만큼 시간을 보내고 화면을 맞춘다 */
async function openAt(t, server) {
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: Date.parse('2026-12-22T02:00:00Z') });
  const s = await openConsole(t, { server });
  // 브라우저에서는 문서의 visibilitychange가 창까지 올라간다. 서버 값 캐시는 창에서 듣는다
  document.addEventListener('visibilitychange', (e) => window.fire('visibilitychange', e));
  await s.until(() => s.server.count('GET', COUNT_PATH) === 1, '첫 수 묻기');
  await s.settle();
  return {
    s,
    asked: () => s.server.count('GET', COUNT_PATH),
    pass: async (ms) => {
      t.mock.timers.tick(ms);
      await s.settle();
    },
  };
}

test('PI-16 ① 화면이 보이는 동안 1분마다 수를 다시 묻고 배지를 바꾼다', async (t) => {
  const { s, asked, pass } = await openAt(t, consoleServer({ [UNREAD]: ok({ count: 1, capped: false }) }));
  await pass(47_000);
  assert.equal(asked(), 1, '1분에서 20% 넘게 이르게 물었다');
  s.server.routes[UNREAD] = ok({ count: 4, capped: false });
  await pass(POLL - 47_000);
  assert.equal(asked(), 2);
  assert.equal(inboxBadge(s), '4');
  await pass(POLL);
  await pass(POLL);
  assert.equal(asked(), 4);
  assert.equal(s.server.count('GET', LIST_PATH), 0, '목록까지 주기로 읽는다');
});

test('PI-16 ② 화면이 숨으면 묻지 않고, 다시 보이면 바로 한 번 묻고 1분마다 한 번씩만 잇는다', async (t) => {
  const { s, asked, pass } = await openAt(t, consoleServer());
  await s.show(false);
  for (let i = 0; i < 5; i += 1) await pass(POLL);
  assert.equal(asked(), 1, '숨은 화면이 물었다');
  await s.show(true);
  await s.until(() => asked() === 2, '다시 보이면 바로 묻기');
  // 숨기고 보이기를 되풀이해도 주기가 겹쳐 쌓이지 않는다
  await s.show(false);
  await s.show(true);
  await s.until(() => asked() === 3, '다시 보이면 바로 묻기');
  await pass(POLL);
  assert.equal(asked(), 4);
  await pass(POLL);
  assert.equal(asked(), 5);
});

test('PI-16 ③ 한 번 실패해도 다음 주기에 다시 물어 배지가 돌아온다', async (t) => {
  const { s, pass } = await openAt(t, consoleServer({ [UNREAD]: status(500) }));
  assert.equal(inboxBadge(s), '');
  s.server.routes[UNREAD] = ok({ count: 2, capped: false });
  await pass(POLL);
  await badgeIs(s, '2');
});

test('PI-16 ⑤ PI-12 한 번 읽은 뒤의 조회가 실패하면 직전에 읽은 수를 그대로 두고, 다음에 성공하면 바꾼다', async (t) => {
  const { s, asked, pass } = await openAt(t, consoleServer({ [UNREAD]: ok({ count: 6, capped: false }) }));
  await badgeIs(s, '6');
  for (const [i, broken] of [status(500), status(503)].entries()) {
    s.server.routes[UNREAD] = broken;
    await pass(POLL);
    assert.equal(asked(), i + 2);
    assert.equal(inboxBadge(s), '6');
    assert.ok(nameOf(inboxButton(s)).includes('6'), nameOf(inboxButton(s)));
  }
  s.server.routes[UNREAD] = ok({ count: 0, capped: false });
  await pass(POLL);
  await badgeIs(s, '');
});

test('PI-16 ④ 사람이 아무것도 하지 않은 동안 주기 조회가 401을 받아도 세션을 늘리지 않고 로그인 화면으로 보내지 않는다', async (t) => {
  // 문서를 연 것은 사람 동작이라 첫 401은 갱신한다(ADR-0505 결정 1). 그 뒤로는 입력이 없다
  let expired = true;
  const session = () => (expired ? ((expired = false), unauthorized()) : ok(sessionOf())());
  const { s, asked, pass } = await openAt(t, consoleServer({ [SESSION]: session, [REFRESH]: ok({}) }));
  await s.until(() => s.server.writes().length === 1, '문서를 연 뒤의 갱신');
  await s.settle();
  const touched = s.localStorage.getItem(TOUCHED_KEY);
  s.server.routes[UNREAD] = unauthorized;
  s.server.routes[REFRESH] = refused;
  for (let i = 0; i < 3; i += 1) await pass(POLL);
  await s.show(false);
  await s.show(true);
  assert.ok(asked() >= 4, `401 뒤로 묻지 않았다(${asked()}번)`);
  assert.deepEqual(s.server.writes(), [REFRESH], '자동 조회가 세션을 늘렸다');
  assert.equal(s.localStorage.getItem(TOUCHED_KEY), touched);
  assert.deepEqual(s.moves, []);
});

for (const [n, what, refreshed] of [['⑥', '갱신이 되면 한 번 갱신하고 새 수를 보이며 화면에 남는다', true], ['⑦', '갱신이 거절되면 보던 주소를 next로 로그인 화면에 간다', false]]) {
  test(`PI-16 ${n} 사람이 누른 뒤의 주기 조회가 401이면 ADR-0505대로 ${what}`, async (t) => {
    let expired = true;
    const session = () => (expired ? ((expired = false), unauthorized()) : ok(sessionOf())());
    const { s, pass } = await openAt(t, consoleServer({ [SESSION]: session, [REFRESH]: ok({}) }));
    // 문서를 연 몫의 갱신을 먼저 쓴다. 이 뒤로 갱신을 허락하는 것은 아래의 누르기뿐이다
    await s.until(() => s.server.writes().length === 1, '문서를 연 뒤의 갱신');
    await s.settle();
    await pass(1_000);
    await openInbox(s);
    let renewed = false;
    s.server.routes[UNREAD] = () => (renewed ? ok({ count: 5, capped: false })() : unauthorized());
    s.server.routes[REFRESH] = () => (refreshed ? ((renewed = true), ok({})()) : refused());
    await pass(POLL);
    await s.until(() => s.server.writes().length === 2, '사람 입력 뒤의 갱신');
    if (refreshed) await badgeIs(s, '5');
    else await s.until(() => s.moves.length > 0, '로그인 화면으로 이동');
    await s.settle();
    assert.deepEqual(s.moves, refreshed ? [] : ['/login?next=%2Fsettings%2Faccount']);
    assert.deepEqual(s.server.writes(), [REFRESH, REFRESH]);
    assert.deepEqual([...new Set(s.server.calls.map((c) => c.credentials))], ['include']);
  });
}
