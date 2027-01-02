// F-06-5 SCR-066 실제 호출 시험: 찾기(주문번호→예매번호 재시도)·계정·열람·목록 다섯이 계약 경로로 가는지.
// 전역 fetch만 대역으로 바꾸고 api-client 생성 호출은 진짜를 쓴다.
import { register } from 'node:module';
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeRest, json, problem } from '../../../pages/accounts/model/accounts.test.fakes.mjs';

register('../../../pages/dashboard/ui/board.test.resolve.mjs', import.meta.url);
globalThis.__PREVIEW__ = false;
globalThis.__OPS_API_ORIGIN__ = 'https://ops-api.test';
globalThis.__CONSOLE_BUILD__ = 'mf';

const api = await import('./fans-api.ts');
const { queryClient } = await import('../../../shared/api/query-client.ts');
afterEach(() => queryClient.clear());
/** 화면이 받는 줄과 다음 커서 */
const readPages = async (query, pages = 1) => {
  const data = await queryClient.fetchInfiniteQuery({ ...query, pages });
  return { items: query.select(data), nextCursor: query.getNextPageParam(data.pages.at(-1), data.pages, data.pageParams.at(-1)) };
};
const ACC = '0194f065-0000-7000-8000-00000000000a';

const detail = (over = {}) => ({
  accountId: ACC,
  memberCode: 'PK7-42Q9',
  nickname: '가온',
  status: 'ACTIVE',
  nameMasked: '김**트',
  phoneMasked: '****5678',
  emailMasked: 'f***@example.test',
  identityVerifiedAt: '2026-10-02T12:14:00.000Z',
  loginProviders: ['KAKAO'],
  mergeHistory: [],
  bookingRestriction: null,
  selfRequestCaseIds: ['case-1'],
  ...over,
});

test('F-06-5 ② 회원 코드 모양은 memberCode 하나로 찾고, 숫자 모양은 주문번호 404 뒤 예매번호로 한 번 더 찾는다', async (t) => {
  const rest = fakeRest();
  rest.on('POST', '/v1/ops/fan-lookups', (req) => {
    if (req.body.memberCode === 'PK7-42Q9') return json(200, { accountId: ACC, memberCode: 'PK7-42Q9', nickname: '가온', status: 'ACTIVE', mergedIntoAccountId: null });
    if (req.body.orderNo === '2026120200001') return problem(404, 'not-found');
    if (req.body.reservationNo === '2026120200001') return json(200, { accountId: ACC, memberCode: 'PK7-42Q9', nickname: '가온', status: 'ACTIVE', mergedIntoAccountId: null });
    return problem(400, 'invalid-body');
  });
  rest.install();
  t.after(() => rest.restore());

  const code = await api.searchFan('pk7-42q9');
  assert.equal(code.kind, 'done');
  assert.equal(code.via, '회원 코드');
  assert.equal(rest.sent('POST', '/v1/ops/fan-lookups').length, 1);
  assert.deepEqual(rest.sent('POST', '/v1/ops/fan-lookups')[0].body, { memberCode: 'PK7-42Q9' });
  assert.equal(rest.sent('POST', '/v1/ops/fan-lookups')[0].url.search, '', '찾는 값을 주소에 싣지 않는다');

  const numeric = await api.searchFan('2026120200001');
  assert.equal(numeric.kind, 'done');
  assert.equal(numeric.via, '예매번호');
  const bodies = rest.sent('POST', '/v1/ops/fan-lookups').map((r) => r.body);
  assert.deepEqual(bodies.slice(1), [{ orderNo: '2026120200001' }, { reservationNo: '2026120200001' }]);
});

const hit = (n, over = {}) => ({ accountId: `0194f065-0000-7000-8000-0000000000e${n}`, memberCode: `PKE-000${n}`, nickname: `팬${n}`, status: 'ACTIVE', nameMasked: '김**트', phoneMasked: '****5678', emailMasked: null, ...over });

