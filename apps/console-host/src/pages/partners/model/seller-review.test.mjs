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
  assert.equal(validateSellerDecision(''), '승인하거나 반려한 사유를 적어 주세요.');
  assert.equal(validateSellerDecision('   '), '승인하거나 반려한 사유를 적어 주세요.');
  assert.equal(validateSellerDecision('가'.repeat(500)), undefined);
  assert.equal(validateSellerDecision('가'.repeat(501)), '사유는 500자 이하여야 합니다.');
  assert.deepEqual(sellerDecisionBody('APPLIED', '  사업자등록증과 대조  '), { decision: 'APPLIED', reason: '사업자등록증과 대조' });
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
