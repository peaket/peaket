// SCR-045 CS 처리함 실제 화면의 값 해석 시험(F-06-2 GAT-280, R-T51 ①③④⑤). 시험 담당 lane3-f062-test.
// 정본: docs/design/d5-screen-blueprint.md §7.6(건 종류 표의 종류 이름, 상태 표의 '기한 1영업일 전·초과'·'빈 화면'·'없는 건'·'먼저 고친 건'·'해결 메모 없음'·'viewer' 글),
// docs/features/transfer-refund.md §11 R-T51(모르는 칸은 버린다, 서버 글은 글자 노드로만), openapi CsCase(dueState ON_TRACK·DUE_SOON·OVERDUE·NONE), docs/api/guidelines.md '동시 수정'(ETag).
// 서버가 실제로 준 응답을 이 해석으로 읽는 시험은 services/ops-svc/test/cs-inbox-screen-link.test.ts·test-int/cs-cases.int.test.ts다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kindLabel } from '../../../entities/cs-case/kind-label.ts';
import { FILTER_KINDS, canActOn, canActOnCategory, casePageOf, caseViewOf, dueBadge, dueGuideFor, dueText, errorOf, filterKindsFor, hasUrgent, ifMatchOf, kstText, statusLabel, versionOfEtag } from './live.ts';
// F-06-7: 새 내보냄(이의 심사 패널 값)은 구현 전에 없으므로 이름공간으로 가져와 시험 몸 안에서 쓴다(없으면 그 시험만 실패)
import * as live from './live.ts';

const CASE = {
  caseId: '0194f062-0000-7000-8000-000000000001',
  kind: 'DISPUTE',
  targetRef: 'inquiry-42',
  category: 'INQUIRY_DISPUTE',
  status: 'OPEN',
  progressDueAt: '2026-11-26T14:30:00.000Z',
  resultDueAt: '2026-12-09T14:30:00.000Z',
  dueState: 'DUE_SOON',
  assignee: null,
  version: 3,
  createdAt: '2026-11-20T14:30:00.000Z',
  resolvedAt: null,
  resultNote: null,
  detail: null,
};

test('R-T51 ① 건 하나는 CsCase 칸만 옮기고 모르는 칸(팬 이름·연락처 등)은 버린다', () => {
  const v = caseViewOf({ ...CASE, payerName: '김피켓', phone: '010-0000-0000', bankAccount: '123', nested: { x: 1 } });
  assert.deepEqual(v, CASE);
  for (const k of ['payerName', 'phone', 'bankAccount', 'nested']) assert.equal(k in v, false, k);
});

test('R-T51 ① 건 ID·종류·상태가 없거나 틀린 행은 그리지 않고, 목록은 그 행만 버린다', () => {
  assert.equal(caseViewOf(null), null);
  assert.equal(caseViewOf([CASE]), null);
  assert.equal(caseViewOf({ ...CASE, caseId: '' }), null);
  assert.equal(caseViewOf({ ...CASE, kind: 7 }), null);
  assert.equal(caseViewOf({ ...CASE, status: 'CLOSED' }), null);
  const page = casePageOf({ items: [CASE, { ...CASE, status: 'X' }, 'row', { ...CASE, caseId: '0194f062-0000-7000-8000-000000000002' }], nextCursor: 'abc', secret: 1 });
  assert.deepEqual(page.items.map((c) => c.caseId), [CASE.caseId, '0194f062-0000-7000-8000-000000000002']);
  assert.equal(page.nextCursor, 'abc');
  assert.deepEqual(Object.keys(page).sort(), ['items', 'nextCursor']);
  assert.deepEqual(casePageOf(undefined), { items: [], nextCursor: null });
  assert.deepEqual(casePageOf({ items: [], nextCursor: '' }), { items: [], nextCursor: null });
});

test('R-T51 ① 기한 상태: 모르는 값은 NONE, 해결된 건은 서버 값과 상관없이 NONE이고, 임박·넘김이 있을 때만 위 배너를 그린다', () => {
  assert.equal(caseViewOf({ ...CASE, dueState: 'LATE' }).dueState, 'NONE');
  assert.equal(caseViewOf({ ...CASE, status: 'RESOLVED', dueState: 'OVERDUE' }).dueState, 'NONE');
  assert.equal(hasUrgent([{ dueState: 'ON_TRACK' }, { dueState: 'NONE' }]), false);
  assert.equal(hasUrgent([{ dueState: 'ON_TRACK' }, { dueState: 'DUE_SOON' }]), true);
  assert.equal(hasUrgent([{ dueState: 'OVERDUE' }]), true);
  assert.equal(hasUrgent([]), false);
  // d5 §7.6 '기한 1영업일 전·초과': warning / overdue. 색만으로 말하지 않게 글이 있다
  assert.equal(dueBadge('DUE_SOON').tone, 'warning');
  assert.equal(dueBadge('NONE', 'RESOLVED').label, '처리 끝', '기한이 있던 건을 해결하면 기한 없음이라고 적지 않는다');
  assert.notEqual(dueBadge('OVERDUE').tone, dueBadge('ON_TRACK').tone);
  for (const s of ['ON_TRACK', 'DUE_SOON', 'OVERDUE', 'NONE']) assert.ok(dueBadge(s).label.length > 0, s);
  assert.equal(new Set(['ON_TRACK', 'DUE_SOON', 'OVERDUE', 'NONE'].map((s) => dueBadge(s).label)).size, 4);
});

