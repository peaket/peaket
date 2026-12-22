// 서버가 준 역할이 실제 데이터 화면까지 이어지는가(ADR-0508 결정 3, d5 §3.2 역할 규칙). 계획 FEAT-partner-shell-account-2026-12-22 SA-06.
// 콘솔 레이아웃 아래에 실제 페이지를 그리고, 관리자 전용 버튼을 눌러 서버에 간 요청까지 본다.
// 실무자에게는 버튼을 숨기지 않는다: 보이되 눌리지 않고, 버튼이 aria-describedby로 이유 글을 가리킨다(d5 §3.2).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { held, nameOf, ok, status, textOf } from '../../shared/lib/render.test.harness.mjs';
import { blocked, consoleServer, MEMBER, openConsole, SESSION, sessionOf, teamLinks } from '../../shared/lib/render.test.console.mjs';

const EVENT = 'perf-lumen-1025'; // 정산·명단 화면은 아직 목업 공연 목록에서 회차 ID를 얻는다(SettlementPage requireProduction)
const PRODUCTION = '0190f3a1-7c2e-7a00-8000-00000000c044';
const ROUND = '0190f3a1-7c2e-7a00-8000-00000000c045';
const HOOK = '0190f3a1-7c2e-7a00-8000-00000000c025';
const STATEMENT = '0190f3a1-7c2e-7a00-8000-00000000c027';
const inDays = (d) => new Date(Date.now() + d * 86_400_000).toISOString();
const statement = (over) => ({ statementId: STATEMENT, pg: 'TOSS', pgStore: 'STANDARD', periodStart: '2026-12-07', periodEnd: '2026-12-13', grossAmount: 100_000, refundAmount: 0, commissionAmount: 5_000, commissionVat: 500, offsetAmount: 0, payoutAmount: 94_500, revision: 1, status: 'NOTIFIED', disputeDueAt: inDays(5), payoutDate: '2026-12-30', kycNotice: false, ...over });

const dialogs = (s) => s.all((n) => n.getAttribute('role') === 'dialog' || n.getAttribute('role') === 'alertdialog').length;
/** 누르면 대화상자가 열린다(그 안에서 재인증·사유를 받는다) */
const opensDialog = (gate) => async (s) => {
  const before = dialogs(s);
  await s.click(s.button(gate));
  assert.equal(dialogs(s), before + 1, `관리자가 [${gate}]를 눌러도 대화상자가 열리지 않는다`);
};
const dispute = async (s) => {
  await opensDialog('이의 제기')(s);
  await s.click(s.button('이의 제기하기'));
  assert.deepEqual(s.server.writes(), [`POST /v1/partner/settlements/${STATEMENT}/disputes`]);
};

