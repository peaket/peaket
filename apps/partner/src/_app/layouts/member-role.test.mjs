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
  // 사유가 고르지 않은 채 열리는 창(상품 정산, MS-11)에서는 먼저 고른다
  const reasons = s.all((n) => n.getAttribute('type') === 'radio' && n.closest('[aria-modal]') !== null);
  if (!reasons.some((n) => n.props.checked === true)) await s.check(reasons[0]);
  await s.click(s.button('이의 제기하기'));
  assert.deepEqual(s.server.writes(), [`POST /v1/partner/settlements/${STATEMENT}/disputes`]);
};

const SALE_REVIEW = `/v1/partner/productions/${PRODUCTION}/sale-review`;
/** 승인된 적이 있고 변경이 반려된 공연: 요청과 변경 취소 버튼이 함께 있다 */
const saleReview = {
  title: '겨울 연주회', saleReview: 'REJECTED', rejectionReason: '연락처 확인 필요', hasApprovalHistory: true, submittedAt: '2026-12-20T00:00:00Z',
  seller: { legalName: '해오름컴퍼니', representative: '한하늘', address: '서울 마포구', phone: '02-000-0000', email: 'help@haeoreum.example', businessRegNo: '000-00-00000', mailOrderReportNo: '제2026-서울마포-0000호', exemptionBasis: null },
  events: [{ eventId: ROUND, openAt: inDays(5), startsAt: inDays(30), scale: 'SMALL' }],
};
async function requestSaleReview(s) {
  await s.click(s.button('판매 승인 요청'));
  await s.click(s.button('판매 승인 요청 보내기'));
}
async function cancelSaleReview(s) {
  await s.click(s.button('변경 취소'));
  // 대화상자 안의 [변경 취소]가 진짜 취소다
  const inside = s.buttons('변경 취소').find((b) => b.closest('[aria-modal]'));
  assert.ok(inside, '변경 취소 확인 대화상자가 열리지 않는다');
  await s.click(inside);
}

/** 칸을 채운다(id로 찾는다) */
const typeIn = async (s, values) => {
  for (const [id, value] of Object.entries(values)) {
    const [node] = s.all((n) => n.getAttribute('id') === id);
    assert.ok(node, `입력 칸 ${id}이(가) 없다`);
    await s.change(node, value);
  }
};
/** 패스키까지 확인한 재인증 답. 브라우저 패스키 창은 이 시험의 대상이 아니라 서버가 바로 끝냈다고 답한다 */
const REAUTH = { 'POST /v1/partner/auth/reauthentications': ok({ next: 'DONE', reauthToken: 'reauth-for-test', factors: ['password', 'totp', 'passkey'], expiresInSeconds: 300 }) };

/**
 * 역할이 모자랄 때 실제 서버의 답. @Roles(['partner_admin'])만 쓰는 처리기는 공용 가드가 이름 없는 403(type about:blank)을 준다.
 * 취소 요청만 PartnerAdminGuard가 partner-admin-required를 준다. 처리기마다 확인한 표는 계획 §6.2에 있다.
 */
const ROLE_403 = status(403);
const ROLE_403_NAMED = status(403, 'partner-admin-required');

/**
 * routes: 화면이 읽는 답. gates: 관리자 전용 버튼. admin: 관리자가 눌러 일이 이어지는지.
 * denied: 버튼에서 시작해 서버 쓰기까지 가는 길들. 그 쓰기가 역할 거절 403이면 그 버튼이 꺼져야 한다. reauth면 재인증 토큰을 쓰는 길이다.
 */