test('SCR-066 ② 이름·휴대폰 번호·이메일은 본문으로만 찾아, 하나면 그 계정을, 여럿이면 가린 목록을, 없으면 없음을 준다', async (t) => {
  const rest = fakeRest();
  rest.on('POST', '/v1/ops/fan-searches', ({ body }) => {
    if (body.name) return json(200, { items: [hit(1), hit(2)], hasMore: true });
    if (body.phone) return json(200, { items: [hit(1)], hasMore: false });
    return json(200, { items: [], hasMore: false });
  });
  rest.install();
  t.after(() => rest.restore());

  assert.deepEqual(await api.searchFan('김테스트'), { kind: 'many', via: '이름', matches: { items: [hit(1), hit(2)], hasMore: true } });
  assert.deepEqual(await api.searchFan('010-0000-5678'), { kind: 'done', via: '휴대폰 번호', accountId: hit(1).accountId });
  assert.deepEqual(await api.searchFan('none@example.test'), { kind: 'not-found' });
  const sent = rest.sent('POST', '/v1/ops/fan-searches');
  assert.deepEqual(sent.map((r) => r.body), [{ name: '김테스트' }, { phone: '010-0000-5678' }, { email: 'none@example.test' }]);
  assert.deepEqual(sent.map((r) => r.url.search), ['', '', ''], '찾는 값을 주소에 싣지 않는다');
  assert.equal(rest.sent('POST', '/v1/ops/fan-lookups').length, 0, '이름을 주문번호로 다시 묻지 않는다');
});

test('SCR-066 ② 병합된 흡수 계정을 찾으면 대표 계정을 연다', async (t) => {
  const rest = fakeRest();
  rest.on('POST', '/v1/ops/fan-lookups', () => json(200, { accountId: 'acc-old', memberCode: 'PK8-0001', nickname: '흡수', status: 'MERGED', mergedIntoAccountId: ACC }));
  rest.install();
  t.after(() => rest.restore());
  assert.deepEqual(await api.searchFan('PK8-0001'), { kind: 'done', via: '회원 코드', accountId: ACC });
});

test('F-06-5 ② 404가 아닌 오류는 다음 모양을 시도하지 않고 그대로 알린다', async (t) => {
  const rest = fakeRest();
  rest.on('POST', '/v1/ops/fan-lookups', () => problem(403, 'fan-list-forbidden'));
  rest.install();
  t.after(() => rest.restore());
  const r = await api.searchFan('2026120200001');
  assert.equal(r.kind, 'problem');
  assert.equal(r.status, 403);
  assert.match(r.message, /권한/);
  assert.equal(rest.sent('POST', '/v1/ops/fan-lookups').length, 1);
});

test('F-06-5 ③④ 계정 요약·열람은 계약 경로와 본문을 그대로 쓰고 응답을 화면 값으로 바꾼다', async (t) => {
  const rest = fakeRest();
  rest.on('GET', `/v1/ops/fans/${ACC}`, () => json(200, detail()));
  rest.on('POST', `/v1/ops/fans/${ACC}/unmaskings`, (req) => json(200, { name: '김테스트', phone: '+821000005678', email: null, reason: req.body.reason, unmaskedAt: '2026-12-02T05:00:00.000Z' }));
  rest.install();
  t.after(() => rest.restore());

  const d = await queryClient.fetchQuery(api.fanQuery(ACC));
  assert.equal(d.nameMasked, '김**트');
  assert.deepEqual(d.loginProviders, ['KAKAO']);

  const r = await api.revealFan(ACC, { fields: ['NAME', 'PHONE'], reason: '분쟁 접수 #123 확인', orderId: 'order-1' });
  assert.equal(r.kind, 'done');
  assert.equal(r.value.name, '김테스트');
  assert.equal(r.value.reason, '분쟁 접수 #123 확인');
  assert.deepEqual(rest.sent('POST', `/v1/ops/fans/${ACC}/unmaskings`)[0].body, { fields: ['NAME', 'PHONE'], reason: '분쟁 접수 #123 확인', orderId: 'order-1' });
});

