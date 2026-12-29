// F-07-9 implementation-review follow-up (IR-04, IR-05) behavioural tests for ConnectedPage.
// 진짜 연결 화면을 서버 값 캐시와 함께 열고(shared/lib/test-render.mjs) 서버 대역의 답만 바꿔, 알림과 pendingSellerChange가 바뀌는 차례를 누르며 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { done, openConsolePage, serverOf, status, textOf } from '../../../shared/lib/test-render.mjs';

const CONTRACT = {
  commissionRateBp: 1000,
  guaranteeRateBp: 1000,
  guaranteeKind: 'DEPOSIT',
  validFrom: '2026-10-01T00:00:00.000Z',
  validUntil: null,
  approvalId: null,
};

const SELLER = {
  legalName: '(주)피켓공연',
  representative: '대표자',
  address: '서울 어딘가 1',
  phone: '02-0000-0000',
  email: 'seller@example.test',
  businessRegNo: '123-45-67890',
  mailOrderReportNo: '2026-서울-0001',
};

const PENDING_A = {
  requestId: 'request-a',
  status: 'IN_REVIEW',
  fields: ['representative'],
  requestedAt: '2026-10-15T01:00:00.000Z',
  identityReviewRequired: true,
  changes: [{ field: 'representative', newValue: '새 대표자' }],
  evidenceRef: '등기부 123',
};

const promoter = (promoterId, legalName) => ({ promoterId, legalName, commissionRateBp: 1000, guaranteeRateBp: 1000, contractChangePending: false });

const detailOf = (promoterId, legalName, extra = {}) => ({
  promoterId,
  legalName,
  contract: CONTRACT,
  pendingContractApprovalId: null,
  seller: { ...SELLER, legalName },
  pendingSellerChange: null,
  verifiedAt: '2026-10-01T00:00:00.000Z',
  payoutAccount: null,
  pgRegistration: { tossSellers: [], portonePartnerRegistered: false },
  ...extra,
});

const PATH = '/v1/ops/promoters';
const IDS = ['promoter-a', 'promoter-b', 'promoter-c'];

/** 대역 함수({ data }를 돌려주거나 { status, type }을 던진다)를 HTTP 답으로 */
const answer = (run, code = 200) => async (req) => {
  try {
    return done(code, (await run(req.body ? JSON.parse(req.body) : undefined)).data)();
  } catch (e) {
    if (typeof e.status !== 'number') throw e;
    return status(e.status, e.type, {}, e.extensions)();
  }
};

async function boot(t, api) {
  const server = serverOf({
    [`GET ${PATH}`]: answer(() => api.listOpsPromoters()),
    [`POST ${PATH}`]: answer((body) => api.createOpsPromoter(body), 201),
    ...Object.fromEntries(
      IDS.flatMap((id) => [
        [`GET ${PATH}/${id}`, answer(() => api.getOpsPromoter(id))],
        [`GET ${PATH}/${id}/contract-terms`, answer(() => api.listOpsPromoterContractTerms(id))],
        [`POST ${PATH}/${id}/seller-profile-change-decisions/request-a`, answer((body) => api.createOpsPromoterSellerProfileChangeDecision(id, 'request-a', body))],
      ]),
    ),
  });
  const s = await openConsolePage(t, { server, module: 'pages/partners/ui/ConnectedPage.tsx', name: 'ConnectedPage', url: '/partners' });
  return {
    server,
    tree: s.tree,
    text: s.text,
    bannerTexts: () => s.all((n) => n.getAttribute('role') === 'status' && /\bbanner\b/.test(n.getAttribute('class') ?? '')).map(textOf),
    hasButton: (label) => s.buttons(label).length > 0,
    async clickText(label) {
      const found = s.buttons(label);
      assert.equal(found.length, 1, `button '${label}' count ${found.length}`);
      await s.click(found[0]);
    },
    async fireChange(predicate, value, label) {
      const found = s.all(predicate);
      assert.equal(found.length, 1, `${label} count ${found.length}`);
      await s.change(found[0], value);
    },
  };
}

