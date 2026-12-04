// PRF-175-FIX FX-09(시험 담당 claude-wave-cs-test-prf175fix, 계획 docs/review/plans/PRF-175-FIX.md §1 D9·§3 '화면 errorOf(e, context?)'·§4).
// SCR-045 시스템 잘못 환불 패널의 오류 글: 지금은 환불 경로의 409가 모두 '이미 해결한 건입니다', 404가 '없는 건입니다', 403이 처리함 역할 안내라
// 남은 금액 없음·건 종류 아님·대상 주문 없음·cs_lead 전용을 가리지 못한다(PRF-175 넘길 결함 4).
// 정본: ADR-0423 결정 5 표(화면 글 [가정], 구현이 d5 §7.6 SCR-045 상태 표 '먼저 고친 건' 뒤에 '시스템 잘못 환불 거절' 행으로 옮긴다). 글은 표의 칸 그대로다.
// 맥락을 주지 않은 errorOf는 지금 글 그대로다(d5 §7.6 '먼저 고친 건'·'없는 건'·'viewer', live.test.mjs가 본다).
// 시험 리뷰 TR-12(review-fix): 맥락은 글만 바꾸고 종류(kind)의 HTTP 갈래는 그대로다(409 해결됨 resolved·404 not-found·403 forbidden, 결정 5 표가 kind를 새로 정하지 않음).
// 결정 5 표 밖의 답(다른 409·422·503)은 맥락이 있어도 맥락 없는 답과 같다.
// 시험 이의 9 판단(ADR-0423 결정 5 '이 표는 시스템 잘못 환불 패널의 글이다', 계획 §3 'errorOf(e, context?: 'system-refund')'·§9-13): 맥락은 'system-refund' 하나이고
// 'cancellation-decision' 맥락은 두지 않는다. FLAGGED 취소 결정 패널의 오류 글은 정하지 않고 지금 글(맥락 없는 errorOf) 그대로다(세부 5 끝).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { errorOf } from './live.ts';

const P = 'https://problems.peaket.example/';

test('P-T39 ④ PRF-175-FIX FX-09 세부 1 시스템 잘못 환불 맥락의 다섯 답은 ADR-0423 결정 5의 글이다', () => {
  const rows = [
    [{ status: 409, type: `${P}case-already-resolved` }, '이미 해결한 건입니다. 이 건의 환불 승인 업무는 승인 업무 화면에서 확인해 주세요'],
    [{ status: 409, type: `${P}case-nothing-to-refund` }, '환급할 남은 금액이 없습니다. 이미 환급했거나 보상으로 결제를 취소한 주문입니다. 결제사 기록을 확인한 뒤 결과 메모를 적어 건을 닫아 주세요'],
    [{ status: 409, type: `${P}case-not-refundable` }, '이 건 종류에는 시스템 잘못 환불이 없습니다'],
    [{ status: 404, type: `${P}approval-target-not-found` }, '대상 주문을 찾지 못해 환불을 요청할 수 없습니다. 건의 대상 주문을 확인해 주세요'],
    [{ status: 403, type: `${P}forbidden` }, '시스템 잘못 환불 요청은 CS 책임자(cs_lead)가 합니다'],
  ];
  for (const [problem, text] of rows) assert.equal(errorOf(problem, 'system-refund').text, text, `${problem.status} ${problem.type}`);
  // 다섯 글은 서로 다르다(한 글로 뭉치지 않는다)
  assert.equal(new Set(rows.map(([problem]) => errorOf(problem, 'system-refund').text)).size, 5);
});

test('P-T39 ④ PRF-175-FIX FX-09 세부 2 서버가 type을 접두어 없이 보내도 같은 글이다(errorOf의 type 읽기와 같다)', () => {
  assert.equal(errorOf({ status: 409, type: 'case-nothing-to-refund' }, 'system-refund').text, '환급할 남은 금액이 없습니다. 이미 환급했거나 보상으로 결제를 취소한 주문입니다. 결제사 기록을 확인한 뒤 결과 메모를 적어 건을 닫아 주세요');
  assert.equal(errorOf({ status: 404, type: 'approval-target-not-found' }, 'system-refund').text, '대상 주문을 찾지 못해 환불을 요청할 수 없습니다. 건의 대상 주문을 확인해 주세요');
});