const SCREENS = [
  {
    name: '정산 계좌',
    at: { pathname: '/settings/payout', module: '_pages/partner-settings/ui/PayoutPage.tsx' },
    routes: { 'GET /v1/partner/payout-account': ok({ bankCode: '020', payoutAccountLast4: '1234', holderVerified: true, holdUntil: null, agencySyncPending: false, version: 1 }) },
    gates: ['계좌 바꾸기'],
    admin: opensDialog('계좌 바꾸기'),
    denied: [
      {
        gate: '계좌 바꾸기',
        write: 'PUT /v1/partner/payout-account',
        reauth: true,
        go: async (s) => {
          await s.click(s.button('계좌 바꾸기'));
          await typeIn(s, { 'po-live-pw': 'test-password', 'po-live-otp': '123456' });
          await s.click(s.button('다시 인증하고 패스키로 확인'));
          await typeIn(s, { 'po-live-bank': '020', 'po-live-num': '11002003000', 'po-live-holder': '한하늘' });
          await s.click(s.button('계좌를 바꾸고 3영업일 지급을 보류합니다'));
        },
      },
    ],
  },
  {
    name: '판매자 정보',
    at: { pathname: '/settings/seller', module: '_pages/partner-settings/ui/SellerPage.tsx' },
    routes: {},
    gates: ['변경 요청'],
    admin: opensDialog('변경 요청'),
    denied: [
      {
        gate: '변경 요청',
        write: 'POST /v1/partner/seller-profile/change-requests',
        go: async (s) => {
          await s.click(s.button('변경 요청'));
          await typeIn(s, { 'sr-live-c1': true });
          const [value] = s.all((n) => (n.getAttribute('id') ?? '').startsWith('sr-live-v-'));
          await s.change(value, '해오름공연');
          await s.click(s.button('변경을 요청합니다'));
        },
      },
    ],
  },
  {
    name: '웹훅 연동',
    at: { pathname: '/settings/webhooks', module: '_pages/webhooks/ui/WebhooksPage.tsx' },
    routes: {
      'GET /v1/partner/webhooks': ok({ items: [{ endpointId: HOOK, url: 'https://hooks.haeoreum.example/peaket', eventTypes: ['order.confirmed'], status: 'ACTIVE', disabledReason: null, secretIssuedAt: '2026-12-01T00:00:00Z', previousSecretValidUntil: null, version: 3 }] }),
      [`GET /v1/partner/webhooks/${HOOK}/deliveries`]: ok({ items: [{ deliveryId: ROUND, webhookId: 'evt_1', eventType: 'order.confirmed', status: 'DEAD', attemptCount: 8, lastHttpStatus: 500, lastError: null, nextAttemptAt: null, createdAt: '2026-12-20T00:00:00Z', finishedAt: '2026-12-21T00:00:00Z' }], nextCursor: null }),
      [`PATCH /v1/partner/webhooks/${HOOK}`]: status(500),
    },
    gates: ['새 웹훅 추가', '주소 저장', '시험 웹훅 보내기', '웹훅 끄기', '서명 비밀 재발급', '구독 저장', '다시 보내기'],
    admin: async (s) => {
      await s.click(s.button('웹훅 끄기'));
      assert.deepEqual(s.server.writes(), [`PATCH /v1/partner/webhooks/${HOOK}`]);
    },
    denied: [
      { gate: '주소 저장', write: `PATCH /v1/partner/webhooks/${HOOK}`, go: (s) => s.click(s.button('주소 저장')) },
      { gate: '시험 웹훅 보내기', write: `POST /v1/partner/webhooks/${HOOK}/test-deliveries`, go: (s) => s.click(s.button('시험 웹훅 보내기')) },
      { gate: '웹훅 끄기', write: `PATCH /v1/partner/webhooks/${HOOK}`, go: (s) => s.click(s.button('웹훅 끄기')) },
      { gate: '구독 저장', write: `PATCH /v1/partner/webhooks/${HOOK}`, go: (s) => s.click(s.button('구독 저장')) },
      { gate: '다시 보내기', write: `POST /v1/partner/webhook-deliveries/${ROUND}/redeliveries`, go: (s) => s.click(s.button('다시 보내기')) },
      {
        gate: '서명 비밀 재발급',
        write: `POST /v1/partner/webhooks/${HOOK}/secret-rotations`,
        go: async (s) => {
          await s.click(s.button('서명 비밀 재발급'));
          await s.click(s.button('새 비밀 만들기'));
        },
      },
    ],
  },
  {
    name: '배송·반품 처리',
    at: { pathname: '/products', search: '?tab=ship', module: '_pages/product-builder/index.ts', pick: (m) => m.ProductsPage },
    routes: { 'GET /v1/partner/merch-order-items': ok({ items: [], nextCursor: null }) },
    gates: ['배송 명단 내려받기'],
    admin: opensDialog('배송 명단 내려받기'),
    denied: [
      {
        gate: '배송 명단 내려받기',
        write: 'POST /v1/partner/merch-delivery-exports',
        reauth: true,
        go: async (s) => {
          await s.click(s.button('배송 명단 내려받기'));
          await typeIn(s, { 'sdl-reason': '택배사 전달용 명단 확인', 'sdl-pw': 'test-password', 'sdl-code': '123456' });
          await s.click(s.button('명단 내려받기'));
        },
      },
    ],
  },
  {
    name: '상품 정산',
    at: { pathname: '/products', search: '?tab=settle', module: '_pages/product-builder/index.ts', pick: (m) => m.ProductsPage },
    routes: { 'GET /v1/partner/product-settlements': ok({ items: [statement({ kind: 'PRODUCT' })], nextCursor: null, awaitingSettlementAmount: 0 }), [`POST /v1/partner/settlements/${STATEMENT}/disputes`]: status(500) },
    gates: ['이의 제기'],
    admin: dispute,
    denied: [{ gate: '이의 제기', write: `POST /v1/partner/settlements/${STATEMENT}/disputes`, go: dispute }],
  },
  {
    name: '회차 정산서',
    at: { pathname: '/events/evt-lumen-2026/settlement', params: { id: 'evt-lumen-2026' }, module: '_pages/settlement/ui/SettlementPage.tsx' },
    routes: { [`GET /v1/partner/events/${EVENT}/settlements`]: ok([statement({ kind: 'EVENT', eventId: EVENT })]), [`POST /v1/partner/settlements/${STATEMENT}/disputes`]: status(500) },
    gates: ['이의 제기'],
    admin: dispute,
    denied: [{ gate: '이의 제기', write: `POST /v1/partner/settlements/${STATEMENT}/disputes`, go: dispute }],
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
    denied: [
      {
        gate: '요청 보내기',
        write: `POST /v1/partner/events/${ROUND}/cancellation`,
        answer: ROLE_403_NAMED,
        go: async (s) => {
          await s.click(s.button('요청 보내기'));
          await s.click(s.button('취소 요청 보내기'));
        },
      },
    ],
  },
  {
    name: '판매 승인 요청',
    at: { pathname: `/events/${PRODUCTION}/sale-review`, params: { id: PRODUCTION }, module: '_pages/event-wizard/index.ts', pick: (m) => m.SaleReviewPage },
    routes: { [`GET ${SALE_REVIEW}`]: ok(saleReview), [`POST ${SALE_REVIEW}`]: status(500), [`DELETE ${SALE_REVIEW}`]: status(500) },
    gates: ['변경 취소', '판매 승인 요청'],
    fill: (s) => typeIn(s, { 'f-payout-bankCode': '020', 'f-payout-accountNumber': '110-02-003000', 'f-payout-holderName': '한하늘', 'f-wheelchair-confirmed': true }),
    admin: async (s) => {
      await requestSaleReview(s);
      assert.deepEqual(s.server.writes(), [`POST ${SALE_REVIEW}`]);
      await cancelSaleReview(s);
      assert.deepEqual(s.server.writes(), [`POST ${SALE_REVIEW}`, `DELETE ${SALE_REVIEW}`]);
    },
    denied: [
      { gate: '판매 승인 요청', write: `POST ${SALE_REVIEW}`, go: requestSaleReview },
      { gate: '변경 취소', write: `DELETE ${SALE_REVIEW}`, go: cancelSaleReview },
    ],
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

/* ---------- 역할을 읽지 못해 관리자 화면을 그렸는데 서버가 403을 준 때 ---------- */

for (const [i, screen] of SCREENS.entries()) {
  for (const d of screen.denied) {
    test(`SA-06 ${i + 1}-③ ${screen.name}: 역할을 읽지 못한 채 [${d.gate}]로 보낸 요청이 403이면 그 버튼을 끄고 이유 글을 보인다`, async (t) => {
      const s = await openConsole(t, { ...screen.at, server: consoleServer({ ...screen.routes, ...REAUTH, [SESSION]: status(500), [d.write]: d.answer ?? ROLE_403 }) });
      await s.until(() => shown(s, screen) && s.server.count('GET', '/v1/partner/auth/sessions/me') === 1, '관리자 전용 버튼');
      await s.settle();
      assert.equal(s.buttons(d.gate).some(blocked), false, '역할을 읽지 못했을 뿐인데 버튼이 꺼져 있다');
      await screen.fill?.(s);
      await d.go(s);
      const sent = () => s.server.writes().filter((w) => w === d.write).length;
      assert.equal(sent(), 1, `${d.write}가 한 번 나가지 않았다: ${s.server.writes()}`);
      const outside = () => s.buttons(d.gate).filter((b) => !b.closest('[aria-modal]'));
      await s.until(() => outside().length > 0 && outside().every(blocked), `403 뒤 [${d.gate}]가 꺼짐`);
      for (const b of outside()) assert.match(s.described(b), /파트너 관리자만/, `[${d.gate}]가 이유 글을 가리키지 않는다`);
      for (let k = 0; k < outside().length; k += 1) await s.click(outside()[k]);
      assert.equal(sent(), 1);
    });
  }
}

/* ---------- 재인증이 끝나 받은 403은 역할 거절이 아니다 ---------- */

for (const [i, screen] of SCREENS.entries()) {
  for (const d of screen.denied.filter((x) => x.reauth)) {
    test(`SA-06 ${i + 1}-④ ${screen.name}: 관리자가 보낸 요청이 403 reauth-required면 [${d.gate}]가 켜진 채이고 다시 할 수 있다`, async (t) => {
      const s = await openConsole(t, { ...screen.at, server: consoleServer({ ...screen.routes, ...REAUTH, [d.write]: status(403, 'reauth-required') }) });
      await s.until(() => shown(s, screen) && s.server.count('GET', '/v1/partner/auth/sessions/me') === 1, '관리자 전용 버튼과 내 세션 읽기');
      await s.settle();
      const sent = () => s.server.writes().filter((w) => w === d.write).length;
      for (const times of [1, 2]) {
        await d.go(s);
        assert.equal(sent(), times, `${d.write}가 ${times}번째로 나가지 않았다: ${s.server.writes()}`);
        const outside = s.buttons(d.gate).filter((b) => !b.closest('[aria-modal]'));
        assert.ok(outside.length > 0, `[${d.gate}] 버튼이 사라졌다`);
        assert.deepEqual(outside.filter(blocked).map(nameOf), [], '재인증이 끝났을 뿐인데 관리자의 버튼을 껐다');
      }
      assert.ok(teamLinks(s).length > 0, '재인증이 끝났을 뿐인데 [팀 계정] 메뉴가 사라졌다');
    });
  }
}

/* ---------- 관리자 전용 읽기: 예매자 명단·다운로드 이력 ---------- */

const PANELS = [
  { n: '9', tab: '예매자 명단', path: `/v1/partner/events/${EVENT}/attendees`, body: { items: [], nextCursor: null, bookingCount: 0, ticketCount: 0, asOf: '2026-12-22T00:00:00Z' }, locked: '예매자 명단은 파트너 관리자만 볼 수 있습니다' },
  { n: '10', tab: '다운로드 이력', path: `/v1/partner/events/${EVENT}/attendee-exports`, body: { items: [], nextCursor: null }, locked: '다운로드 이력은 파트너 관리자만 볼 수 있습니다' },
];
async function openPanel(t, panel, session) {
  const server = consoleServer({ [SESSION]: session, [`GET ${panel.path}`]: panel.answer ?? ok(panel.body), [`GET /v1/partner/events/${EVENT}/settlements`]: ok([]) });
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

test('SA-06 11 역할을 읽지 못하면 관리자 화면을 그리고 서버에 맡긴다(명단을 부르고 403은 화면이 알린다)', async (t) => {
  const s = await openPanel(t, { ...PANELS[0], answer: ROLE_403 }, status(500));
  await s.until(() => s.server.count('GET', '/v1/partner/auth/sessions/me') === 1, '내 세션 읽기의 요청');
  await s.until(() => s.server.count('GET', PANELS[0].path) > 0, '명단 요청');
  // 403을 받은 뒤에는 이유 글을 보이고, 내려받기 버튼이 남아 있으면 꺼져 있다
  await s.until(() => s.text().includes(PANELS[0].locked), '403 뒤 이유 글');
  assert.deepEqual(s.buttons(/명단 내려받기/).filter((b) => !blocked(b)).map(nameOf), []);
});

for (const [n, session, search, off] of [['12-①', MEMBER, '?role=admin', true], ['12-②', sessionOf(), '?role=member', false]]) {
  test(`SA-06 ${n} 실제 화면의 역할은 주소의 ${search}가 아니라 서버 값이다(${session.role})`, async (t) => {
    const screen = SCREENS[0];
    const s = await openConsole(t, { ...screen.at, search, server: consoleServer({ ...screen.routes, [SESSION]: ok(session) }) });
    await s.until(() => s.server.count('GET', '/v1/partner/auth/sessions/me') === 1 && textOf(s.tree()).includes('1234'), '내 세션과 계좌 읽기');
    await s.settle();
    assert.equal(blocked(s.button('계좌 바꾸기')), off);
    assert.equal(teamLinks(s).length === 0, off);
  });
}
