// F-07-9 T1-07 SCR-065 판매자 정보 변경 검토의 순수 함수 시험.
// 현재 값↔바꿀 값, 7항목 이름, 역할, 사유 1~500자, 오류 문구를 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SELLER_FIELD_LABELS,
  canDecideSellerChange,
  decisionLabel,
  sellerChangeRows,
  sellerDecisionBody,
  sellerReviewProblemMessage,
  validateSellerDecision,
} from './seller-review.ts';

const ROOT = fileURLToPath(new URL('../../../../../../', import.meta.url));
const OPENAPI = readFileSync(join(ROOT, 'docs/api/openapi.yaml'), 'utf8');

test('F-07-9 T1-07_검토_행은_요청_차례대로_현재_값과_바꿀_값을_짝짓는다', () => {
  const rows = sellerChangeRows(
    { legalName: '(주)피켓공연', phone: null, email: 'seller@example.test' },
    [
      { field: 'legalName', newValue: '(주)피켓공연 새이름' },
      { field: 'phone', newValue: '02-1111-2222' },
      { field: 'email', newValue: 'new-seller@example.test' },
    ],
  );
  assert.deepEqual(rows, [
    { field: 'legalName', label: '상호', from: '(주)피켓공연', to: '(주)피켓공연 새이름' },
    { field: 'phone', label: '전화', from: '받지 않음', to: '02-1111-2222' },
    { field: 'email', label: '전자우편', from: 'seller@example.test', to: 'new-seller@example.test' },
  ]);
  assert.deepEqual(sellerChangeRows(null), []);
  assert.deepEqual(sellerChangeRows(null, undefined), []);
});

test('F-07-9 T1-07_7항목_이름과_계약의_field_열거가_같다', () => {
  assert.deepEqual(Object.keys(SELLER_FIELD_LABELS).sort(), ['address', 'businessRegNo', 'email', 'legalName', 'mailOrderReportNo', 'phone', 'representative']);
  for (const field of Object.keys(SELLER_FIELD_LABELS)) assert.ok(OPENAPI.includes(field), `${field}가 계약에 없다`);
  assert.equal(SELLER_FIELD_LABELS.legalName, '상호');
});

test('F-07-9 T1-07_operator와_commander만_결정하고_CS·viewer는_읽기만_한다', () => {
  for (const role of ['operator', 'commander']) assert.equal(canDecideSellerChange(role), true);
  for (const role of ['viewer', 'cs_agent', 'cs_lead']) assert.equal(canDecideSellerChange(role), false);
  assert.equal(decisionLabel('APPLIED'), '승인');
  assert.equal(decisionLabel('REJECTED'), '반려');
});

test('F-07-9 T1-07_사유는_공백을_지우고_1~500자다', () => {
  // 승인은 범주 없이, 반려는 범주를 고른 채로 사유 글만 본다(범주 규칙은 아래 J-T45 ⑧)
  for (const [decision, category] of [['APPLIED', null], ['REJECTED', 'OTHER']]) {
    assert.equal(validateSellerDecision(decision, '', category), '승인하거나 반려한 사유를 적어 주세요.');
    assert.equal(validateSellerDecision(decision, '   ', category), '승인하거나 반려한 사유를 적어 주세요.');
    assert.equal(validateSellerDecision(decision, '가'.repeat(500), category), undefined);
    assert.equal(validateSellerDecision(decision, '가'.repeat(501), category), '사유는 500자 이하여야 합니다.');
  }
  assert.deepEqual(sellerDecisionBody('APPLIED', '  사업자등록증과 대조  ', null), { decision: 'APPLIED', reason: '사업자등록증과 대조' });
});

test('F-07-9 T1-07_오류는_403·404·409·422·400·503을_구분하고_서버_원문을_보이지_않는다', () => {
  assert.match(sellerReviewProblemMessage({ status: 403 }), /operator·commander/);
  assert.match(sellerReviewProblemMessage({ status: 404 }), /찾지 못했습니다/);
  assert.match(sellerReviewProblemMessage({ status: 409, type: 'seller-change-decided' }), /이미 다른 사람이 결정/);
  assert.match(sellerReviewProblemMessage({ status: 409, type: 'other' }), /다른 곳에서 먼저/);
  assert.match(sellerReviewProblemMessage({ status: 422 }), /사유/);
  assert.match(sellerReviewProblemMessage({ status: 400 }), /1~500자/);
  assert.match(sellerReviewProblemMessage({ status: 503 }), /잠시 뒤/);
  assert.doesNotMatch(sellerReviewProblemMessage({ status: 422, title: '서버 원문', detail: '내부 사정' }), /서버 원문|내부 사정/);
});

// ---- 반려 사유 범주(F-07-9-partner-result, settlement §6·§13 J-T45 ⑧, d5 §7.13, ADR-0460) ----

// 새 상수는 이름공간으로 꺼낸다(없으면 파일이 아니라 시험마다 실패한다)
const model = await import('./seller-review.ts');

test('J-T45 ⑧ 고를 수 있는 사유 범주는 settlement §6의 다섯이고 고르는 이름이 붙는다', () => {
  assert.deepEqual(model.SELLER_REJECTION_OPTIONS.map((o) => [o.code, o.label]), [
    ['EVIDENCE_MISSING', '근거 서류 없음'],
    ['EVIDENCE_MISMATCH', '근거 서류와 다름'],
    ['REGISTRY_MISMATCH', '등록 정보와 다름'],
    ['DIFFERENT_BUSINESS', '다른 사업자'],
    ['OTHER', '그 밖의 이유'],
  ]);
  const settlement = readFileSync(join(ROOT, 'docs/features/settlement.md'), 'utf8');
  for (const { code } of model.SELLER_REJECTION_OPTIONS) assert.ok(settlement.includes(`| \`${code}\` |`), `${code}가 settlement §6 표에 없다`);
});

test('J-T45 ⑧ 반려에 범주를 고르지 않으면 범주를 고르라는 글이 나오고, 승인은 범주를 묻지 않는다', () => {
  const missing = validateSellerDecision('REJECTED', '서류가 다릅니다', null);
  assert.equal(typeof missing, 'string');
  assert.match(missing, /사유 범주/);
  assert.equal(validateSellerDecision('REJECTED', '서류가 다릅니다', 'EVIDENCE_MISMATCH'), undefined);
  assert.equal(validateSellerDecision('APPLIED', '서류와 대조했습니다', null), undefined);
});

test('J-T45 ⑧ 반려 본문에는 고른 범주를 싣고 승인 본문에는 칸 자체를 싣지 않는다', () => {
  assert.deepEqual(sellerDecisionBody('REJECTED', '  서류가 다릅니다 ', 'EVIDENCE_MISMATCH'), { decision: 'REJECTED', reason: '서류가 다릅니다', reasonCategory: 'EVIDENCE_MISMATCH' });
  // 반려를 쓰다 승인으로 바꿔 범주가 남아 있어도 보내지 않는다
  for (const left of [null, 'OTHER']) assert.equal('reasonCategory' in sellerDecisionBody('APPLIED', '대조했습니다', left), false);
});

test('J-T45 ⑧ 서버의 seller-change-category-invalid는 사유 글 오류와 다른 안내 글이다', () => {
  const category = sellerReviewProblemMessage({ status: 422, type: 'seller-change-category-invalid', title: '서버 원문' });
  assert.match(category, /사유 범주/);
  assert.doesNotMatch(category, /서버 원문/);
  assert.notEqual(category, sellerReviewProblemMessage({ status: 422, type: 'seller-change-reason-required' }));
});
