// SCR-065 계약 변경·판매자 검토를 실제로 누르고, 다른 파트너를 골랐을 때 남는 것을 본다(F-07-9 T2-12, J-T45 ⑧, RV-03, ADR-0606).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { done, held, nameOf, offline, ok, openConsolePage, serverOf, status, textOf } from '../../../shared/lib/test-render.mjs';

const PATH = '/v1/ops/promoters';
const A = `${PATH}/promoter-a`;
const B = `${PATH}/promoter-b`;
const CHANGE = `${A}/contract-term-changes`;
const DECIDE = `${A}/seller-profile-change-decisions/request-a`;
const CONTRACT = { commissionRateBp: 1000, guaranteeRateBp: 1000, guaranteeKind: 'DEPOSIT', validFrom: '2026-10-01T00:00:00.000Z', validUntil: null, approvalId: null };
const requestOf = (requestId) => ({ requestId, status: 'IN_REVIEW', requestedAt: '2026-10-15T01:00:00.000Z', identityReviewRequired: true, changes: [{ field: 'representative', newValue: '새 대표자' }], evidenceRef: '등기부 123' });
const detail = (id, legalName, over = {}) => ({
  promoterId: id,
  legalName,
  contract: CONTRACT,
  pendingContractApprovalId: null,
  seller: { legalName, representative: '대표자' },
  pendingSellerChange: requestOf(`request-${id.at(-1)}`),
  verifiedAt: null,
  payoutAccount: null,
  pgRegistration: { tossSellers: [], portonePartnerRegistered: false },
  ...over,
});
const row = (promoterId, legalName) => ({ promoterId, legalName, commissionRateBp: 1000, guaranteeRateBp: 1000, contractChangePending: false });

/** 두 파트너가 있고 첫 파트너를 고른 화면 */
async function openPartners(t, routes = {}) {
  const terms = ok({ items: [CONTRACT], nextCursor: null });
  const server = serverOf({
    [`GET ${PATH}`]: ok({ items: [row('promoter-a', '가 파트너'), row('promoter-b', '나 파트너')], nextCursor: null }),
    [`GET ${A}`]: ok(detail('promoter-a', '가 파트너')),
    [`GET ${B}`]: ok(detail('promoter-b', '나 파트너')),
    [`GET ${A}/contract-terms`]: terms,
    [`GET ${B}/contract-terms`]: terms,
    ...routes,
  });
  const s = await openConsolePage(t, { server, module: 'pages/partners/ui/ConnectedPage.tsx', name: 'ConnectedPage', url: '/partners' });
  await s.until(() => s.text().includes('지금 중개수수료율'), '계약');
  return Object.assign(s, {
    press: (label) => s.click(s.button(label)),
    /** 이름이 이 글로 시작하는 칸. 이름표가 칸을 감싸거나(for 없이) for로 가리킨다 */
    field(label) {
      const wrap = s.all((n) => n.tag === 'label' && textOf(n).startsWith(label))[0];
      assert.ok(wrap, `[${label}] 칸이 없다`);
      return wrap.querySelector('input,textarea,select') ?? s.all((n) => n.id === wrap.getAttribute('for'))[0];
    },
    byId: (id) => s.all((n) => n.id === id)[0],
    notices: () => s.all((n) => n.getAttribute('role') === 'status' && /\bbanner\b/.test(n.getAttribute('class') ?? '')).map((n) => nameOf(n)),
    posts: (path) => server.calls.filter((c) => c.method === 'POST' && c.path === path),
  });
}