test('R-T51 ① 기한 글은 KST 시각이고(진행·결과 있는 것만) 둘 다 없으면 기한 없음이다', () => {
  const text = dueText(CASE);
  // 2026-11-26T14:30Z = 11월 26일 23:30 KST, 2026-12-09T14:30Z = 12월 9일 23:30 KST
  assert.match(text, /^진행 11\. 26\. 23:30 · 결과 12\. 9\. 23:30$/);
  assert.match(dueText({ progressDueAt: null, resultDueAt: '2026-11-22T15:00:00.000Z' }), /^결과 11\. 23\. 00:00$/);
  assert.equal(dueText({ progressDueAt: null, resultDueAt: null }), '기한 없음');
});

test('R-T51 ① 받는 열 종류(ADR-0364 결정 4의 아홉과 ADR-0368 결정 5의 정산 이의)의 이름은 d5 §7.6 건 종류 표의 이름이고 모르는 종류는 따로 보인다', () => {
  const names = {
    REFUND_FAILED: '환급 실패',
    FLAGGED: '이상 표시',
    JUDGEMENT_PENDING: '판정 대기',
    REFUND_ACCOUNT_PENDING: '환불 대기',
    COMPENSATION_PENDING: '배상 대기',
    VERIFICATION_APPEAL: '추가 검증 이의',
    DISPUTE: '분쟁 접수',
    SCANNER_UNREPORTED: '미보고 스캐너',
    APPROVAL_EXECUTION_FAILED: '승인 업무 실행 실패',
    STATEMENT_DISPUTE: '정산 이의',
  };
  for (const [k, v] of Object.entries(names)) assert.equal(kindLabel(k), v, k);
  assert.notEqual(kindLabel('SOMETHING_NEW'), 'SOMETHING_NEW');
  assert.deepEqual(['OPEN', 'IN_PROGRESS', 'RESOLVED'].map(statusLabel), ['열림', '진행 중', '해결']);
});

test('R-T51 ③ ETag 판 읽기("7"·W/"7"·판 10 이상)와 If-Match 값', () => {
  assert.equal(versionOfEtag('"7"'), 7);
  assert.equal(versionOfEtag('W/"7"'), 7);
  assert.equal(versionOfEtag('"10"'), 10);
  for (const bad of [undefined, null, '', '7', '"0"', '"-1"', '"a"', '"7" "8"']) assert.equal(versionOfEtag(bad), null, String(bad));
  assert.equal(ifMatchOf(10), '"10"');
});

test('R-T51 ③④⑤ 서버 오류는 d5 §7.6 상태 표의 글로 바뀐다', () => {
  const P = 'https://problems.peaket.example/';
  assert.deepEqual(errorOf({ status: 412, type: `${P}precondition-failed` }), { kind: 'stale', text: '다른 곳에서 이 건을 먼저 고쳤습니다. 다시 불러온 뒤 고쳐 주세요.' });
  assert.deepEqual(errorOf({ status: 404, type: 'not-found' }), { kind: 'not-found', text: '없는 건입니다' });
  assert.deepEqual(errorOf({ status: 422, type: 'case-result-note-required' }), { kind: 'note-required', text: '결과 메모를 적어 주세요' });
  assert.equal(errorOf({ status: 403, type: 'forbidden' }).kind, 'forbidden');
  assert.equal(errorOf({ status: 403, type: 'case-update-not-allowed' }).kind, 'forbidden');
  assert.equal(errorOf({ status: 409, type: 'case-already-resolved' }).kind, 'resolved');
  assert.equal(errorOf({ status: 428, type: 'precondition-required' }).kind, 'precondition-required');
  assert.equal(errorOf({ status: 422, type: 'case-assignee-invalid' }).kind, 'assignee-invalid');
  assert.equal(errorOf({ status: 400, type: 'invalid-query' }).kind, 'invalid-query');
  assert.equal(errorOf({ status: 503, type: 'authz-unavailable' }).kind, 'unavailable');
  assert.equal(errorOf(undefined).kind, 'other');
});

test('R-T51 ⑤ 처리 버튼: CS 담당자는 CS 건만, operator·commander는 지급·대사·KYC 건만, viewer는 없다', () => {
  for (const role of ['cs_agent', 'cs_lead']) {
    assert.equal(canActOn(role, 'DISPUTE'), true, role);
    assert.equal(canActOn(role, 'STATEMENT_DISPUTE'), true, role);
    assert.equal(canActOn(role, 'PAYOUT_FAILED'), false, role);
  }
  for (const role of ['operator', 'commander']) {
    assert.equal(canActOn(role, 'DISPUTE'), false, role);
    for (const k of ['SELLER_KYC_REQUIRED', 'PAYOUT_ERROR', 'PAYOUT_FAILED', 'PAYOUT_DELAYED', 'PORTONE_PAYOUT_EXECUTION', 'PORTONE_LEDGER_MISMATCH', 'PG_BALANCE_MISMATCH']) assert.equal(canActOn(role, k), true, `${role} ${k}`);
  }
  assert.equal(canActOn('viewer', 'DISPUTE'), false);
  assert.equal(canActOn('viewer', 'PAYOUT_FAILED'), false);
});

