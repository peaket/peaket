// F-04-15 SCR-046 부정 예매 조치의 사건 요약 순수 모델 시험(동결 로컬, LCH-310).
// 정본: docs/features/forensic-replay.md §6.7.5 '승인자가 보는 것', docs/design/d2 CMP-060,
// docs/api/openapi.yaml FraudCaseSummary·ApprovalDecisionBody, ADR-0173 결정 2.
// 화면은 계정 ID를 '계정 1·2…'로만 부르고, 요약을 열기 전 승인하지 못한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  approvalReasonError,
  approvalStartIssue,
  approvalStatusLabel,
  approveBlockReason,
  appealOutcomeLabel,
  exclusionIssues,
  fraudActionLabel,
  fraudApprovalBody,
  fraudApprovalProblem,
  fraudApproveButtonText,
  fraudClosedText,
  kstText,
  mapFraudApprovalHeader,
  mapFraudSummary,
  reasonCategoryLabel,
  requesterText,
  scoreBandLabel,
  sharedAttributeLabels,
  signalLabels,
  summaryTargets,
} from './fraud-summary.ts';

const A1 = '0194b220-0000-7000-8000-000000000101';
const A2 = '0194b220-0000-7000-8000-000000000102';
const T1 = '0194b220-0000-7000-8000-000000000201';
const T2 = '0194b220-0000-7000-8000-000000000202';
const T3 = '0194b220-0000-7000-8000-000000000203';

const raw = (over = {}) => ({
  caseId: 'case-1',
  eventId: 'event-1',
  reasonCategory: 'MACRO_BOT',
  accountCount: 2,
  ticketCount: 3,
  purchaseCount: 12,
  limitPerPerson: 4,
  scoreBand: 'HIGH',
  sharedAttributes: ['DEVICE'],
  signals: ['LINK_GRAPH', 'VELOCITY'],
  appealOutcome: 'PARTIAL',
  appealCounts: { accepted: 0, rejected: 1, expired: 1, submitted: 0, pending: 0 },
  investigatorOpinion: '같은 기기에서 여러 계정이 샀습니다',
  cancelDeadlineAt: '2026-11-27T00:00:00.000Z',
  snapshotHash: 'a'.repeat(64),
  targets: [
    { accountId: A1, ticketIds: [T1, T2], holderTicketIds: [], appealOutcome: 'REJECTED' },
    { accountId: A2, ticketIds: [T3], holderTicketIds: [T3], appealOutcome: 'EXPIRED' },
  ],
  ...over,
});

const summary = () => mapFraudSummary(raw());

test('FX-T28 ③ 규칙 돌려 보기에서 만든 사건이면 승인자의 요약에도 출처가 있다', () => {
  assert.equal(mapFraudSummary(raw({ ruleTrialId: 'trial-1' })).isFromRuleTrial, true);
  assert.equal(mapFraudSummary(raw({ ruleTrialId: null })).isFromRuleTrial, false);
});

test('C-T71 ⑤ 사건 요약은 계약 칸만 읽고 계정 라벨에 내부 ID를 넣지 않는다', () => {
  const s = summary();
  assert.ok(s);
  assert.equal(s.caseId, 'case-1');
  assert.equal(s.ticketCount, 3);
  assert.deepEqual(s.appealCounts, { accepted: 0, rejected: 1, expired: 1, submitted: 0, pending: 0 });
  assert.equal(s.snapshotHash, 'a'.repeat(64));
  assert.equal(s.purchaseCount, 12);
  assert.equal(s.limitPerPerson, 4);
  assert.deepEqual(s.signals, ['LINK_GRAPH', 'VELOCITY']);
  assert.equal(s.appealOutcome, 'PARTIAL');
  assert.equal(s.investigatorOpinion, '같은 기기에서 여러 계정이 샀습니다');
  assert.equal(s.cancelDeadlineAt, '2026-11-27T00:00:00.000Z');
  assert.equal(s.targets.length, 2);
  const rows = summaryTargets(s);
  assert.deepEqual(rows.map((r) => r.label), ['계정 1', '계정 2']);
  assert.ok(rows.every((r) => !r.label.includes(A1) && !r.label.includes(A2)));
  assert.deepEqual(rows[0].ticketIds, [T1, T2]);
  assert.deepEqual(rows[0].holderTicketIds, []);
  assert.deepEqual(rows[1].ticketIds, [T3]);
  assert.deepEqual(rows[1].holderTicketIds, [T3]);
  assert.equal(rows[1].appealOutcome, 'EXPIRED');
  assert.equal(mapFraudSummary({}), null);
});