const SCREENS = [
  {
    name: '정산 계좌',
    at: { pathname: '/settings/payout', module: '_pages/partner-settings/ui/PayoutPage.tsx' },
    routes: { 'GET /v1/partner/payout-account': ok({ bankCode: '020', payoutAccountLast4: '1234', holderVerified: true, holdUntil: null, agencySyncPending: false, version: 1 }) },
    gates: ['계좌 바꾸기'],
    admin: opensDialog('계좌 바꾸기'),
  },
  {
    name: '판매자 정보',
    at: { pathname: '/settings/seller', module: '_pages/partner-settings/ui/SellerPage.tsx' },
    routes: {},
    gates: ['변경 요청'],
    admin: opensDialog('변경 요청'),
  },
  {
    name: '웹훅 연동',
    at: { pathname: '/settings/webhooks', module: '_pages/webhooks/ui/WebhooksPage.tsx' },
    routes: {
      'GET /v1/partner/webhooks': ok({ items: [{ endpointId: HOOK, url: 'https://hooks.haeoreum.example/peaket', eventTypes: ['order.confirmed'], status: 'ACTIVE', disabledReason: null, secretIssuedAt: '2026-12-01T00:00:00Z', previousSecretValidUntil: null, version: 3 }] }),
      [`GET /v1/partner/webhooks/${HOOK}/deliveries`]: ok({ items: [{ deliveryId: ROUND, webhookId: 'evt_1', eventType: 'order.confirmed', status: 'DEAD', attemptCount: 8, lastHttpStatus: 500, lastError: null, nextAttemptAt: null, createdAt: '2026-12-20T00:00:00Z', finishedAt: '2026-12-21T00:00:00Z' }], nextCursor: null }),
      [`PATCH /v1/partner/webhooks/${HOOK}`]: status(500),
    },
    gates: ['새 웹훅 추가', '주소 저장', '웹훅 끄기', '서명 비밀 재발급', '구독 저장', '다시 보내기'],
    admin: async (s) => {
      await s.click(s.button('웹훅 끄기'));
      assert.deepEqual(s.server.writes(), [`PATCH /v1/partner/webhooks/${HOOK}`]);
    },
  },
  {
    name: '배송·반품 처리',
    at: { pathname: '/products', search: '?tab=ship', module: '_pages/product-builder/index.ts', pick: (m) => m.ProductsPage },
    routes: { 'GET /v1/partner/merch-order-items': ok({ items: [], nextCursor: null }) },
    gates: ['배송 명단 내려받기'],
    admin: opensDialog('배송 명단 내려받기'),
  },
  {
    name: '상품 정산',
    at: { pathname: '/products', search: '?tab=settle', module: '_pages/product-builder/index.ts', pick: (m) => m.ProductsPage },
    routes: { 'GET /v1/partner/product-settlements': ok({ items: [statement({ kind: 'PRODUCT' })], nextCursor: null, awaitingSettlementAmount: 0 }), [`POST /v1/partner/settlements/${STATEMENT}/disputes`]: status(500) },
    gates: ['이의 제기'],
    admin: dispute,
  },
  {
    name: '회차 정산서',
    at: { pathname: '/events/evt-lumen-2026/settlement', params: { id: 'evt-lumen-2026' }, module: '_pages/settlement/ui/SettlementPage.tsx' },
    routes: { [`GET /v1/partner/events/${EVENT}/settlements`]: ok([statement({ kind: 'EVENT', eventId: EVENT })]), [`POST /v1/partner/settlements/${STATEMENT}/disputes`]: status(500) },
    gates: ['이의 제기'],
    admin: dispute,
  },
  {
    name: '회차 취소·연기 요청',
    at: { pathname: `/events/${PRODUCTION}/cancellation`, params: { id: PRODUCTION }, module: '_pages/cancellation-request/ui/CancellationRequestPage.tsx' },
    routes: { [`GET /v1/partner/productions/${PRODUCTION}`]: ok({ productionId: PRODUCTION, title: '겨울 연주회', events: [{ eventId: ROUND, startsAt: inDays(30), status: 'SCHEDULED' }] }), [`POST /v1/partner/events/${ROUND}/cancellation`]: status(500) },
    gates: ['요청 보내기'],
    fill: async (s) => {
      await s.change(s.all((n) => n.getAttribute('id') === 'cx-kind-cancel')[0], 'CANCEL');
      await s.change(s.all((n) => n.tag === 'textarea')[0], '출연자 사정');
    },
    admin: async (s) => {
      await s.click(s.button('요청 보내기'));
      await s.click(s.button('취소 요청 보내기'));
      assert.deepEqual(s.server.writes(), [`POST /v1/partner/events/${ROUND}/cancellation`]);
    },
  },
];

const allGates = (s, screen) => screen.gates.flatMap((g) => s.buttons(g));
const shown = (s, screen) => screen.gates.every((g) => s.buttons(g).length > 0);

for (const [i, screen] of SCREENS.entries()) {
  const mark = (k) => `SA-06 ${i + 1}-${k} ${screen.name}`;

  test(`${mark('①')}: 실무자면 역할이 늦게 와도 관리자 전용 버튼이 이유 글과 함께 꺼지고, 눌러도 아무 요청이 없다`, async (t) => {
    const session = held(ok(MEMBER));
    const s = await openConsole(t, { ...screen.at, server: consoleServer({ ...screen.routes, [SESSION]: session }) });
    session.release();
    await s.until(() => shown(s, screen) && allGates(s, screen).every(blocked), `[${screen.gates.join('], [')}] 버튼이 보이고 꺼짐`);
    await screen.fill?.(s);
    for (const b of allGates(s, screen)) assert.match(s.described(b), /파트너 관리자만/, `[${nameOf(b)}]가 이유 글을 가리키지 않는다`);
    const before = dialogs(s);
    for (const g of screen.gates) for (let k = 0; k < s.buttons(g).length; k += 1) await s.click(s.buttons(g)[k]);
    assert.equal(dialogs(s), before, '꺼진 버튼이 대화상자를 열었다');
    assert.deepEqual(s.server.writes(), []);
    assert.equal(teamLinks(s).length, 0, '실무자에게 [팀 계정] 메뉴가 보인다');
  });

  test(`${mark('②')}: 관리자면 버튼이 켜져 있고 누르면 일이 이어진다`, async (t) => {
    const s = await openConsole(t, { ...screen.at, server: consoleServer(screen.routes) });
    await s.until(() => shown(s, screen) && s.server.count('GET', '/v1/partner/auth/sessions/me') === 1, '관리자 전용 버튼과 내 세션 읽기');
    await s.settle();
    await screen.fill?.(s);
    assert.deepEqual(allGates(s, screen).filter(blocked).map(nameOf), []);
    assert.ok(teamLinks(s).length > 0, '관리자에게 [팀 계정] 메뉴가 없다');
    await screen.admin(s);
  });
}