// F-06-2 검증 2 놓친 표본 반영(시험 담당 lane3-f062-test): 화면 종류 거르기는 서버가 받는 종류 열과 같다.
// 정본: ADR-0364 결정 4(아홉), ADR-0368 결정 5(정산 이의 STATEMENT_DISPUTE를 받는다), d5 §7.6(CS 담당자에게 지급·대사·KYC 종류는 거르기에도 나오지 않는다, open-items 72번)
// 2026-12-03 소유자 결정: ops-svc ACCEPTED_KINDS가 받는 CS 건 종류(지급·대사·KYC 밖)를 모두 거르기에 둔다 — 미발권·닫힌 주문 과금·문의·소명·알림 미도달·정산 조정 제안
// F-06-4-console(시험 담당 opencode-f064-console-test): 남용 표시(ABUSE_FLAG)는 서버가 받는 종류라 거르기에 있고,
// 시스템이 확인 결과로 닫는 건이라 사람이 배정·진행·해결로 고치지 않는다(ADR-0422 결정 4, d5 §7.6 '남용 표시' 행).
test('R-T51 ① 종류 거르기는 서버가 받는 종류와 같은 집합이고, 지급·대사·KYC 종류는 operator·commander의 거르기에만 있다', () => {
  // UNKNOWN_PAYMENT는 끝나지 않은 매표소 판매다(ADR-0690)
  const accepted = ['REFUND_FAILED', 'UNKNOWN_PAYMENT', 'FLAGGED', 'JUDGEMENT_PENDING', 'REFUND_ACCOUNT_PENDING', 'COMPENSATION_PENDING', 'VERIFICATION_APPEAL', 'DISPUTE', 'SCANNER_UNREPORTED', 'APPROVAL_EXECUTION_FAILED', 'STATEMENT_DISPUTE', 'CONTENT_REPORT', 'RIGHTS_REQUEST', 'TICKET_NOT_ISSUED', 'CHARGED_ON_CLOSED_ORDER', 'INQUIRY', 'MINOR_CONTRACT_CANCEL', 'APPEAL', 'NOTIFICATION_UNDELIVERED', 'SETTLEMENT_ADJUSTMENT_SUGGESTED', 'ABUSE_FLAG', 'FRAUD_OBJECTION_COMPENSATION', 'RETURN_DELAYED', 'KOPIS_REPORT_FAILED'];
  const settlementOps = ['SELLER_KYC_REQUIRED', 'PAYOUT_ERROR', 'PAYOUT_FAILED', 'PAYOUT_DELAYED', 'PORTONE_PAYOUT_EXECUTION', 'PORTONE_LEDGER_MISMATCH', 'PG_BALANCE_MISMATCH'];
  for (const k of [...accepted, ...settlementOps]) assert.notEqual(kindLabel(k), '기타 건', `${k} 이름표`);
  assert.equal(new Set(FILTER_KINDS).size, FILTER_KINDS.length, '겹친 종류');
  for (const role of ['cs_agent', 'cs_lead', '']) assert.deepEqual([...filterKindsFor(role)].sort(), [...accepted].sort(), role);
  for (const role of ['operator', 'commander']) assert.deepEqual([...filterKindsFor(role)].sort(), [...accepted, ...settlementOps].sort(), role);
  // 남용 표시는 시스템 관리 종류다: CS 담당자도 일반 갱신 단추를 그리지 않는다.
  for (const role of ['cs_agent', 'cs_lead']) assert.equal(canActOn(role, 'ABUSE_FLAG'), false, role);
  // 부정 예매 이의 보상은 cs_lead만 처리한다(transfer-refund §7.1)
  for (const role of ['cs_agent', 'cs_lead', 'operator', 'commander']) assert.equal(canActOn(role, 'FRAUD_OBJECTION_COMPENSATION'), role === 'cs_lead', role);
});

test('SCR-045 ① 종류별 기한 줄은 그 역할의 목록에 나오는 종류만 말한다', () => {
  const textFor = (role) => dueGuideFor(role).map(({ due, kinds }) => `${kinds} ${due}`).join(' / ');
  for (const text of ['결제 뒤 미발권, 닫힌 주문에 과금 확인 4시간', '분쟁 접수, 정산 이의 진행 3영업일, 결과 10영업일']) assert.ok(textFor('cs_agent').includes(text), text);
  assert.doesNotMatch(textFor('cs_agent'), /포트원|KYC/);
  assert.match(textFor('operator'), /포트원 원장 불일치.*당일/);
});

test('SCR-045 ② 부정 예매 조치의 실행 실패 건은 commander만 처리하고, operator와 CS 담당자는 처리하지 않는다', () => {
  assert.deepEqual(['commander', 'operator', 'cs_lead', 'cs_agent'].map((role) => canActOnCategory(role, 'APPROVAL_EXECUTION_FAILED', 'FRAUD_ACTION')), [true, false, false, false]);
});

