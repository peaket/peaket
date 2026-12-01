// F-07-9 T1 LCH-170 SCR-020 판매자 정보 실제 판의 화면 모델.
// 정본: d5 §6.1 ⑧(7항목·마지막 확인·검토 중), openapi SellerProfile·SellerChangeRequest·SellerChangeRequestState,
// settlement §3·§6(정산 주체), ASVS settlement 14.2.6(계좌는 은행·끝 4자리만).
// 값은 정본 문장·화면 규칙으로 적고 구현 상수를 가져오지 않는다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  SELLER_PROFILE_FIELDS,
  payoutAccountText,
  pendingChangeView,
  sellerChangeBody,
  sellerChangeDraftError,
  sellerChangeProblemMessage,
  sellerChangeSuccessText,
  sellerFieldLabel,
  sellerNameOf,
  sellerProfileRows,
  verifiedAtText,
} from './seller-live.ts';

const seller = {
  legalName: '(주)피켓공연',
  representative: '대표자',
  address: '서울 어딘가 1',
  phone: '02-0000-0000',
  email: 'seller@example.test',
  businessRegNo: '123-45-67890',
  mailOrderReportNo: '2026-서울-0001',
};

const state = (over = {}) => ({
  requestId: 'req-1',
  status: 'IN_REVIEW',
  fields: ['representative'],
  requestedAt: '2026-10-15T01:00:00.000Z',
  identityReviewRequired: true,
  ...over,
});

test('F-07-9 T1-03 LCH-170 판매자 신원정보 7항목은 상호·대표자·주소·전화·전자우편·사업자등록번호·통신판매업 신고번호 순서다', () => {
  assert.deepEqual(
    SELLER_PROFILE_FIELDS.map((f) => f.label),
    ['상호', '대표자', '주소', '전화', '전자우편', '사업자등록번호', '통신판매업 신고번호'],
  );
  assert.deepEqual(
    sellerProfileRows(seller).map((r) => r.value),
    ['(주)피켓공연', '대표자', '서울 어딘가 1', '02-0000-0000', 'seller@example.test', '123-45-67890', '2026-서울-0001'],
  );
});

test('F-07-9 T1-03 LCH-170 빈 칸은 확인 필요로 두고, 통신판매업 신고번호가 없으면 면제 근거를 그 줄에 쓴다', () => {
  const rows = sellerProfileRows({ ...seller, representative: null, address: '  ', phone: '', mailOrderReportNo: null, exemptionBasis: '소규모 판매자' });
  assert.equal(rows.find((r) => r.field === 'representative')?.value, '확인 필요');
  assert.equal(rows.find((r) => r.field === 'address')?.value, '확인 필요');
  assert.equal(rows.find((r) => r.field === 'phone')?.value, '확인 필요');
  assert.equal(rows.find((r) => r.field === 'mailOrderReportNo')?.value, '면제 근거: 소규모 판매자');
  assert.equal(sellerProfileRows({ ...seller, mailOrderReportNo: null, exemptionBasis: undefined }).find((r) => r.field === 'mailOrderReportNo')?.value, '확인 필요');
});

test('F-07-9 T1-04 LCH-170 마지막 확인·검토 중 요청 시각은 KST M/D이고, 검토 중 항목은 한글 이름으로 보인다', () => {
  assert.equal(verifiedAtText('2026-10-01T00:00:00.000Z'), '10/1');
  assert.equal(verifiedAtText(null), '아직 확인 전');
  assert.equal(verifiedAtText('설명할 수 없는 값'), '아직 확인 전');
  const view = pendingChangeView(state({ fields: ['legalName', 'representative'], identityReviewRequired: true }));
  assert.equal(view.requestedAtText, '10/15');
  assert.equal(view.fieldsText, '상호 · 대표자');
  assert.equal(view.identityReviewRequired, true);
  assert.equal(pendingChangeView(state({ fields: [], identityReviewRequired: false })).fieldsText, '—');
  assert.equal(pendingChangeView(state({ fields: ['unknownField'] })).fieldsText, '알 수 없는 항목');
});