test('P-T39 ④ PRF-175-FIX FX-09 세부 3 맥락이 없는 409·404·403은 지금 글 그대로다(회귀, d5 §7.6 먼저 고친 건·없는 건·viewer)', () => {
  assert.deepEqual(errorOf({ status: 409, type: `${P}case-nothing-to-refund` }), { kind: 'resolved', text: '이미 해결한 건입니다' });
  assert.deepEqual(errorOf({ status: 409, type: `${P}case-already-resolved` }), { kind: 'resolved', text: '이미 해결한 건입니다' });
  assert.deepEqual(errorOf({ status: 404, type: `${P}approval-target-not-found` }), { kind: 'not-found', text: '없는 건입니다' });
  assert.deepEqual(errorOf({ status: 403, type: `${P}forbidden` }), { kind: 'forbidden', text: 'CS 처리함은 CS 담당자와 operator·commander가 씁니다' });
});

test('P-T39 ④ PRF-175-FIX FX-09 세부 4 맥락은 글만 바꾸고 종류는 그대로다: 409 case-already-resolved는 resolved, 404 approval-target-not-found는 not-found, 403은 forbidden(시험 리뷰 TR-12)', () => {
  assert.equal(errorOf({ status: 409, type: `${P}case-already-resolved` }, 'system-refund').kind, 'resolved');
  assert.equal(errorOf({ status: 404, type: `${P}approval-target-not-found` }, 'system-refund').kind, 'not-found');
  assert.equal(errorOf({ status: 403, type: `${P}forbidden` }, 'system-refund').kind, 'forbidden');
  // 글은 맥락 글이다(종류만 같고 글이 지금 글로 돌아가지 않는다)
  assert.notEqual(errorOf({ status: 403, type: `${P}forbidden` }, 'system-refund').text, errorOf({ status: 403, type: `${P}forbidden` }).text);
});

test('P-T39 ④ PRF-175-FIX FX-09 세부 5 결정 5 표 밖의 답(다른 409·422·503·400)은 시스템 잘못 환불 맥락에서도 맥락 없는 답과 같고, FLAGGED 취소 결정 패널의 409는 맥락 없이 지금 글 그대로다(회귀, 시험 리뷰 TR-12·시험 이의 9)', () => {
  for (const problem of [
    { status: 409, type: `${P}idempotency-request-in-progress` },
    { status: 409, type: `${P}case-action-not-applicable` },
    { status: 422, type: `${P}case-result-note-required` },
    { status: 503, type: `${P}approval-link-unavailable` },
    { status: 400, type: `${P}invalid-body` },
  ]) {
    assert.deepEqual(errorOf(problem, 'system-refund'), errorOf(problem), `${problem.status} ${problem.type}`);
  }
  // FLAGGED 취소 결정(POST /v1/ops/cases/{caseId}/cancellation-decision)의 409는 결정 5 표 밖이라 맥락이 있어도 같고,
  // 그 패널은 맥락 없이 부르므로 지금 글('먼저 고친 건') 그대로다(ADR-0423 결정 5 '지금 글 그대로 둔다')
  for (const type of ['case-already-resolved', 'case-not-flagged', 'case-cancellation-not-voidable', 'case-entry-record-missing', 'case-cancellation-void-failed']) {
    const problem = { status: 409, type: `${P}${type}` };
    assert.deepEqual(errorOf(problem), { kind: 'resolved', text: '이미 해결한 건입니다' }, type);
    if (type !== 'case-already-resolved') assert.deepEqual(errorOf(problem, 'system-refund'), errorOf(problem), type);
  }
});