// F-06-4-console 시험 리뷰 RV-04: ?kind 질의는 첫 값만 FILTER_KINDS 안에서 받는다(계획 §2.3·§4).
test('R-T51 ① ?kind 첫 값만 FILTER_KINDS 안에서 받고 마지막 값·모르는 값은 쓰지 않는다', () => {
  assert.equal(typeof live.kindFilterOf, 'function', 'live.ts에 kindFilterOf가 없다(계획 §4)');
  const of = live.kindFilterOf;
  assert.equal(of(['APPEAL', 'DISPUTE']), 'APPEAL');
  // 마지막 값이 아니라 첫 값이다.
  assert.equal(of(['DISPUTE', 'APPEAL']), 'DISPUTE');
  // 첫 값이 FILTER_KINDS 밖이면 두 번째 값으로 대신하지 않는다.
  assert.equal(of(['BAD', 'APPEAL']), '');
  assert.equal(of(['BAD']), '');
  assert.equal(of(['']), '');
  assert.equal(of([]), '');
  assert.equal(of(['appeal']), '');
  for (const kind of FILTER_KINDS) assert.equal(of([kind]), kind);
});

// F-06-7 GAT-280 B-T28 ⑦(시험 담당 lane3-f067-test): SCR-045 이의 심사 패널의 값 해석.
// 정본: openapi CsCaseDetail.verificationAppeal(칸과 값 목록, pid·계정 ID·기기 가명·점수·프로필 판은 없다), docs/design/d5-screen-blueprint.md §7.6
// '추가 검증 이의 상세'(확정 신호 없음·차단 기기 목록·허니팟, 대기 참여 추가 검증 중·통과·끝남)·'이의 반영 중·반영됨'(호출 이름 다섯, 차단 목록 변화 지움·바뀐 것 없음·기기를 찾지 못해 바꾸지 못함,
// 배지 보내는 중·반영됨·반영 실패)·'이의 반영 실패'(danger), bot-defense §12 '결정'(CS 담당자만 결정), openapi 409 case-action-not-applicable.
const need = (name) => {
  assert.equal(typeof live[name], 'function', `live.ts에 ${name}가 없다(계획 §4 화면)`);
  return live[name];
};
const VA = {
  appealId: '0194f067-0000-7000-8000-0000000000a1',
  content: 'AVAILABLE',
  text: '사람입니다 <img src=x onerror=alert(1)>',
  request: 'REVIEW',
  reasonCategory: 'DEVICE_HISTORY',
  receivedAt: '2026-11-20T14:10:00.000Z',
  entryState: 'VERIFYING',
  evidence: { state: 'FOUND', hardSignal: 'BLOCK_LIST', source: 'REALTIME', decidedAt: '2026-11-20T13:58:07.250Z', deviceChallenges: { sent: 11, passed: 3, failed: 7 } },
  decision: { outcome: 'ACCEPTED', decidedBy: '0194f067-0000-7000-8000-0000000000b1', decidedAt: '2026-11-20T15:00:00.000Z', blockListChange: 'REMOVED' },
  reflectState: 'PENDING',
  dispatch: [
    { call: 'APPEAL_COPY', state: 'APPLIED', attempts: 1, lastError: null, updatedAt: '2026-11-20T14:31:00.000Z' },
    { call: 'QUEUE_RESOLVE', state: 'PENDING', attempts: 2, lastError: 'UNAVAILABLE', updatedAt: '2026-11-20T15:00:10.000Z' },
  ],
};

test('B-T28 ⑦ verificationAppealOf는 상세 응답의 verificationAppeal 정본 칸만 옮기고 모르는 칸(pid·계정 ID·점수 등)은 어디서든 버린다', () => {
  const of = need('verificationAppealOf');
  assert.deepEqual(of({ ...CASE, kind: 'VERIFICATION_APPEAL', verificationAppeal: VA }), VA);
  const leaky = {
    ...VA,
    pid: 'pid-secret',
    accountId: '0194f067-0000-7000-8000-0000000000c1',
    evidence: { ...VA.evidence, profileVersion: 918273, score: 0.97, deviceRef: 'k1.' + 'a'.repeat(43) },
    decision: { ...VA.decision, decidedByName: '김담당' },
    dispatch: [{ ...VA.dispatch[0], response: { raw: 1 } }, VA.dispatch[1]],
  };
  const v = of({ ...CASE, kind: 'VERIFICATION_APPEAL', verificationAppeal: leaky });
  assert.deepEqual(v, VA);
  assert.doesNotMatch(JSON.stringify(v), /pid-secret|918273|0\.97|decidedByName|김담당|"response"|k1\./);
});