test('C-T71 ⑤ [ASVS v5.0.0-8.2.2] 승인 가능은 요청자·역할·지정·요약 열람·상태로 갈린다', () => {
  const s = summary();
  const base = { summary: s, status: 'PENDING_APPROVAL', canApprove: true, requesterId: 'requester', meId: 'approver', role: 'commander', designations: [], summaryViewedAt: '2026-11-26T00:00:00.000Z' };
  assert.equal(approveBlockReason(base), undefined);
  assert.match(approveBlockReason({ ...base, canApprove: false }), /서버|승인/);
  // 요청자 본인은 서버가 준 canApprove=false보다 '요청한 분은 승인할 수 없습니다'가 먼저다(d5 §7.7)
  assert.equal(approveBlockReason({ ...base, canApprove: false, meId: 'requester' }), '요청한 분은 승인할 수 없습니다');
  assert.match(approveBlockReason({ ...base, meId: 'requester' }), /요청한 분/);
  assert.match(approveBlockReason({ ...base, role: 'cs_lead' }), /권한/);
  assert.match(approveBlockReason({ ...base, designations: ['PSEUDONYM_HANDLER'] }), /가명/);
  assert.match(approveBlockReason({ ...base, summaryViewedAt: null }), /요약/);
  assert.match(approveBlockReason({ ...base, status: 'DONE' }), /승인/);
  assert.equal(approveBlockReason({ ...base, summary: null }), '사건 요약을 연 뒤에 승인할 수 있습니다');
  // 서버가 canApprove=false여도 사건 요약이 없으면 그 이유를 먼저 보인다(요약 게이트가 먼저다)
  assert.equal(approveBlockReason({ ...base, summary: null, canApprove: false }), '사건 요약을 연 뒤에 승인할 수 있습니다');
  // 요청자 본인은 요약이 없어도 '요청한 분은 승인할 수 없습니다'가 먼저다
  assert.equal(approveBlockReason({ ...base, summary: null, canApprove: false, requesterId: 'requester', meId: 'requester' }), '요청한 분은 승인할 수 없습니다');
  // 세션과 요청자 ID가 모두 비어 있는 첫 렌더를 요청자 본인으로 오인하지 않는다
  assert.equal(approveBlockReason({ ...base, requesterId: '', meId: '' }), undefined);
});

test('C-T71 ⑤ 판단 이유와 범위 줄이기는 서버 본문으로만 만들고 모두 빼기를 막는다', () => {
  assert.equal(approvalReasonError('판단 이유'), undefined);
  assert.equal(approvalReasonError('가'.repeat(1000)), undefined);
  assert.match(approvalReasonError(''), /이유/);
  assert.match(approvalReasonError('가'.repeat(1001)), /1,000/);
  const s = summary();
  assert.equal(exclusionIssues(s, []), undefined);
  assert.equal(exclusionIssues(s, ['계정 2']), undefined);
  assert.match(exclusionIssues(s, ['계정 3']), /대상/);
  assert.match(exclusionIssues(s, ['계정 1', '계정 2']), /모두/);
  assert.deepEqual(fraudApprovalBody(s, { reason: '표 취소만 승인', excludedLabels: ['계정 2'] }), { reason: '표 취소만 승인', excludeAccountIds: [A2], excludeTicketIds: [T3] });
  assert.deepEqual(fraudApprovalBody(s, { reason: '전부 승인', excludedLabels: [] }), { reason: '전부 승인', excludeAccountIds: [], excludeTicketIds: [] });
});

