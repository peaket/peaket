// SCR-048 판매 승인의 읽기와 쓰기 뒤의 화면(FE-T50, S-T41, ADR-0600, docs/frontend.md §3.1.1). 진짜 연결 화면을 라우터 아래에 열어 누른다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { freshQueryClient, ok, offline, open, serverOf, status, textOf } from '../../../shared/lib/test-render.mjs';

const LIST = '/v1/ops/sale-reviews';
const item = (n, over = {}) => ({ productionId: `prod-${n}`, title: `가짜 공연 ${n}`, status: 'SUBMITTED', submittedAt: '2026-12-20T00:00:00.000Z', promoterId: 'p-1', ...over });
const detail = (n, over = {}) => ({ ...item(n), events: [{ eventId: `event-${n}`, startsAt: '2027-02-01T10:00:00.000Z', scale: null }], artists: [], ...over });
const forecast = (n) => `/v1/ops/events/event-${n}/demand-forecast`;

const reviewServer = (routes = {}) =>
  serverOf({
    [`GET ${LIST}`]: ok({ items: [item(1), item(2)], nextCursor: null }),
    [`GET ${LIST}/prod-1`]: ok(detail(1)),
    [`GET ${LIST}/prod-2`]: ok(detail(2)),
    [`GET ${forecast(1)}`]: status(404, 'not-found'),
    [`GET ${forecast(2)}`]: status(404, 'not-found'),
    ...routes,
  });

async function openReviews(t, server, path = '/sale-reviews/prod-1', role = 'operator') {
  const { useHostStore } = await import('../../../features/preview-host/model/host.ts');
  useHostStore.getState().setSession({ name: '민호', initial: '민', email: '', role, designations: [] });
  t.after(() => useHostStore.getState().setSession(null));
  let router;
  const s = await open(t, {
    pathname: path.split('?')[0],
    search: path.includes('?') ? `?${path.split('?')[1]}` : '',
    server,
    wide: true,
    screen: async () => {
      const { ConnectedPage } = await import('./ConnectedPage.tsx');
      const { SearchNamesPage } = await import('./SearchNamesPage.tsx');
      const element = createElement(ConnectedPage);
      router = createMemoryRouter([{ path: '/sale-reviews', element }, { path: '/sale-reviews/:productionId', element }, { path: '/search-names', element: createElement(SearchNamesPage) }], { initialEntries: [path] });
      return createElement(QueryClientProvider, { client: await freshQueryClient() }, createElement(RouterProvider, { router }));
    },
  });
  await s.until(() => !s.text().includes('불러오는 중'), '읽기');
  return Object.assign(s, { goTo: async (to) => { await router.navigate(to); await s.settle(); } });
}

test('FE-T50 다른 공연을 골라도 목록을 다시 묻지 않고 그 공연만 읽는다(전에는 목록까지 다시 물었다)', async (t) => {
  const s = await openReviews(t, reviewServer());
  await s.goTo('/sale-reviews/prod-2');
  await s.until(() => s.server.count('GET', `${LIST}/prod-2`) === 1, '둘째 공연');
  assert.deepEqual([s.server.count('GET', LIST), s.server.count('GET', `${LIST}/prod-1`), s.server.count('GET', forecast(2))], [1, 1, 1]);
});

test('S-T41 ⑫ 고른 공연을 읽지 못해도 목록은 남고 그 까닭을 확인 패널에 보인다', async (t) => {
  const s = await openReviews(t, reviewServer({ [`GET ${LIST}/prod-1`]: status(404, 'not-found') }));
  assert.ok(s.text().includes('가짜 공연 2'));
  assert.notEqual(s.alerts(), '');
});

test('FE-T50 반려하면 목록과 상세를 1번씩 다시 읽는다', async (t) => {
  const s = await openReviews(t, reviewServer({ [`POST ${LIST}/prod-1/rejections`]: status(204) }));
  await reject(s);
  await s.until(() => s.text().includes('판매 승인을 반려했습니다'), '알림');
  assert.deepEqual([s.server.count('GET', LIST), s.server.count('GET', `${LIST}/prod-1`)], [2, 2]);
});

test('FE-T50 반려의 답을 듣지 못하면 처리됐는지 모른다고 알리고 다시 읽는다', async (t) => {
  const s = await openReviews(t, reviewServer({ [`POST ${LIST}/prod-1/rejections`]: offline }));
  await reject(s);
  await s.until(() => s.text().includes('처리되었는지 알 수 없습니다'), '모름 알림');
  assert.equal(s.server.count('GET', `${LIST}/prod-1`), 2);
  assert.equal(s.server.count('POST', `${LIST}/prod-1/rejections`), 1);
});