test('B-T28 ⑦ verificationAppealOf: 칸이 없거나 객체가 아니면 null, 모르는 값은 null로, 모르는 호출 줄은 버린다', () => {
  const of = need('verificationAppealOf');
  assert.equal(of({ ...CASE }), null);
  assert.equal(of({ ...CASE, verificationAppeal: null }), null);
  assert.equal(of({ ...CASE, verificationAppeal: 'x' }), null);
  assert.equal(of(null), null);
  const v = of({ ...CASE, verificationAppeal: { ...VA, entryState: 'FLYING', evidence: { ...VA.evidence, hardSignal: 'MAGIC' }, dispatch: [...VA.dispatch, { call: 'SEND_EMAIL', state: 'APPLIED', attempts: 1, lastError: null, updatedAt: VA.receivedAt }] } });
  assert.equal(v.entryState, null);
  assert.equal(v.evidence.hardSignal, null);
  assert.deepEqual(v.dispatch.map((d) => d.call), ['APPEAL_COPY', 'QUEUE_RESOLVE']);
});

test('B-T28 ⑦ 결정 버튼은 CS 담당자(cs_agent·cs_lead)만 그린다', () => {
  const can = need('canDecideAppeal');
  assert.deepEqual(['cs_agent', 'cs_lead', 'operator', 'commander', 'viewer', ''].map(can), [true, true, false, false, false, false]);
});

test('B-T28 ⑦ 확정 신호·대기 참여·차단 목록 변화·호출·반영 배지의 이름은 d5 §7.6 글이다', () => {
  assert.deepEqual(['NONE', 'BLOCK_LIST', 'HONEYPOT'].map(need('hardSignalLabel')), ['없음', '차단 기기 목록', '허니팟']);
  assert.deepEqual(['VERIFYING', 'PASSED', 'ENDED'].map(need('entryStateLabel')), ['추가 검증 중', '통과', '끝남']);
  assert.deepEqual(['REMOVED', 'NONE', 'DEVICE_NOT_FOUND'].map(need('blockListChangeLabel')), ['지움', '바뀐 것 없음', '기기를 찾지 못해 바꾸지 못함']);
  assert.deepEqual(['APPEAL_COPY', 'ACCOUNT_HOLD_OPEN', 'QUEUE_RESOLVE', 'TRUST_LABEL', 'ACCOUNT_HOLD_CLOSE', 'FAN_NOTICE'].map(need('dispatchCallLabel')), [
    '이의 내용 옮기기',
    '계정 병합 막기',
    '대기 참여 반영',
    '봇 라벨·차단 목록 반영',
    '계정 병합 막기 풀기',
    '이의를 낸 사람에게 결과 알리기',
  ]);
  const badge = need('reflectBadge');
  assert.deepEqual(['PENDING', 'APPLIED', 'FAILED'].map((s) => badge(s).label), ['보내는 중', '반영됨', '반영 실패']);
  assert.equal(badge('FAILED').tone, 'danger');
  // 사유 범주 여섯은 모두 이름이 있고 서로 다르다(원값 코드를 그대로 보이지 않는다)
  const reasons = ['RAPID_REQUESTS', 'DEVICE_HISTORY', 'NETWORK', 'INTERACTION', 'HUMAN_CHECK', 'SHARED_PATTERN'];
  const names = reasons.map(need('appealReasonLabel'));
  assert.equal(new Set(names).size, 6);
  for (const [i, n] of names.entries()) assert.ok(n.length > 0 && n !== reasons[i], reasons[i]);
});

// 시험 리뷰 1 TR-14 반영: 정본 결정(계획 §11 ⑥, d5 §7.6 '이의 결정 처리 중')으로 in-progress는 '이미 해결한 건'이 아니다
test('B-T28 ⑦ errorOf: 409 case-action-not-applicable은 not-applicable, idempotency-request-in-progress는 in-progress(d5 글), case-already-resolved와 그 밖 409는 resolved', () => {
  const P = 'https://problems.peaket.example/';
  const na = errorOf({ status: 409, type: `${P}case-action-not-applicable` });
  assert.equal(na.kind, 'not-applicable');
  assert.ok(na.text.length > 0);
  assert.notEqual(na.text, errorOf({ status: 409, type: 'case-already-resolved' }).text);
  assert.equal(errorOf({ status: 409, type: 'case-already-resolved' }).kind, 'resolved');
  assert.deepEqual(errorOf({ status: 409, type: `${P}idempotency-request-in-progress` }), { kind: 'in-progress', text: '앞서 보낸 결정을 아직 처리하는 중입니다. 잠시 뒤 다시 불러와 주세요' });
  assert.equal(errorOf({ status: 409, type: 'something-else' }).kind, 'resolved');
});