/* ---------- 관리자 전용 읽기: 예매자 명단·다운로드 이력 ---------- */

const PANELS = [
  { n: '8', tab: '예매자 명단', path: `/v1/partner/events/${EVENT}/attendees`, body: { items: [], nextCursor: null, bookingCount: 0, ticketCount: 0, asOf: '2026-12-22T00:00:00Z' }, locked: '예매자 명단은 파트너 관리자만 볼 수 있습니다' },
  { n: '9', tab: '다운로드 이력', path: `/v1/partner/events/${EVENT}/attendee-exports`, body: { items: [], nextCursor: null }, locked: '다운로드 이력은 파트너 관리자만 볼 수 있습니다' },
];
async function openPanel(t, panel, session) {
  const server = consoleServer({ [SESSION]: session, [`GET ${panel.path}`]: ok(panel.body), [`GET /v1/partner/events/${EVENT}/settlements`]: ok([]) });
  const s = await openConsole(t, { pathname: '/events/evt-lumen-2026/settlement', params: { id: 'evt-lumen-2026' }, module: '_pages/settlement/ui/SettlementPage.tsx', server });
  const [tab] = s.all((n) => n.getAttribute('role') === 'tab' && nameOf(n).startsWith(panel.tab));
  assert.ok(tab, `[${panel.tab}] 탭이 없다`);
  await s.click(tab);
  return s;
}
for (const panel of PANELS) {
  test(`SA-06 ${panel.n}-① ${panel.tab}: 역할을 읽는 중에는 명단을 부르지 않고, 실무자로 밝혀지면 잠금 글만 보이고 끝까지 부르지 않는다`, async (t) => {
    const session = held(ok(MEMBER));
    const s = await openPanel(t, panel, session);
    await s.until(() => s.server.count('GET', '/v1/partner/auth/sessions/me') === 1, '내 세션 읽기의 요청');
    await s.settle();
    assert.equal(s.server.count('GET', panel.path), 0, '역할을 알기 전에 관리자 전용 읽기를 불렀다');
    session.release();
    await s.until(() => s.text().includes(panel.locked), '잠금 글');
    await s.settle();
    assert.equal(s.server.count('GET', panel.path), 0);
  });

  test(`SA-06 ${panel.n}-② ${panel.tab}: 역할을 읽는 중에는 미루었다가 관리자로 밝혀지면 한 번 부른다`, async (t) => {
    const session = held(ok(sessionOf()));
    const s = await openPanel(t, panel, session);
    await s.until(() => s.server.count('GET', '/v1/partner/auth/sessions/me') === 1, '내 세션 읽기의 요청');
    await s.settle();
    assert.equal(s.server.count('GET', panel.path), 0, '역할을 알기 전에 관리자 전용 읽기를 불렀다');
    session.release();
    await s.until(() => s.server.count('GET', panel.path) > 0, '관리자 전용 읽기의 요청');
    await s.settle();
    assert.equal(s.server.count('GET', panel.path), 1);
    assert.ok(!s.text().includes(panel.locked));
  });
}

test('SA-06 10 역할을 읽지 못하면 관리자 화면을 그리고 서버에 맡긴다(명단을 부르고 403은 화면이 알린다)', async (t) => {
  const s = await openPanel(t, PANELS[0], status(500));
  s.server.routes[`GET ${PANELS[0].path}`] = status(403, 'forbidden');
  await s.until(() => s.server.count('GET', '/v1/partner/auth/sessions/me') === 1, '내 세션 읽기의 요청');
  await s.until(() => s.server.count('GET', PANELS[0].path) > 0, '명단 요청');
  assert.ok(!s.text().includes(PANELS[0].locked));
  assert.ok(teamLinks(s).length > 0);
});

for (const [n, session, search, off] of [['11-①', MEMBER, '?role=admin', true], ['11-②', sessionOf(), '?role=member', false]]) {
  test(`SA-06 ${n} 실제 화면의 역할은 주소의 ${search}가 아니라 서버 값이다(${session.role})`, async (t) => {
    const screen = SCREENS[0];
    const s = await openConsole(t, { ...screen.at, search, server: consoleServer({ ...screen.routes, [SESSION]: ok(session) }) });
    await s.until(() => s.server.count('GET', '/v1/partner/auth/sessions/me') === 1 && textOf(s.tree()).includes('1234'), '내 세션과 계좌 읽기');
    await s.settle();
    assert.equal(blocked(s.button('계좌 바꾸기')), off);
    assert.equal(teamLinks(s).length === 0, off);
  });
}