test('SCR-048 목록은 다음 쪽을 이어 받고, 다시 읽지 않은 첫 쪽을 남긴다', async (t) => {
  const pages = { '': ok({ items: [item(1)], nextCursor: 'c-2' }), 'c-2': ok({ items: [item(2, { suspensionApprovalPending: true })], nextCursor: null }) };
  const s = await openReviews(t, reviewServer({ [`GET ${LIST}`]: (req) => pages[new URLSearchParams(req.query).get('cursor') ?? ''](req) }), '/sale-reviews');
  await s.until(() => s.text().includes('가짜 공연 1'), '첫 쪽');
  await s.click(s.button('더 보기'));
  await s.until(() => s.text().includes('가짜 공연 2'), '다음 쪽');
  assert.ok(s.text().includes('가짜 공연 1'));
  assert.ok(s.text().includes('판매 중지 승인 대기'));
  assert.equal(s.buttons('더 보기').length, 0);
});

test('SCR-048 CS에게는 수요 예측을 묻지 않고 누가 보는지를 적는다', async (t) => {
  const s = await openReviews(t, reviewServer(), '/sale-reviews/prod-1', 'cs_agent');
  assert.equal(s.server.count('GET', forecast(1)), 0);
  assert.ok(s.text().includes('수요 예측: 열람자·운영자·총괄 책임자만 봅니다'));
});

test('SCR-048 승인 전의 추가 회차는 수요 예측을 묻지 않고 자료가 없다고 적으며, 읽기에 실패한 회차와 가른다', async (t) => {
  const events = [{ eventId: 'event-1', startsAt: '2027-02-01T10:00:00.000Z', scale: null }, { eventId: 'event-2', startsAt: '2027-02-02T10:00:00.000Z', scale: null, added: true }];
  const s = await openReviews(t, reviewServer({ [`GET ${LIST}/prod-1`]: ok(detail(1, { reapproval: true, events })), [`GET ${forecast(1)}`]: status(503, 'dependency-unavailable') }));
  await s.until(() => s.text().includes('수요 예측: 읽지 못했습니다'), '실패한 회차');
  assert.ok(s.text().includes('수요 예측: 아직 예측할 자료가 없습니다'));
  assert.equal(s.server.count('GET', forecast(2)), 0);
});

test('SCR-048 목록은 재승인으로 더한 회차를 회차 수와 따로 적는다', async (t) => {
  const items = [item(1, { eventCount: 3, addedEventCount: 1 }), item(2, { eventCount: 2, addedEventCount: 0 })];
  const s = await openReviews(t, reviewServer({ [`GET ${LIST}`]: ok({ items, nextCursor: null }) }));
  const rows = s.all((n) => n.props?.className === 'sr-row').map((row) => textOf(row));
  assert.match(rows[0], /3회차 · 1회차 추가/);
  assert.match(rows[1], /2회차(?! ·)/);
});

test('SCR-048 판매 정책을 등급·명단·회차의 이름을 넣은 문장으로 적고, 읽지 못하는 규칙은 원문 없이 알린다', async (t) => {
  const salePolicy = [
    { version: 1, name: '팬클럽 선예매', rounds: ['event-1'], during: { from: '2026-10-13T20:00:00+09:00', to: '2026-10-13T22:00:00+09:00' }, rule: { if: { all: [{ fact: 'buyer.lists', has: 'fan-key' }, { fact: 'grade', eq: 'tier-id-1' }] }, then: { limitPerPerson: 2 }, else: { deny: 'PRESALE_ONLY' } } },
    { version: 1, name: '올리기 전', rounds: 'ALL', rule: { if: { fact: 'buyer.lists', has: 'late-key' }, then: { allow: true } } },
    { version: 9, name: '새 판', secretField: 'raw-value' },
  ];
  const salePolicyNames = { grades: [{ tierId: 'tier-id-1', name: 'R석' }], lists: [{ key: 'fan-key', name: '루멘 팬클럽' }] };
  const s = await openReviews(t, reviewServer({ [`GET ${LIST}/prod-1`]: ok(detail(1, { salePolicy, salePolicyNames })) }));
  const text = textOf(s.all((n) => n.getAttribute?.('aria-label') === '판매 정책 규칙')[0]);
  assert.ok(text.includes('적용 회차: 2/1(월) 19:00 KST · 적용 기간: 10/13(화) 20:00 KST부터 10/13(화) 22:00 KST 전까지'), text);
  assert.ok(text.includes("'루멘 팬클럽' 명단에 있고 R석 등급인 경우 한 사람이 2매까지 살 수 있습니다"), text);
  assert.ok(text.includes('아직 올리지 않은 명단에 있는 경우 살 수 있습니다'), text);
  assert.ok(text.includes('이 화면이 읽지 못하는 규칙입니다'), text);
  assert.doesNotMatch(s.text(), /tier-id-1|fan-key|late-key|raw-value|refundFee|limitPerPerson|PRESALE_ONLY/);
});

test('SCR-048 요청한 이름으로 찾아 하나도 없으면 없다고 알린다', async (t) => {
  const s = await openReviews(t, reviewServer({
    [`GET ${LIST}/prod-1`]: ok(detail(1, { artists: [{ artistId: null, name: '새 밴드' }] })),
    'GET /v1/ops/artists': ok({ items: [], nextCursor: null }),
  }));
  await s.click(s.button('찾기'));
  await s.until(() => s.text().includes("'새 밴드'에 맞는 아티스트가 없습니다"), '없음');
});