test('F-06-5 ④ 410은 보존 기간이 끝났다는 화면 글을 고른다', async (t) => {
  const rest = fakeRest();
  rest.on('POST', `/v1/ops/fans/${ACC}/unmaskings`, () => problem(410, 'retention-ended'));
  rest.install();
  t.after(() => rest.restore());
  const r = await api.revealFan(ACC, { fields: ['NAME'], reason: '분쟁 접수 확인' });
  assert.equal(r.kind, 'problem');
  assert.match(r.message, /보존/);
});

test('F-06-5 ⑤ 목록 다섯은 계약 경로·커서·limit으로 가고 깨진 줄은 버린다', async (t) => {
  const rest = fakeRest();
  rest.on('GET', `/v1/ops/fans/${ACC}/orders`, () => json(200, { items: [{ orderId: 'order-1', orderNo: '2026120200001', amount: 120000, orderedAt: '2026-12-01T00:00:00.000Z' }, { orderNo: 'no-id' }], nextCursor: 'c2' }));
  rest.on('GET', `/v1/ops/fans/${ACC}/tickets`, () => json(200, { items: [{ ticketId: 'ticket-1', title: '가짜 공연' }], nextCursor: null }));
  rest.on('GET', `/v1/ops/fans/${ACC}/transfers`, () => json(200, { items: [{ offerId: 'offer-1', direction: 'SENT', createdAt: '2026-12-01T00:00:00.000Z' }], nextCursor: null }));
  rest.on('GET', `/v1/ops/fans/${ACC}/queue-entries`, () => json(200, { items: [{ eventId: 'event-1', title: '가짜 공연', enteredAt: '2026-12-01T00:00:00.000Z' }], nextCursor: null }));
  rest.on('GET', `/v1/ops/fans/${ACC}/cases`, () => json(200, { items: [{ caseId: 'case-1', kind: 'INQUIRY', status: 'OPEN' }], nextCursor: null }));
  rest.install();
  t.after(() => rest.restore());

  assert.deepEqual(await readPages(api.fanOrdersQuery(ACC)), { items: [{ orderId: 'order-1', orderNo: '2026120200001', reservationNo: null, kind: 'TICKET', title: '', status: '', amount: 120000, orderedAt: '2026-12-01T00:00:00.000Z', buyerNameMasked: null, buyerPhoneMasked: null }], nextCursor: 'c2' });
  assert.equal((await readPages(api.fanTicketsQuery(ACC))).items[0].ticketId, 'ticket-1');
  assert.equal((await readPages(api.fanTransfersQuery(ACC))).items[0].direction, 'SENT');
  assert.equal((await readPages(api.fanQueueQuery(ACC, 'case-1'))).items[0].eventId, 'event-1');
  assert.equal((await readPages(api.fanCasesQuery(ACC))).items[0].kind, 'INQUIRY');

  queryClient.clear();
  await readPages(api.fanOrdersQuery(ACC), 2);
  assert.deepEqual(rest.sent('GET', `/v1/ops/fans/${ACC}/orders`).map((c) => c.query), [{ limit: '50' }, { limit: '50' }, { cursor: 'c2', limit: '50' }]);
  assert.deepEqual(rest.sent('GET', `/v1/ops/fans/${ACC}/queue-entries`)[0].query, { caseId: 'case-1', limit: '50' });
  assert.deepEqual(rest.sent('GET', `/v1/ops/fans/${ACC}/tickets`)[0].query, { limit: '50' });
});

test('FE-T50 팬 조회의 읽기는 모두 값을 들고 있지 않고, 창 초점·재연결로 저절로 묻지 않는다(조회마다 접속기록이 남는다)', () => {
  const queries = [api.fanQuery(ACC), api.fanOrdersQuery(ACC), api.fanTicketsQuery(ACC), api.fanTransfersQuery(ACC), api.fanQueueQuery(ACC, 'case-1'), api.fanCasesQuery(ACC)];
  for (const { staleTime, gcTime, refetchOnWindowFocus, refetchOnReconnect, refetchInterval } of queries) {
    assert.deepEqual({ staleTime, gcTime, refetchOnWindowFocus, refetchOnReconnect, refetchInterval }, { staleTime: 0, gcTime: 0, refetchOnWindowFocus: false, refetchOnReconnect: false, refetchInterval: undefined });
  }
});