test('C-T71 ⑤ 승인을 시작하기 전 막을 이유는 비활성·판단 이유·범위 순서로 갈린다', () => {
  const s = summary();
  assert.equal(approvalStartIssue({ block: undefined, reason: '내가 본 이유', summary: s, excludedLabels: [] }), undefined);
  // 승인 단추가 비활성인 이유가 먼저다(요약 미열람·요청자 본인 등)
  assert.equal(approvalStartIssue({ block: '요청한 분은 승인할 수 없습니다', reason: '', summary: s, excludedLabels: [] }), '요청한 분은 승인할 수 없습니다');
  assert.match(approvalStartIssue({ block: undefined, reason: '', summary: s, excludedLabels: [] }), /이유/);
  assert.match(approvalStartIssue({ block: undefined, reason: '내가 본 이유', summary: s, excludedLabels: ['계정 1', '계정 2'] }), /모두/);
  assert.equal(approvalStartIssue({ block: undefined, reason: '내가 본 이유', summary: null, excludedLabels: [] }), '사건 요약을 연 뒤에 승인할 수 있습니다');
});

test('C-T71 ⑤ 승인 오류는 요약 미열람·범위·권한으로 갈린다', () => {
  const notViewed = fraudApprovalProblem({ status: 409, code: 'fraud-summary-not-viewed' });
  assert.match(notViewed.message, /요약/);
  assert.equal(notViewed.reload, true);
  // 화면은 이 코드일 때만 [요약 다시 불러오기]를 보인다
  assert.equal(notViewed.code, 'fraud-summary-not-viewed');
  assert.equal(fraudApprovalProblem({ status: 409, type: 'fraud-summary-not-viewed' }).code, 'fraud-summary-not-viewed');
  assert.match(fraudApprovalProblem({ status: 422, code: 'approval-scope-invalid' }).message, /범위/);
  assert.match(fraudApprovalProblem({ status: 403, code: 'fraud-approver-ineligible' }).message, /권한/);
  assert.match(fraudApprovalProblem({ status: 409, code: 'approval-already-open' }).message, /진행/);
  assert.equal(fraudApprovalProblem({ status: 404 }).reload, false);
});

test('C-T71 ⑤ 사건 요약의 열거값은 한국어 라벨과 KST로 보이고 모르는 값은 확인 필요로 적는다', () => {
  assert.equal(reasonCategoryLabel('MACRO_BOT'), '자동화 프로그램(매크로·봇)');
  assert.equal(sharedAttributeLabels(['DEVICE', 'PAYMENT_METHOD']), '기기·결제 수단');
  assert.equal(sharedAttributeLabels([]), '없음');
  assert.equal(signalLabels(['LINK_GRAPH', 'VELOCITY']), '연결 그래프·속도 규칙');
  assert.equal(signalLabels(['VELOCITY', 'FUTURE_SIGNAL']), '속도 규칙·확인 필요');
  assert.equal(scoreBandLabel('MEDIUM'), '보통');
  assert.equal(appealOutcomeLabel('EXPIRED'), '기한까지 안 냄');
  assert.equal(fraudActionLabel('CANCEL_TICKETS'), '표 취소와 환급');
  assert.equal(approvalStatusLabel('PENDING_APPROVAL'), '승인 대기');
  // 모르는 값은 코드 그대로 보이지 않고, 빈 값은 비었다고 적는다
  assert.equal(reasonCategoryLabel('FUTURE_CATEGORY'), '확인 필요');
  assert.equal(reasonCategoryLabel(''), '—');
  assert.equal(kstText('2026-11-27T00:00:00.000Z'), '11/27(금) 09:00 KST');
  assert.equal(kstText(null), '—');
  assert.equal(kstText('not-a-date'), '—');
  assert.equal(requesterText('도윤', 'cs_lead'), '도윤(CS 책임자)');
  assert.equal(requesterText('', 'cs_lead'), 'CS 책임자');
  assert.equal(requesterText('', ''), '—');
  assert.equal(requesterText('수진', 'FUTURE_ROLE'), '수진(FUTURE_ROLE)');
});