const baseApi = (promoters, details, overrides = {}) => ({
  async listOpsPromoters() {
    return { data: { items: promoters, nextCursor: null } };
  },
  async getOpsPromoter(id) {
    return { data: details.get(id) ?? detailOf(id, id) };
  },
  async listOpsPromoterContractTerms() {
    return { data: { items: [CONTRACT], nextCursor: null } };
  },
  async createOpsPromoterSellerProfileChangeDecision(promoterId, requestId, body) {
    return {
      data: {
        promoterId,
        requestId,
        status: body.decision,
        decidedAt: '2026-10-16T05:20:00.000Z',
        reason: body.reason,
        reasonCategory: body.reasonCategory ?? null,
      },
    };
  },
  async createOpsPromoter() {
    throw new Error('unexpected createOpsPromoter');
  },
  async createOpsPromoterContractTermChange() {
    throw new Error('unexpected createOpsPromoterContractTermChange');
  },
  ...overrides,
});

const textOfBanner = (text) => text.replace(/\s+/g, ' ').trim();

test('F-07-9 IR-04 승인 뒤 상세 다시 읽기가 503이어도 그 요청을 비우고 알림에 다시 읽기 실패 글을 붙인다', async (t) => {
  const promoters = [promoter('promoter-a', '가 파트너'), promoter('promoter-b', '나 파트너')];
  const details = new Map([['promoter-a', detailOf('promoter-a', '가 파트너', { pendingSellerChange: PENDING_A })]]);
  let detailCalls = 0;
  const api = baseApi(promoters, details, {
    async getOpsPromoter(id) {
      detailCalls++;
      if (id === 'promoter-a' && detailCalls === 1) return { data: details.get('promoter-a') };
      throw { status: 503, type: 'dependency-unavailable' };
    },
  });
  const rt = await boot(t, api);
  assert.match(rt.text(), /가 파트너/);

  await rt.clickText('판매자 정보');
  assert.match(rt.text(), /검토 중인 변경 요청/);
  await rt.clickText('승인');
  await rt.fireChange((n) => n.tag === 'textarea' && n.id === 'seller-review-reason', '증빙을 확인했습니다.', 'internal reason');
  await rt.clickText('승인하기');

  const text = rt.text();
  assert.match(text, /판매자 정보 변경 요청을 승인했습니다\./);
  assert.match(text, /바뀐 정보를 다시 읽지 못했습니다/);
  assert.doesNotMatch(text, /검토 중인 변경 요청/);
  assert.match(text, /검토할 판매자 정보 변경 요청이 없습니다\./);
  assert.equal(rt.hasButton('승인'), false, '승인 단추가 남아 있다');
  assert.equal(rt.hasButton('반려'), false, '반려 단추가 남아 있다');
  assert.match(text, /seller@example\.test/, '같은 파트너의 나머지 상세가 사라졌다');
  assert.match(rt.bannerTexts().map(textOfBanner).join(' '), /바뀐 정보를 다시 읽지 못했습니다/);
});

test('F-07-9 IR-04 다른 사람이 먼저 결정한 409 알림 뒤 상세 다시 읽기가 503이어도 그 알림을 유지하고 다시 읽기 실패 글을 붙인다', async (t) => {
  const promoters = [promoter('promoter-a', '가 파트너'), promoter('promoter-b', '나 파트너')];
  const details = new Map([['promoter-a', detailOf('promoter-a', '가 파트너', { pendingSellerChange: PENDING_A })]]);
  let detailCalls = 0;
  const api = baseApi(promoters, details, {
    async getOpsPromoter(id) {
      detailCalls++;
      if (id === 'promoter-a' && detailCalls === 1) return { data: details.get('promoter-a') };
      throw { status: 503, type: 'dependency-unavailable' };
    },
    async createOpsPromoterSellerProfileChangeDecision() {
      throw { status: 409, type: 'seller-change-decided', extensions: { decidedStatus: 'REJECTED', decidedReasonCategory: 'REGISTRY_MISMATCH' } };
    },
  });
  const rt = await boot(t, api);

  await rt.clickText('판매자 정보');
  await rt.clickText('반려');
  await rt.fireChange((n) => n.tag === 'select' && n.id === 'seller-review-category', 'OTHER', 'rejection category');
  await rt.fireChange((n) => n.tag === 'textarea' && n.id === 'seller-review-reason', '증빙이 다릅니다.', 'internal reason');
  await rt.clickText('반려하기');

  const text = rt.text();
  assert.match(text, /이미 반려된 요청입니다/);
  assert.match(text, /등록 정보와 다름/);
  assert.match(text, /바뀐 정보를 다시 읽지 못했습니다/);
  assert.doesNotMatch(text, /검토 중인 변경 요청/);
  assert.match(text, /검토할 판매자 정보 변경 요청이 없습니다\./);
  assert.match(rt.bannerTexts().map(textOfBanner).join(' '), /이미 반려된 요청입니다/);
});