// 시험 리뷰 1 TR-01·TR-18 반영(시험 담당 lane3-f067-test): 패널이 그릴 값은 appealPanelOf가 만들고(계획 §4 끝, §11 ⑦), 결정 키는 decisionKeyAfter가 정한다.
// 정본: d5 §7.6 '추가 검증 이의 상세'(요청 종류·사유 범주·확정 신호·판정 출처·판정 시각·보냄·통과·실패·대기 참여 상태, 근거·내용 안내 글)·'이의 반영 중·반영됨'·'이의 반영 실패'(두 글)·'이의 결정 처리 중',
// bot-defense §12 '다시 보내기'(다시 보내지 않는 상태 다섯: INVALID_ARGUMENT·ALREADY_EXISTS·NOT_FOUND·FAILED_PRECONDITION·PERMISSION_DENIED).
test('B-T28 ⑦ decisionKeyAfter: 네트워크 실패(0)·503·409 in-progress면 같은 키, 202와 그 밖 4xx는 null(새 키)이다', () => {
  const after = need('decisionKeyAfter');
  const k = '0194f067-0000-4000-8000-0000000000a9';
  assert.equal(after(k, { status: 0 }), k);
  assert.equal(after(k, { status: 503, type: 'case-dispatch-unavailable' }), k);
  assert.equal(after(k, { status: 409, type: 'idempotency-request-in-progress' }), k);
  for (const r of [
    { status: 202 },
    { status: 400, type: 'invalid-body' },
    { status: 403, type: 'case-update-not-allowed' },
    { status: 404, type: 'not-found' },
    { status: 409, type: 'case-already-resolved' },
    { status: 409, type: 'case-action-not-applicable' },
    { status: 412, type: 'precondition-failed' },
    { status: 422, type: 'case-result-note-required' },
    { status: 428, type: 'precondition-required' },
  ]) {
    assert.equal(after(k, r), null, JSON.stringify(r));
  }
});

test('B-T28 ⑦ 판정 출처·요청 종류 이름과 NONE 배지(d5 §7.6)', () => {
  assert.deepEqual(['REALTIME', 'REASSESS'].map(need('evidenceSourceLabel')), ['실시간', '재평가']);
  assert.deepEqual(['EXPLANATION', 'REVIEW'].map(need('appealRequestLabel')), ['설명 요구', '재검토 신청']);
  const badge = need('reflectBadge');
  const none = badge('NONE');
  assert.ok(typeof none.label === 'string' && none.label.length > 0);
  assert.equal(new Set(['NONE', 'PENDING', 'APPLIED', 'FAILED'].map((s) => badge(s).label)).size, 4);
});

const panelOf = (va, role = 'cs_agent', status = 'OPEN') => need('appealPanelOf')(need('verificationAppealOf')({ ...CASE, kind: 'VERIFICATION_APPEAL', status, verificationAppeal: va }), role, status);

test('B-T28 ⑦ appealPanelOf: 판단 칸 아홉의 값이 d5 차례이고, 이의 글은 글 그대로, 결정 버튼은 CS 담당자이면서 해결 전일 때만이다', () => {
  const p = panelOf({ ...VA, decision: null, reflectState: 'APPLIED' });
  assert.equal(p.fields.length, 9);
  assert.deepEqual(p.fields.map((f) => f.value), ['재검토 신청', need('appealReasonLabel')('DEVICE_HISTORY'), '차단 기기 목록', '실시간', kstText(VA.evidence.decidedAt), '11', '3', '7', '추가 검증 중']);
  for (const f of p.fields) assert.ok(f.label.length > 0);
  assert.equal(new Set(p.fields.map((f) => f.label)).size, 9);
  assert.equal(p.text, VA.text);
  assert.deepEqual([p.contentNotice, p.evidenceNotice, p.decision, p.banner], [null, null, null, null]);
  assert.equal(p.canDecide, true);
  assert.equal(panelOf(VA, 'cs_lead', 'IN_PROGRESS').canDecide, true);
  assert.equal(panelOf(VA, 'cs_agent', 'RESOLVED').canDecide, false);
  for (const role of ['operator', 'commander', 'viewer']) assert.equal(panelOf(VA, role, 'OPEN').canDecide, false, role);
  // 값마다(허니팟·재평가·설명 요구·끝남·없음)
  const q = panelOf({ ...VA, request: 'EXPLANATION', text: '', entryState: 'ENDED', evidence: { ...VA.evidence, hardSignal: 'HONEYPOT', source: 'REASSESS' } });
  assert.deepEqual([q.fields[0].value, q.fields[2].value, q.fields[3].value, q.fields[8].value, q.text], ['설명 요구', '허니팟', '재평가', '끝남', '']);
  const r = panelOf({ ...VA, entryState: 'PASSED', evidence: { ...VA.evidence, hardSignal: 'NONE' } });
  assert.deepEqual([r.fields[2].value, r.fields[8].value], ['없음', '통과']);
});

test('B-T28 ⑦ appealPanelOf: 내용·근거 안내 글은 d5 §7.6 글이다', () => {
  assert.equal(panelOf({ ...VA, content: 'PENDING', text: null, request: null, receivedAt: null }).contentNotice, '이의 내용을 아직 불러오지 못했습니다');
  assert.equal(panelOf({ ...VA, content: 'GONE', text: null, request: null, receivedAt: null }).contentNotice, '이의 내용이 보관 기간이 지나 없습니다');
  const empty = { hardSignal: null, source: null, decidedAt: null, deviceChallenges: null };
  const nf = panelOf({ ...VA, evidence: { state: 'NOT_FOUND', ...empty } });
  assert.equal(nf.evidenceNotice, '판정 근거가 남아 있지 않아 사유 범주로만 판단합니다');
  assert.doesNotMatch(JSON.stringify(nf.fields), /차단 기기 목록|실시간/);
  assert.equal(panelOf({ ...VA, evidence: { state: 'UNAVAILABLE', ...empty } }).evidenceNotice, '판정 근거를 불러오지 못했습니다');
});