test('C-T71 ⑤ 승인 상세 머리는 사건·공연·요청자·요청 시각·근거를 서버 값으로 옮긴다', () => {
  const s = summary();
  const h = mapFraudApprovalHeader(
    {
      approvalId: 'apr-1',
      targetRef: 'case-1',
      status: 'PENDING_APPROVAL',
      canApprove: true,
      fraudAction: 'CANCEL_TICKETS',
      reasonText: '같은 기기에서 결제가 반복됐습니다',
      requestedAt: '2026-10-18T04:30:00.000Z',
      dueAt: '2026-10-24T07:00:00.000Z',
      summaryViewedAt: '2026-10-19T00:12:00.000Z',
      requestedBy: { adminAccountId: A1, displayName: '도윤', role: 'cs_lead' },
    },
    s,
  );
  assert.equal(h.approvalId, 'apr-1');
  assert.equal(h.caseId, 'case-1');
  assert.equal(h.eventId, 'event-1');
  assert.equal(h.requesterId, A1);
  assert.equal(h.requesterName, '도윤');
  assert.equal(h.requesterRole, 'cs_lead');
  assert.equal(h.requestedAt, '2026-10-18T04:30:00.000Z');
  assert.equal(h.reasonText, '같은 기기에서 결제가 반복됐습니다');
  assert.equal(h.fraudAction, 'CANCEL_TICKETS');
  assert.equal(h.dueAt, '2026-10-24T07:00:00.000Z');
  assert.equal(h.status, 'PENDING_APPROVAL');
  assert.equal(h.canApprove, true);
  assert.equal(h.summaryViewedAt, '2026-10-19T00:12:00.000Z');
  // 요약이 없으면 사건 ID는 targetRef, 공연·열람 시각은 빈 값으로 둔다
  const noSummary = mapFraudApprovalHeader({ targetRef: 'case-2', summaryViewedAt: null, requestedBy: null }, null);
  assert.equal(noSummary.caseId, 'case-2');
  assert.equal(noSummary.eventId, '');
  assert.equal(noSummary.summaryViewedAt, null);
  assert.equal(noSummary.canApprove, false);
});

test('C-T71 ⑤ 승인 단추 글은 남은 표와 뺀 표를 함께 말한다', () => {
  const s = summary();
  assert.equal(fraudApproveButtonText(s, []), '표 3장 취소와 환급을 승인합니다');
  assert.equal(fraudApproveButtonText(s, ['계정 2']), '표 2장 취소와 환급을 승인합니다(1장 뺌)');
  // 받은 사람이 가진 표는 결제자 표와 같은 표라 두 번 세지 않는다
  assert.equal(fraudApproveButtonText(s, ['계정 1', '계정 2']), '표 0장 취소와 환급을 승인합니다(3장 뺌)');
});

test('SCR-046 ⑦ 이용 제한의 승인 단추는 표 취소라고 적지 않고 계정 수를 말한다', () => {
  const s = summary();
  assert.equal(fraudApproveButtonText(s, [], 'RESTRICT'), `${s.accountCount}계정의 이용 제한을 승인합니다`);
  assert.equal(fraudApproveButtonText(s, ['계정 1'], 'LIFT_RESTRICTION'), `${s.accountCount - 1}계정의 이용 제한 풀기를 승인합니다(1계정 뺌)`);
});

test('SCR-046 ⑦ 끝난 요청은 왜 끝났는지 말하고, 만료된 표 취소는 마감 시각을 함께 적는다', () => {
  const closed = (status, fraudAction = 'CANCEL_TICKETS') => fraudClosedText({ status, fraudAction, dueAt: '2026-12-30T07:00:00.000Z' });
  assert.match(closed('EXPIRED'), /^취소 마감\(12\/30\(수\) 16:00 KST\)이 지나 이 요청은 만료됐습니다/);
  assert.equal(closed('EXPIRED', 'RESTRICT'), '승인 기한이 지나 이 요청은 만료됐습니다. 조치는 실행되지 않습니다');
  assert.equal(new Set(['DONE', 'REJECTED', 'WITHDRAWN', 'EXECUTING', 'NEW_STATUS'].map((s) => closed(s))).size, 5);
});