test('F-07-9 IR-05 다른 파트너를 고르면 앞 파트너의 알림을 비운다', async (t) => {
  const promoters = [promoter('promoter-a', '가 파트너'), promoter('promoter-b', '나 파트너')];
  const details = new Map([
    ['promoter-a', detailOf('promoter-a', '가 파트너', { pendingSellerChange: PENDING_A })],
    ['promoter-b', detailOf('promoter-b', '나 파트너')],
  ]);
  let detailACalls = 0;
  const api = baseApi(promoters, details, {
    async getOpsPromoter(id) {
      if (id === 'promoter-a') {
        detailACalls++;
        return { data: detailACalls === 1 ? details.get('promoter-a') : detailOf('promoter-a', '가 파트너') };
      }
      return { data: details.get(id) };
    },
  });
  const rt = await boot(t, api);

  await rt.clickText('판매자 정보');
  await rt.clickText('승인');
  await rt.fireChange((n) => n.tag === 'textarea' && n.id === 'seller-review-reason', '증빙을 확인했습니다.', 'internal reason');
  await rt.clickText('승인하기');
  assert.ok(rt.bannerTexts().some((t) => t.includes('판매자 정보 변경 요청을 승인했습니다.')), '앞 파트너의 결정 알림이 없다');

  await rt.clickText('나 파트너');
  const after = rt.text();
  assert.doesNotMatch(after, /판매자 정보 변경 요청을 승인했습니다\./);
  assert.equal(rt.bannerTexts().some((t) => t.includes('판매자 정보 변경 요청을 승인했습니다.')), false, '앞 파트너의 알림이 남아 있다');
  assert.match(after, /나 파트너/);
});

test('F-07-9 IR-05 파트너사 등록 성공 글은 새 파트너를 고를 때 남긴다', async (t) => {
  const promoters = [promoter('promoter-a', '가 파트너'), promoter('promoter-b', '나 파트너')];
  const details = new Map([
    ['promoter-a', detailOf('promoter-a', '가 파트너')],
    ['promoter-b', detailOf('promoter-b', '나 파트너')],
  ]);
  const api = baseApi(promoters, details, {
    async createOpsPromoter(body) {
      const created = detailOf('promoter-c', body.legalName);
      promoters.push(promoter('promoter-c', body.legalName));
      details.set('promoter-c', created);
      return { data: created };
    },
  });
  const rt = await boot(t, api);

  await rt.clickText('파트너사 등록');
  for (const [field, value] of [
    ['legalName', '(주)새파트너'],
    ['businessRegNo', '1234567891'],
    ['representative', '김대표'],
    ['address', '서울시 중구 1'],
    ['phone', '02-0000-0001'],
    ['email', 'seller@example.test'],
  ]) await rt.fireChange((n) => n.tag === 'input' && n.id === `promoter-create-${field}`, value, `create ${field}`);
  await rt.clickText('등록');

  const text = rt.text();
  assert.ok(rt.bannerTexts().some((t) => t.includes('파트너사와 첫 계약을 등록했습니다.')), '등록 성공 알림이 사라졌다');
  assert.match(text, /\(주\)새파트너/);
});

test('FE-T50 파트너사 화면은 목록·상세·이력을 1번씩만 읽고, 고른 파트너를 바꿔도 목록을 다시 묻지 않는다', async (t) => {
  const promoters = [promoter('promoter-a', '가 파트너'), promoter('promoter-b', '나 파트너')];
  const rt = await boot(t, baseApi(promoters, new Map([['promoter-b', detailOf('promoter-b', '나 파트너')]])));
  await rt.clickText('나 파트너');
  assert.deepEqual(
    [PATH, `${PATH}/promoter-a`, `${PATH}/promoter-a/contract-terms`, `${PATH}/promoter-b`, `${PATH}/promoter-b/contract-terms`].map((path) => rt.server.count('GET', path)),
    [1, 1, 1, 1, 1],
  );
});

test('FE-T50 계약 이력을 읽지 못하면 계약 기간이 없다고 적지 않는다', async (t) => {
  const rt = await boot(t, baseApi([promoter('promoter-a', '가 파트너')], new Map(), {
    async listOpsPromoterContractTerms() {
      throw { status: 404, type: 'not-found' };
    },
  }));
  assert.match(rt.text(), /변경 이력을 불러오지 못했습니다/);
  assert.doesNotMatch(rt.text(), /계약 기간이 없습니다/);
});