test('F-07-9 T1-05 LCH-170 변경 요청 본문은 체크한 항목만 앞뒤 공백을 지워 보내고, 빈 근거는 칸을 뺀다', () => {
  const body = sellerChangeBody({ values: { legalName: '  (주)새이름  ', representative: '   ' }, evidenceRef: '  등기부 123  ' });
  assert.deepEqual(body, { changes: [{ field: 'legalName', newValue: '(주)새이름' }], evidenceRef: '등기부 123' });
  assert.deepEqual(sellerChangeBody({ values: { representative: '새 대표자' }, evidenceRef: '' }), { changes: [{ field: 'representative', newValue: '새 대표자' }] });

  assert.equal(sellerChangeDraftError({ values: {} }), '바꿀 항목과 새 값을 하나 이상 적어 주세요');
  assert.equal(sellerChangeDraftError({ values: { representative: '  ' } }), '대표자의 새 값을 적어 주세요');
  assert.equal(sellerChangeDraftError({ values: { representative: '새 대표자' }, evidenceRef: 'x'.repeat(501) }), '근거 서류 참조는 500자 안으로 적어 주세요');
  assert.equal(sellerChangeDraftError({ values: { representative: '새 대표자' }, evidenceRef: '등기부 123' }), null);
});

test('F-07-9 T1-06 LCH-170 403·409·422 안내 글은 역할·검토 중·형식을 구분하고 서버 원문을 싣지 않는다', () => {
  assert.equal(sellerChangeProblemMessage({ status: 403, type: 'partner-admin-required' }), '변경 요청은 파트너 관리자만 할 수 있습니다');
  assert.match(sellerChangeProblemMessage({ status: 409, type: 'seller-change-pending' }), /이미 검토 중인 변경 요청/);
  assert.equal(sellerChangeProblemMessage({ status: 422, type: 'seller-change-invalid', detail: 'email 형식이 맞지 않습니다' }), '바꿀 항목과 새 값의 형식을 확인해 주세요');
  assert.match(sellerChangeProblemMessage({ status: 503, type: 'about:blank' }), /잠시 뒤 다시 시도/);
  assert.doesNotMatch(sellerChangeProblemMessage({ status: 422, type: 'seller-change-invalid', detail: 'email 형식이 맞지 않습니다' }), /email/);
});

test('F-07-9 T1-06 LCH-170 상호·대표자를 바꾼 접수 안내에는 판매자 정보 재확인(POL-039)이 붙는다', () => {
  const nameOnly = sellerChangeSuccessText(state({ fields: ['phone'], identityReviewRequired: false }));
  assert.match(nameOnly, /변경 요청을 접수했습니다/);
  assert.match(nameOnly, /확인이 끝날 때까지 지금 정보가 공연 상세와 결제 화면에 보입니다/);
  assert.doesNotMatch(nameOnly, /POL-039/);
  assert.match(sellerChangeSuccessText(state()), /POL-039/);
});

test('F-07-9 T1-07 LCH-170 [ASVS v5.0.0-14.2.6] 정산 계좌 한 줄은 은행 이름과 끝 4자리만 쓰고 전체 번호를 만들지 않는다', () => {
  const banks = { '20': '우리은행' };
  assert.equal(payoutAccountText({ bankCode: '20', payoutAccountLast4: '1234', holderVerified: true, holdUntil: null, agencySyncPending: false, version: 1 }, banks), '우리은행 ****1234 · 예금주 확인 완료');
  assert.equal(payoutAccountText({ bankCode: '99', payoutAccountLast4: '1234', holderVerified: false, holdUntil: null, agencySyncPending: false, version: 1 }, banks), '은행 코드 99 ****1234 · 예금주 확인 전');
  assert.equal(payoutAccountText({ bankCode: '20', payoutAccountLast4: '12', holderVerified: true, holdUntil: null, agencySyncPending: false, version: 1 }, banks), '아직 정산 계좌가 없습니다');
  assert.equal(payoutAccountText({ bankCode: null, payoutAccountLast4: null, holderVerified: false, holdUntil: null, agencySyncPending: false, version: 0 }, banks), '아직 정산 계좌가 없습니다');
  assert.equal(payoutAccountText(null, banks), '정산 계좌를 불러오지 못했습니다');
});

test('F-07-9 T1-07 LCH-170 판매자 상호는 앞뒤 공백을 지우고, 없으면 빈 문자열이라 고지가 접두사를 빼게 한다', () => {
  assert.equal(sellerNameOf({ seller: { ...seller, legalName: '  (주)피켓공연  ' }, verifiedAt: null, pendingChange: null }), '(주)피켓공연');
  assert.equal(sellerNameOf({ seller: { ...seller, legalName: '   ' }, verifiedAt: null, pendingChange: null }), '');
  assert.equal(sellerNameOf(null), '');
  assert.equal(sellerFieldLabel('legalName'), '상호');
  assert.equal(sellerFieldLabel('unknown'), '알 수 없는 항목');
});