test('SCR-046 ⑦ 먼저 처리된 요청의 거절은 다시 읽어야 할 것으로 가른다', () => {
  assert.equal(fraudApprovalProblem({ status: 409, type: 'approval-not-pending' }).isMoved, true);
  assert.equal(fraudApprovalProblem({ status: 409, type: 'cancel-deadline-passed' }).isMoved, true);
  assert.equal(fraudApprovalProblem({ status: 503, type: 'dependency-unavailable' }).isMoved, true);
  assert.equal(fraudApprovalProblem({ status: 409, type: 'fraud-summary-not-viewed' }).isMoved, undefined);
  assert.match(fraudApprovalProblem({ status: 403, type: 'reauth-required' }).message, /다시 인증/);
});

test('LCH-310-S S-3 FAILED 승인은 화면 모델에서 다시 실행할 수 있다', () => {
  const s = summary();
  const failed = { summary: s, status: 'FAILED', canApprove: true, requesterId: 'requester', meId: 'approver', role: 'commander', designations: [], summaryViewedAt: '2026-11-26T00:00:00.000Z' };
  // S-3: 표 취소 마지막 쓰기가 실패해 FAILED로 남아도 상세 canApprove를 참으로 준다. 화면도 막지 않는다
  assert.equal(approveBlockReason(failed), undefined);
  assert.equal(approvalStartIssue({ block: undefined, reason: '원인을 고친 뒤 다시 실행합니다', summary: s, excludedLabels: [] }), undefined);
  assert.equal(approvalStatusLabel('FAILED'), '실행 실패');
  // 다른 상태는 지금처럼 막는다(FAILED만 예외다)
  assert.equal(approveBlockReason({ ...failed, status: 'EXECUTING' }), '지금 승인할 수 있는 요청이 아닙니다');
  assert.equal(approveBlockReason({ ...failed, status: 'DONE' }), '지금 승인할 수 있는 요청이 아닙니다');
});

test('LCH-310-S S-5 결과 안내 글은 조치별로 다르고 모두 뺌 이유는 반려 안내다', async () => {
  const s = summary();
  // d5 §7.7: 범위를 모두 빼면 승인할 수 없다. 글은 '모두 빼려면 반려해 주세요'다(d5:3508)
  assert.equal(exclusionIssues(s, ['계정 1', '계정 2']), '모두 빼려면 반려해 주세요');
  assert.equal(approvalStartIssue({ block: undefined, reason: '내가 본 이유', summary: s, excludedLabels: ['계정 1', '계정 2'] }), '모두 빼려면 반려해 주세요');
  // 표 취소 글은 표 취소에만, 이용 제한 걸기·풀기는 조치에 맞는 글을 보인다(d5 §7.7 [가정])
  const m = await import('./fraud-summary.ts');
  assert.equal(typeof m.fraudResultGuidance, 'function');
  assert.equal(
    m.fraudResultGuidance('CANCEL_TICKETS'),
    '승인하면 운영자 취소로 환급하고(공제 없음) 좌석은 정가 재판매로 돌립니다. 실행된 취소는 되돌릴 수 없습니다',
  );
  assert.equal(
    m.fraudResultGuidance('RESTRICT'),
    '승인하면 탈퇴 대조값을 남기고 대기열·구매 두 곳에 예매 제한을 겁니다. 세 곳 반영이 끝나야 완료입니다',
  );
  assert.equal(
    m.fraudResultGuidance('LIFT_RESTRICTION'),
    '승인하면 대기열·구매 두 곳의 예매 제한을 풀고 탈퇴 대조값을 지웁니다. 세 곳 반영이 끝나야 완료입니다',
  );
  assert.notEqual(m.fraudResultGuidance('RESTRICT'), m.fraudResultGuidance('CANCEL_TICKETS'));
});