test('B-T28 ⑦ appealPanelOf: 결정 뒤 결과·처리자·차단 목록 변화와 호출마다 배지를 그리고 인정·기각이 다르게 보인다', () => {
  const at = VA.receivedAt;
  const rows = [
    { call: 'APPEAL_COPY', state: 'APPLIED', attempts: 1, lastError: null, updatedAt: at },
    { call: 'ACCOUNT_HOLD_OPEN', state: 'APPLIED', attempts: 1, lastError: null, updatedAt: at },
    { call: 'QUEUE_RESOLVE', state: 'APPLIED', attempts: 1, lastError: null, updatedAt: at },
    { call: 'TRUST_LABEL', state: 'PENDING', attempts: 2, lastError: 'UNAVAILABLE', updatedAt: at },
    { call: 'ACCOUNT_HOLD_CLOSE', state: 'APPLIED', attempts: 1, lastError: null, updatedAt: at },
  ];
  const p = panelOf({ ...VA, reflectState: 'PENDING', dispatch: rows }, 'cs_agent', 'RESOLVED');
  assert.equal(p.decision.decidedBy, VA.decision.decidedBy);
  assert.ok([VA.decision.decidedAt, kstText(VA.decision.decidedAt)].includes(p.decision.decidedAt), p.decision.decidedAt);
  assert.equal(p.decision.blockList, '지움');
  const rejected = panelOf({ ...VA, decision: { ...VA.decision, outcome: 'REJECTED', blockListChange: null }, dispatch: rows }, 'cs_agent', 'RESOLVED');
  assert.equal(rejected.decision.blockList, null);
  assert.notEqual(rejected.decision.outcome, p.decision.outcome);
  assert.deepEqual(
    p.rows.map((r) => [r.call, r.label, r.badge.label]),
    [
      ['APPEAL_COPY', '이의 내용 옮기기', '반영됨'],
      ['ACCOUNT_HOLD_OPEN', '계정 병합 막기', '반영됨'],
      ['QUEUE_RESOLVE', '대기 참여 반영', '반영됨'],
      ['TRUST_LABEL', '봇 라벨·차단 목록 반영', '보내는 중'],
      ['ACCOUNT_HOLD_CLOSE', '계정 병합 막기 풀기', '반영됨'],
    ],
  );
  assert.equal(p.banner, null);
  assert.equal(panelOf({ ...VA, decision: { ...VA.decision, blockListChange: 'DEVICE_NOT_FOUND' } }, 'cs_agent', 'RESOLVED').decision.blockList, '기기를 찾지 못해 바꾸지 못함');
  assert.equal(panelOf({ ...VA, decision: { ...VA.decision, blockListChange: 'NONE' } }, 'cs_agent', 'RESOLVED').decision.blockList, '바뀐 것 없음');
});

test('B-T28 ⑦ appealPanelOf: 반영 실패 배너는 마지막 오류로 두 글을 가른다(다시 보냄·멈춤, 값마다)', () => {
  const at = VA.receivedAt;
  const failed = (lastError) =>
    panelOf(
      { ...VA, reflectState: 'FAILED', dispatch: [{ call: 'APPEAL_COPY', state: 'APPLIED', attempts: 1, lastError: null, updatedAt: at }, { call: 'QUEUE_RESOLVE', state: 'FAILED', attempts: 8, lastError, updatedAt: at }] },
      'cs_agent',
      'RESOLVED',
    );
  for (const e of ['UNAVAILABLE', 'DEADLINE_EXCEEDED', 'INTERNAL', 'UNAUTHENTICATED', 'RESOURCE_EXHAUSTED', 'NOT_CONFIGURED']) {
    assert.deepEqual(failed(e).banner, { kind: 'retrying', text: '반영 실패: 대기 참여 반영을 보내지 못했습니다. 배경 작업이 다시 보냅니다(관제 경보 SEV3)' }, e);
  }
  for (const e of ['INVALID_ARGUMENT', 'ALREADY_EXISTS', 'NOT_FOUND', 'FAILED_PRECONDITION', 'PERMISSION_DENIED']) {
    assert.deepEqual(failed(e).banner, { kind: 'stopped', text: '다시 보내도 같은 답이라 멈췄습니다. 관제에 알려 주세요' }, e);
  }
  assert.deepEqual([failed('UNAVAILABLE').rows[1].badge.label, failed('UNAVAILABLE').rows[1].badge.tone], ['반영 실패', 'danger']);
});