test('SCR065_RV-03 계약 변경은 칸을 차례로 확인한 뒤 바꿀 칸만 멱등 키와 함께 보내고, 상세·이력·목록을 다시 읽어 승인 대기를 보인다', async (t) => {
  const s = await openPartners(t, { [`POST ${CHANGE}`]: () => {
    s.server.routes[`GET ${A}`] = ok(detail('promoter-a', '가 파트너', { pendingContractApprovalId: 'approval-1' }));
    return done(202, { approvalId: 'approval-1' })();
  } });
  await s.press('변경 요청');
  const tell = async (text) => {
    await s.press('변경 요청 보내기');
    assert.ok(s.notices().includes(text), `${text}: ${s.notices().join(' | ')}`);
  };
  await tell('바꿀 칸을 하나 이상 골라 주세요.');
  await s.change(s.field('수수료율(%) — '), '101');
  await tell('수수료율은 0~100%로 적어 주세요.');
  await s.change(s.field('수수료율(%) — '), '8.75');
  await tell('변경 사유를 적어 주세요.');
  assert.deepEqual(s.server.writes(), []);
  await s.change(s.field('변경 사유'), ' 재계약 ');
  await tell('변경 요청을 보냈습니다. 요청자가 아닌 총괄 책임자가 승인해야 적용됩니다.');
  const [post, ...more] = s.posts(CHANGE);
  assert.equal(more.length, 0);
  assert.deepEqual(JSON.parse(post.body), { commissionRateBp: 875, reason: '재계약' });
  assert.match(post.headers['idempotency-key'], /^[0-9a-f-]{36}$/);
  assert.deepEqual([A, `${A}/contract-terms`, PATH].map((path) => s.server.count('GET', path)), [2, 2, 2]);
  assert.ok(s.text().includes('계약 변경 승인 대기'));
  assert.equal(s.button('변경 요청').props.disabled, true);
});

test('SCR065 계약 변경이 거절되거나 탭을 오가도 쓰던 값은 남는다', async (t) => {
  const s = await openPartners(t, { [`POST ${CHANGE}`]: status(503, 'dependency-unavailable') });
  await s.press('변경 요청');
  await s.change(s.field('보증 비율(%)'), '20');
  await s.change(s.field('변경 사유'), '재계약');
  await s.press('변경 요청 보내기');
  assert.ok(s.notices().includes('승인 업무 서버에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요.'));
  await s.press('결제사 등록');
  await s.press('계약');
  assert.deepEqual([s.field('보증 비율(%)').value, s.field('변경 사유').value], ['20', '재계약']);
});

test('SCR065 파트너사 등록은 닫았다 다시 열어도 쓰던 값이 남는다', async (t) => {
  const s = await openPartners(t);
  await s.press('파트너사 등록');
  await s.change(s.field('상호'), '(주)새파트너');
  await s.change(s.field('대표자'), '김대표');
  await s.change(s.field('중개수수료율(%)'), '7');
  await s.press('취소');
  await s.press('파트너사 등록');
  assert.deepEqual([s.field('상호').value, s.field('대표자').value, s.field('중개수수료율(%)').value], ['(주)새파트너', '김대표', '7']);
});

test('F-07-9 T2-12 검토 칸이 비면 보내지 않고 첫 오류 칸으로 초점을 옮긴다', async (t) => {
  const s = await openPartners(t);
  await s.press('판매자 정보');
  await s.press('반려');
  await s.press('반려하기');
  assert.equal(s.focused().id, 'seller-review-category');
  await s.change(s.byId('seller-review-category'), 'OTHER');
  await s.press('반려하기');
  assert.equal(s.focused().id, 'seller-review-reason');
  assert.deepEqual(s.server.writes(), []);
});

test('J-T45 ⑧ F-07-9 T2-12 파트너를 바꾸면 고른 범주와 사유를 버리고, 새로 고침이나 탭을 오가는 것으로는 버리지 않는다', async (t) => {
  const s = await openPartners(t);
  await s.press('판매자 정보');
  await s.press('반려');
  await s.change(s.byId('seller-review-category'), 'OTHER');
  await s.change(s.byId('seller-review-reason'), '서류가 다릅니다.');
  await s.press('새로 고침');
  await s.press('계약');
  await s.press('판매자 정보');
  assert.deepEqual([s.byId('seller-review-category').value, s.byId('seller-review-reason').value], ['OTHER', '서류가 다릅니다.']);
  await s.press('나 파트너');
  assert.equal(s.button('판매자 정보').getAttribute('aria-selected'), 'true', '보던 탭을 떠났다');
  assert.equal(s.byId('seller-review-reason'), undefined);
  await s.press('가 파트너');
  assert.equal(s.byId('seller-review-reason'), undefined);
  await s.press('반려');
  assert.deepEqual([s.byId('seller-review-category').value, s.byId('seller-review-reason').value], ['', '']);
});

