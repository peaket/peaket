// F-07-9 T1 LCH-170 SCR-020 판매자 정보 실제 판의 화면 모델.
// 정본: d5 §6.1 ⑧(7항목·마지막 확인·검토 중), openapi SellerProfile·SellerChangeRequest·SellerChangeRequestState,
// settlement §3·§6(정산 주체), ASVS settlement 14.2.6(계좌는 은행·끝 4자리만).
// 값은 정본 문장·화면 규칙으로 적고 구현 상수를 가져오지 않는다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
  assert.doesNotMatch(nameOnly, /판매자 정보를 다시 확인합니다/);
  assert.match(sellerChangeSuccessText(state()), /판매자 정보를 다시 확인합니다/);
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

// ---- 변경 요청의 결과(F-07-9-partner-result, settlement §6·§13 J-T45 ⑦, d5 §6.1, ADR-0460) ----

// 새 함수는 이름공간으로 꺼낸다(없으면 파일이 아니라 시험마다 실패한다)
const model = await import('./seller-live.ts');

/** settlement §6 범주 표의 코드 → 파트너에게 보이는 글. 화면 글이 정본과 어긋나면 여기서 드러난다 */
const CANON = (() => {
  const doc = readFileSync(new URL('../../../../../../docs/features/settlement.md', import.meta.url), 'utf8');
  const at = doc.indexOf('| 코드 | 운영자가 고르는 때 | 파트너에게 보이는 글 |');
  assert.ok(at > 0, 'settlement §6의 사유 범주 표가 없다');
  const rows = [...doc.slice(at, doc.indexOf('어느 결과를 보이나', at)).matchAll(/^\s*\| `([A-Z_]+)` \| [^|]+ \| ([^|]+) \|$/gm)];
  return new Map(rows.map((m) => [m[1], m[2].trim()]));
})();
const CODES = ['EVIDENCE_MISSING', 'EVIDENCE_MISMATCH', 'REGISTRY_MISMATCH', 'DIFFERENT_BUSINESS', 'OTHER'];
const NO_CATEGORY = '사유 범주가 남아 있지 않습니다. 파트너 지원에 문의해 주세요';

const outcome = (over = {}) => ({
  requestId: 'req-1',
  status: 'REJECTED',
  fields: ['legalName', 'representative'],
  requestedAt: '2026-10-15T01:00:00.000Z',
  decidedAt: '2026-10-16T05:20:00.000Z',
  reasonCategory: 'EVIDENCE_MISMATCH',
  ...over,
});
const withDecision = (lastDecision, pendingChange = null) => ({ seller, verifiedAt: null, pendingChange, lastDecision });

test('J-T45 ⑦ LCH-170 다섯 범주의 글은 settlement §6 표와 같다', () => {
  assert.deepEqual([...CANON.keys()], CODES);
  for (const code of CODES) assert.equal(model.sellerRejectionText(code), CANON.get(code), code);
});

test('J-T45 ⑦ LCH-170 모르는 범주는 OTHER의 글이고 범주가 없으면 §6의 글이며 코드 이름을 보이지 않는다', () => {
  for (const unknown of ['NEW_CATEGORY', 'evidence_missing', '', 'toString', '__proto__']) assert.equal(model.sellerRejectionText(unknown), CANON.get('OTHER'), unknown);
  assert.equal(model.sellerRejectionText(null), NO_CATEGORY);
  for (const value of [...CODES, null, 'NEW_CATEGORY']) assert.doesNotMatch(model.sellerRejectionText(value), /[A-Z]{3,}_|NEW_|OTHER/);
});

test('J-T45 ⑦ LCH-170 다시 요청 안내는 고치면 풀리는 범주와 옛 반려에만 붙는다', () => {
  for (const category of ['EVIDENCE_MISSING', 'EVIDENCE_MISMATCH', 'REGISTRY_MISMATCH', null]) assert.equal(model.sellerRejectionRetryable(category), true, String(category));
  for (const category of ['DIFFERENT_BUSINESS', 'OTHER', 'NEW_CATEGORY', '', 'toString', '__proto__']) assert.equal(model.sellerRejectionRetryable(category), false, category);
});

test('J-T45 ⑦ LCH-170 반려는 배지·결정 시각·항목·범주의 글이고 승인은 반영 시각과 항목이다(KST)', () => {
  assert.deepEqual(model.lastDecisionView(withDecision(outcome())), {
    kind: 'rejected',
    badgeText: '반려 · 10/16 결정',
    decidedAtText: '10/16(금) 14:20 KST',
    fieldsText: '상호 · 대표자',
    reasonText: CANON.get('EVIDENCE_MISMATCH'),
  });
  assert.deepEqual(model.lastDecisionView(withDecision(outcome({ status: 'APPLIED', reasonCategory: null, fields: ['phone'] }))), {
    kind: 'applied',
    badgeText: null,
    decidedAtText: '10/16(금) 14:20 KST',
    fieldsText: '전화',
    reasonText: null,
  });
  // UTC로는 전날인 시각도 KST 날짜로 적는다. 범주가 없는 옛 반려는 §6의 글이다
  const midnight = model.lastDecisionView(withDecision(outcome({ decidedAt: '2026-10-15T15:00:00.000Z', reasonCategory: null })));
  assert.equal(midnight.badgeText, '반려 · 10/16 결정');
  assert.equal(midnight.decidedAtText, '10/16(금) 00:00 KST');
  assert.equal(midnight.reasonText, NO_CATEGORY);
});

test('J-T45 ⑦ LCH-170 검토 중 요청이 함께 오거나 결과가 없거나 이전 판 응답이면 결과를 보이지 않는다', () => {
  assert.equal(model.lastDecisionView(withDecision(outcome(), state())), null);
  assert.equal(model.lastDecisionView(withDecision(null)), null);
  assert.equal(model.lastDecisionView({ seller, verifiedAt: null, pendingChange: null }), null);
});