test('SCR-048 결과가 없었던 검색어를 누르면 그 말로 찾고, 다른 이름을 그 대상의 판으로 고친다', async (t) => {
  const PUT = '/v1/ops/artists/artist-1/aliases';
  const artist = { artistId: 'artist-1', name: 'LUMEN', version: 3, aliases: ['루멘'] };
  const s = await openReviews(t, reviewServer({
    'GET /v1/ops/search/zero-result-queries': ok({ weekStart: '2026-12-21', minCount: 5, items: [{ query: '루맨', count: 12 }] }),
    'GET /v1/ops/artists': ok({ items: [artist], nextCursor: null }),
    [`PUT ${PUT}`]: ok({ version: 4 }),
  }), '/search-names');
  await s.until(() => s.text().includes('루맨'), '검색어');
  assert.equal(s.server.count('GET', LIST), 0, '이름 관리에서는 승인 목록을 읽지 않는다');
  await s.click(s.all((n) => n.tag === 'button' && n.props.className === 'sr-row')[0]);
  await s.until(() => s.text().includes('LUMEN'), '찾은 아티스트');
  assert.match(s.server.calls.find((c) => c.path === '/v1/ops/artists').query, /q=%EB%A3%A8%EB%A7%A8/);
  await s.click(s.button('다른 이름 고치기'));
  await s.change(s.all((n) => n.id === 'sr-alias-text')[0], '루멘\n루맨');
  await s.click(s.button('저장'));
  assert.ok(s.alerts().includes('사유를 적어 주세요'));
  await s.change(s.all((n) => n.id === 'sr-alias-reason')[0], '자주 틀리게 적는다');
  await s.click(s.button('저장'));
  await s.until(() => s.text().includes("'LUMEN' 이름 정보를 고쳤습니다"), '저장');
  const [sent] = s.server.calls.filter((c) => c.method === 'PUT');
  assert.deepEqual([JSON.parse(sent.body), sent.headers['if-match']], [{ aliases: ['루멘', '루맨'], reason: '자주 틀리게 적는다' }, '"3"']);
  assert.equal(s.server.count('GET', '/v1/ops/artists'), 2, '바뀐 판을 다시 읽는다');
});

test('SCR-048 공연장 고치기는 바꾼 칸만 보내고, 이름을 바꾸면 옛 이름을 남길지 묻는다', async (t) => {
  const place = { placeId: 'place-1', name: '피켓홀', version: 2, aliases: [], address: '서울 1', region: '서울', status: 'ACTIVE' };
  const s = await openReviews(t, reviewServer({
    'GET /v1/ops/search/zero-result-queries': ok({ weekStart: '2026-12-21', minCount: 5, items: [] }),
    'GET /v1/ops/places': ok({ items: [place], nextCursor: null }),
    'PATCH /v1/ops/places/place-1': ok({ version: 3 }),
  }), '/search-names?kind=place&q=피켓');
  await s.until(() => s.text().includes('피켓홀'), '공연장');
  await s.click(s.button('공연장 고치기'));
  await s.change(s.all((n) => n.id === 'sr-place-edit-name')[0], '피켓 아레나');
  await s.change(s.all((n) => n.id === 'sr-place-edit-reason')[0], '이름이 바뀌었다');
  await s.click(s.button('저장'));
  await s.until(() => s.text().includes("'피켓홀' 이름 정보를 고쳤습니다"), '저장');
  const [sent] = s.server.calls.filter((c) => c.method === 'PATCH');
  assert.deepEqual([JSON.parse(sent.body), sent.headers['if-match']], [{ name: '피켓 아레나', keepOldNameAsAlias: true, reason: '이름이 바뀌었다' }, '"2"']);
});

async function reject(s) {
  // 앞의 것은 상태 탭 [반려]다
  await s.click(s.buttons('반려').at(-1));
  await s.change(s.all((n) => n.id === 'sr-reject-reason')[0], '서류가 모자랍니다');
  await s.click(s.buttons('반려').find((b) => b.closest('[role="alertdialog"]')));
}

test('SCR-048-notice 팬이 볼 판매자 고지를 일곱 항목과 중개자 문장으로 미리 보이고, 빈 항목을 알린다', async (t) => {
  const seller = { legalName: '(주)예시공연', representative: '가상인', address: '서울 예시구', phone: '02-0000-0000', email: 'office@example.com', businessRegNo: '000-00-00000', mailOrderReportNo: null, exemptionBasis: null };
  const s = await openReviews(t, reviewServer({ [`GET ${LIST}/prod-1`]: ok(detail(1, { seller })) }));
  const preview = textOf(s.all((n) => n.tag === 'details').find((n) => textOf(n).includes('판매자 고지 미리보기')));
  assert.match(preview, /판매자: \(주\)예시공연\. PEAKET은 통신판매중개자로서 이 공연의 당사자가 아닙니다\. 공연의 개최·변경·취소에 따른 책임은 판매자에게 있고, 예매 취소와 환불은 PEAKET이 처리합니다/);
  assert.match(preview, /비어 있는 항목: 통신판매업 신고번호/);
});