test('F-07-9 T2-12 결정을 기다리는 사이 다른 파트너를 고르면 늦은 답은 그 화면에 알리지 않고, 새 파트너의 요청은 그 ID로 보낸다', async (t) => {
  const late = held(status(503, 'dependency-unavailable'));
  const NEXT = `${B}/seller-profile-change-decisions/request-b`;
  const s = await openPartners(t, { [`POST ${DECIDE}`]: late, [`POST ${NEXT}`]: status(403, 'forbidden') });
  await s.press('판매자 정보');
  await s.press('승인');
  await s.change(s.byId('seller-review-reason'), '확인했습니다.');
  await s.press('승인하기');
  assert.equal(s.button('반려').props.disabled, true);
  await s.press('나 파트너');
  await s.press('승인');
  await s.change(s.byId('seller-review-reason'), '둘째 확인');
  late.release();
  await s.settle();
  assert.ok(!s.text().includes('잠시 뒤 다시 시도해 주세요'), '앞 파트너의 실패를 여기에 알렸다');
  assert.equal(s.byId('seller-review-reason').value, '둘째 확인');
  await s.press('승인하기');
  assert.deepEqual(s.server.writes(), [`POST ${DECIDE}`, `POST ${NEXT}`]);
  assert.ok(s.alerts().includes('판매자 정보 검토는 운영자·총괄 책임자만 할 수 있습니다.'));
});

// 나누기 전에는 앞 파트너에게 쓰던 수수료율과 사유가 새 파트너의 칸에 그대로 남아 다른 회사로 보낼 수 있었다
test('SCR065 다른 파트너를 고르면 쓰던 계약 변경을 버리고, 앞 파트너의 늦은 답이 새 파트너의 칸을 지우지 않는다', async (t) => {
  const late = held(done(202, { approvalId: 'approval-1' }));
  const s = await openPartners(t, { [`POST ${CHANGE}`]: late });
  await s.press('변경 요청');
  await s.change(s.field('수수료율(%) — '), '8');
  await s.change(s.field('변경 사유'), '가 파트너 재계약');
  await s.press('변경 요청 보내기');
  await s.press('나 파트너');
  assert.ok(!s.text().includes('계약 조건 변경 요청'), '앞 파트너의 변경 칸이 열려 있다');
  await s.press('변경 요청');
  assert.deepEqual([s.field('수수료율(%) — ').value, s.field('변경 사유').value], ['', '']);
  await s.change(s.field('변경 사유'), '나 파트너 재계약');
  assert.equal(s.button('변경 요청 보내기').props.disabled, true, '앞 요청이 가는 중에 또 보낼 수 있다');
  late.release();
  await s.settle();
  assert.equal(s.field('변경 사유').value, '나 파트너 재계약');
});

test('SCR065_RV-03 등록과 계약 변경의 답을 듣지 못해 다시 누르면 같은 멱등 키로 보낸다', async (t) => {
  const s = await openPartners(t, { [`POST ${PATH}`]: offline, [`POST ${CHANGE}`]: offline });
  const keys = (path) => s.posts(path).map((c) => c.headers['idempotency-key']);
  await s.press('파트너사 등록');
  for (const [label, value] of [['상호', '다 파트너'], ['사업자등록번호', '1234567891'], ['대표자', '김대표'], ['사업장 주소', '서울시 중구 1'], ['사업장 전화번호', '02-0000-0001'], ['사업장 이메일', 'seller@example.test']]) await s.change(s.field(label), value);
  const idle = () => s.until(() => !s.all((n) => n.tag === 'button' && n.props.disabled).length, '실패');
  const press = async (label) => { await s.press(label); await idle(); };
  await press('등록');
  const attempts = keys(PATH).length;
  await press('등록');
  assert.ok(keys(PATH).length > attempts);
  assert.equal(new Set(keys(PATH)).size, 1, '같은 파트너사가 두 번 등록될 수 있다');
  await s.change(s.field('상호'), '라 파트너');
  await press('등록');
  assert.equal(new Set(keys(PATH)).size, 2, '바뀐 내용은 새 요청이다');

  await s.press('변경 요청');
  await s.change(s.field('수수료율(%) — '), '8.75');
  await s.change(s.field('변경 사유'), '재계약');
  await press('변경 요청 보내기');
  const changes = keys(CHANGE).length;
  await press('변경 요청 보내기');
  assert.ok(keys(CHANGE).length > changes);
  assert.equal(new Set(keys(CHANGE)).size, 1);
});