// PRF-175 잔여 2026-12-03(ADR-0400): 닫힌 주문에 과금(CHARGED_ON_CLOSED_ORDER) 건도 미발권과 같은 '시스템 잘못 환불' 경로로 닫는다.
// 정본: docs/design/d5-screen-blueprint.md §7.6 건 종류 표('닫힌 주문에 과금' 행: 시스템 잘못 환불 요청(cs_lead 1인 승인), 다시 발권 버튼은 없다),
// openapi createOpsCaseSystemRefund(x-peaket-roles [cs_lead], 두 종류만), createOpsCaseTicketReissue(미발권만), docs/features/transfer-refund.md §7.1.
// 안내 글은 계획 BAT-011 '잔여 — 콘솔 CS 상세'의 [가정]이다.
test('P-T39 ④ PRF-175 ⑤ 닫힌 주문에 과금 건의 이름은 d5 §7.6 건 종류 표의 이름이고 미발권 이름은 그대로다', () => {
  assert.equal(kindLabel('CHARGED_ON_CLOSED_ORDER'), '닫힌 주문에 과금');
  assert.equal(kindLabel('TICKET_NOT_ISSUED'), '결제 뒤 미발권');
});

test('P-T39 ④ PRF-175 ⑥ systemRefundPanelOf: 두 종류의 해결 전 건만 패널이고, 환불은 cs_lead만, 다시 발권은 미발권에만 있다', () => {
  const of = need('systemRefundPanelOf');
  assert.deepEqual(of('CHARGED_ON_CLOSED_ORDER', 'cs_lead', 'OPEN'), {
    heading: '닫힌 주문에 과금',
    guide: '실패·만료·보상으로 끝난 주문에 결제가 늦게 들어왔습니다. 결제자에게 상황을 알리고 시스템 잘못 환불을 요청해 결제를 취소합니다. 이 건에는 다시 발권이 없습니다. 시스템 잘못 환불은 CS 책임자 1명이 승인합니다.',
    canReissue: false,
    canRefund: true,
    leadOnlyNote: null,
  });
  assert.deepEqual(of('TICKET_NOT_ISSUED', 'cs_lead', 'IN_PROGRESS'), {
    heading: '결제 뒤 미발권',
    guide: '결제자는 환불을 받을 수 있습니다. 원인을 고쳐 발권할 수 있으면 [다시 발권]으로 발권 큐에 넣고, 환불을 원하거나 발권할 수 없으면 시스템 잘못 환불을 요청합니다. 시스템 잘못 환불은 CS 책임자 1명이 승인합니다.',
    canReissue: true,
    canRefund: true,
    leadOnlyNote: null,
  });
  // cs_agent는 환불 단추 없이 cs_lead 안내를 본다(미발권은 다시 발권만 한다)
  for (const kind of ['CHARGED_ON_CLOSED_ORDER', 'TICKET_NOT_ISSUED']) {
    const agent = of(kind, 'cs_agent', 'OPEN');
    assert.equal(agent.canRefund, false, kind);
    assert.equal(agent.leadOnlyNote, '시스템 잘못 환불 요청은 CS 책임자가 합니다.', kind);
  }
  assert.equal(of('CHARGED_ON_CLOSED_ORDER', 'cs_agent', 'OPEN').canReissue, false);
  assert.equal(of('TICKET_NOT_ISSUED', 'cs_agent', 'OPEN').canReissue, true);
  // 해결된 건, CS 담당자가 아닌 역할, 그 밖 종류는 패널이 없다
  assert.equal(of('CHARGED_ON_CLOSED_ORDER', 'cs_lead', 'RESOLVED'), null);
  assert.equal(of('TICKET_NOT_ISSUED', 'cs_agent', 'RESOLVED'), null);
  for (const role of ['operator', 'commander', 'viewer']) assert.equal(of('CHARGED_ON_CLOSED_ORDER', role, 'OPEN'), null, role);
  for (const kind of ['UNKNOWN_PAYMENT', 'REFUND_FAILED', 'DISPUTE']) assert.equal(of(kind, 'cs_lead', 'OPEN'), null, kind);
});

// PRF-175 S-12(시험 담당 claude-wave-cs-test-prf175): 진행 중(IN_PROGRESS)인 닫힌 주문 과금 건도 해결 전이라 패널이 있다(transfer-refund §7.1 상태: 열림 → 진행 중 → 해결).
// 담당자가 건을 맡아 진행 중으로 바꾼 뒤에도 cs_lead가 환불을 요청할 수 있어야 하고, 다시 발권은 여전히 없다(d5 §7.6 '닫힌 주문에 과금' 행)
test('P-T39 ④ PRF-175 S-12 진행 중인 닫힌 주문 과금 건도 cs_lead에게 환불 패널이고 cs_agent에게는 cs_lead 안내다(다시 발권은 둘 다 없다)', () => {
  const of = need('systemRefundPanelOf');
  // 패널이 없으면(null) 그대로 null이 나와 아래 단언이 실패한다
  const shape = (p) => p && [p.heading, p.canRefund, p.canReissue, p.leadOnlyNote];
  assert.deepEqual(shape(of('CHARGED_ON_CLOSED_ORDER', 'cs_lead', 'IN_PROGRESS')), ['닫힌 주문에 과금', true, false, null]);
  assert.deepEqual(shape(of('CHARGED_ON_CLOSED_ORDER', 'cs_agent', 'IN_PROGRESS')), ['닫힌 주문에 과금', false, false, '시스템 잘못 환불 요청은 CS 책임자가 합니다.']);
});
