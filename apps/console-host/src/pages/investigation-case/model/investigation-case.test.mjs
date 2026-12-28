// F-04-15 SCR-071 사건 작업대의 순수 모델 시험(동결 로컬, LCH-310).
// 정본: docs/features/forensic-replay.md §6.7.4~§6.7.8, docs/design/d3-screens.md SCR-071,
// docs/api/openapi.yaml 태그 investigations, docs/security/asvs/forensic-replay.md 14.3.1.
// 화면은 서버가 준 값만 쓰고, IP 원문은 사유를 적어 연 뒤 화면 메모리에만 둔다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  actionBlock,
  actionRequestBody,
  actionTargets,
  appealDefaults,
  clearanceBody,
  exportBody,
  exportContentType,
  exportFilename,
  exportIssue,
  holdChangeBody,
  holdChangeIssue,
  holdEndIssue,
  holdEndRequestBody,
  mapCaseDetail,
  mapGraph,
  openRequestOf,
  namedGraph,
  revealableNodeIds,
  validateActionRequest,
  validateAppealRequest,
  validateClearance,
  validateIpReveal,
  workbenchProblem,
} from './investigation-case.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.parse('2026-11-26T00:00:00.000Z');
const iso = (ms) => new Date(ms).toISOString();
const A1 = '0194b220-0000-7000-8000-000000000101';
const A2 = '0194b220-0000-7000-8000-000000000102';
const A3 = '0194b220-0000-7000-8000-000000000103';
const B1 = '0194b220-0000-7000-8000-000000000201';
const B2 = '0194b220-0000-7000-8000-000000000202';

const member = (accountId, over = {}) => ({ accountId, ticketCount: 2, signals: ['LINK_GRAPH'], addedBy: 'SYSTEM', removed: false, appealResult: 'REJECTED', appealDueAt: iso(NOW - HOUR), objectionResult: 'NONE', objectionDueAt: null, transferLocked: true, lockExpiresAt: iso(NOW + 14 * DAY), ...over });
const rawCase = (over = {}) => ({
  caseId: 'case-1',
  eventId: 'event-1',
  clusterId: 'cluster-1',
  status: 'ACTIONED',
  reasonCategory: 'MACRO_BOT',
  assigneeId: 'admin-1',
  accountCount: 3,
  ticketCount: 6,
  appealDueAt: iso(NOW - DAY),
  cancelDeadlineAt: iso(NOW + 2 * DAY),
  transferLocked: true,
  approvalId: 'approval-1',
  outcomeLabel: 'BOT',
  version: 5,
  createdAt: iso(NOW - 10 * DAY),
  closedAt: null,
  members: [member(A1), member(A2, { appealResult: 'EXPIRED' }), member(A3, { appealResult: 'ACCEPTED', transferLocked: false, lockExpiresAt: null })],
  snapshot: { version: 3, frozenAt: iso(NOW - 9 * DAY), invHash: 'a'.repeat(64) },
  appealOutcome: 'PARTIAL',
  investigatorOpinion: '같은 기기에서 여러 계정이 샀습니다',
  evidenceBundleIds: [B1, B2],
  events: [{ seq: 1, kind: 'CASE_CREATED', actorId: 'admin-1', note: null, detail: { clusterId: 'cluster-1' }, occurredAt: iso(NOW - 10 * DAY) }],
  ...over,
});

test('C-T71 ⑥ [ASVS v5.0.0-8.2.3] 사건 상세는 계정 라벨·증거 묶음 ID·사건 기록을 서버 값으로 채운다', () => {
  const d = mapCaseDetail(rawCase());
  assert.equal(d.caseId, 'case-1');
  assert.equal(d.members.length, 3);
  assert.equal(d.members[0].label, '계정 1');
  assert.equal(d.members[1].label, '계정 2');
  assert.ok(!d.members.some((m) => m.label.includes(A1)));
  assert.deepEqual(d.evidenceBundleIds, [B1, B2]);
  assert.equal(d.events[0].kind, 'CASE_CREATED');
  assert.equal(d.snapshot?.version, 3);
  assert.equal(d.appealOutcome, 'PARTIAL');
});

test('UI-03 [ASVS v5.0.0-14.3.1] 연결 그래프는 가린 IP와 가명만 그리고 원문은 사유를 적어 연 뒤 메모리에만 둔다', () => {
  const g = mapGraph({
    nodes: [
      { nodeId: 'n1', kind: 'ACCOUNT', label: A1, inCluster: true },
      { nodeId: 'n2', kind: 'IP', label: '203.0.113.0/24', inCluster: true },
      { nodeId: 'n3', kind: 'DEVICE', label: 'abcd1234', inCluster: false },
    ],
    edges: [{ from: 'n1', to: 'n2', kind: 'IP', firstSeenAt: iso(NOW - DAY), lastSeenAt: iso(NOW), count: 2 }],
    truncated: false,
    rawIps: ['203.0.113.45'],
  });
  assert.equal(g.nodes.length, 3);
  assert.deepEqual(revealableNodeIds(g), ['n2']);
  // 계정 점의 표시값은 계정 ID다. 화면에는 사건의 계정 이름으로, 사건 밖이면 끝자리만 보인다
  const named = namedGraph(g, [{ accountId: A1, label: '계정 1' }]);
  assert.deepEqual(named.nodes.map((n) => n.label), ['계정 1', '203.0.113.0/24', 'abcd1234']);
  assert.equal(namedGraph(g, []).nodes[0].label, `묶음 밖 계정 …${A1.slice(-6)}`);
  assert.ok(!JSON.stringify(g).includes('203.0.113.45'));
  assert.equal(validateIpReveal({ nodeIds: ['n2'], reason: '수사기관 요청 확인' }), undefined);
  assert.match(validateIpReveal({ nodeIds: [], reason: '수사기관 요청 확인' }), /점/);
  assert.match(validateIpReveal({ nodeIds: ['n2'], reason: '짧음' }), /5자/);
  assert.equal(validateIpReveal({ nodeIds: Array.from({ length: 50 }, () => 'n2'), reason: '수사기관 요청 확인' }), undefined);
  assert.match(validateIpReveal({ nodeIds: Array.from({ length: 51 }, () => 'n2'), reason: '수사기관 요청 확인' }), /50/);
  assert.equal(validateIpReveal({ nodeIds: ['n2'], reason: '가'.repeat(500) }), undefined);
  assert.match(validateIpReveal({ nodeIds: ['n2'], reason: '가'.repeat(501) }), /500/);
});

test('SCR-071 소명 요청의 처음 기한은 취소 마감 6시간 전을 따르고, 하한에 걸리면 확인하는 동안에도 24시간이 모자라지 않는다', () => {
  const c = mapCaseDetail(rawCase({ status: 'INVESTIGATING', members: [member(A1, { appealResult: 'NOT_REQUESTED' }), member(A2, { appealResult: 'NOT_REQUESTED' })], cancelDeadlineAt: iso(NOW + 5 * DAY) }));
  const wide = appealDefaults(c, NOW);
  assert.deepEqual([wide.accountIds, wide.reasonCategories, wide.dueAt, wide.lockExpiresAt], [[A1, A2], ['MACRO_BOT'], iso(NOW + 3 * DAY), iso(NOW + 14 * DAY)]);
  const tight = { ...c, cancelDeadlineAt: iso(NOW + 20 * HOUR) };
  const openedAt = NOW + 12_345;
  const { dueAt } = appealDefaults(tight, openedAt);
  // 기한 칸은 분까지만 담는다. 30분 뒤에 보내도 서버의 24시간 하한에 걸리지 않는다
  assert.equal(Date.parse(dueAt) % 60_000, 0);
  assert.equal(validateAppealRequest(tight, { accountIds: [A1], reasonCategories: ['MACRO_BOT'], dueAt }, openedAt + HOUR / 2), undefined);
});

test('SCR-071 소명 대기 중에는 조사관이 더한 아직 요청하지 않은 계정만 고르고, 취소 마감 6시간 전을 넘는 기한도 막지 않는다', () => {
  const c = mapCaseDetail(rawCase({ status: 'APPEAL_PENDING', cancelDeadlineAt: iso(NOW + DAY), members: [member(A1, { appealResult: 'PENDING' }), member(A2, { appealResult: 'NOT_REQUESTED', addedBy: 'INVESTIGATOR' }), member(A3, { appealResult: 'NOT_REQUESTED', addedBy: 'INVESTIGATOR', removed: true })] }));
  assert.deepEqual(appealDefaults(c, NOW).accountIds, [A2]);
  const ask = (over) => validateAppealRequest(c, { accountIds: [A2], reasonCategories: ['MACRO_BOT'], dueAt: iso(NOW + 3 * DAY), ...over }, NOW);
  assert.equal(ask({}), undefined);
  assert.match(ask({ accountIds: [A1] }), /이미 소명을 요청/);
  assert.match(ask({ accountIds: [] }), /하나 이상/);
  assert.match(ask({ reasonCategories: [] }), /사유 범주/);
  assert.match(ask({ dueAt: iso(NOW + DAY - 1) }), /24시간/);
  assert.match(ask({ dueAt: '' }), /기한/);
  for (const status of ['DECISION_PENDING', 'ACTIONED', 'CLEARED']) assert.match(validateAppealRequest({ ...c, status }, { accountIds: [A2], reasonCategories: ['MACRO_BOT'], dueAt: iso(NOW + 3 * DAY) }, NOW), /상태/, status);
});

test('SCR-071 조치 요청은 소명 전·기한 전·취소 마감 뒤에 막히고 까닭이 저마다 다르다(C5·C9·C15)', () => {
  const at = (over) => mapCaseDetail(rawCase({ approvalId: null, ...over }));
  assert.match(actionBlock(at({ status: 'INVESTIGATING' }), 'CANCEL_TICKETS', NOW), /소명을 요청하고 기한이 지난 뒤/);
  const waiting = at({ status: 'APPEAL_PENDING', appealDueAt: iso(NOW + HOUR) });
  assert.match(actionBlock(waiting, 'RESTRICT', NOW), /소명 기한이 지난 뒤/);
  assert.equal(actionBlock(waiting, 'RESTRICT', NOW + HOUR), null);
  const due = at({ status: 'APPEAL_PENDING', appealDueAt: iso(NOW - HOUR), cancelDeadlineAt: iso(NOW) });
  assert.match(actionBlock(due, 'CANCEL_TICKETS', NOW), /취소 마감이 지나/);
  assert.equal(actionBlock(due, 'RESTRICT', NOW), null);
  assert.match(actionBlock(at({ status: 'ACTIONED' }), 'CANCEL_TICKETS', NOW), /상태/);
  assert.match(actionBlock(at({ status: 'ACTIONED', members: [member(A1, { objectionResult: 'SUBMITTED' })] }), 'RESTRICT', NOW), /이의/);
  assert.match(actionBlock(at({ status: 'APPEAL_PENDING', members: [member(A1, { appealResult: 'SUBMITTED' })] }), 'RESTRICT', NOW), /계정이 없습니다/);
  const ask = (over) => validateActionRequest(due, { fraudAction: 'RESTRICT', accountIds: [A1], reason: '근거', ...over }, NOW);
  assert.equal(ask({}), undefined);
  assert.match(ask({ accountIds: [A3] }), /할 수 없는 계정/);
  assert.match(ask({ reason: ' ' }), /근거/);
  assert.deepEqual(actionRequestBody({ fraudAction: 'RESTRICT', accountIds: [A1], reason: ' 제한 ', restrictionEndsAt: iso(NOW + DAY) }), { fraudAction: 'RESTRICT', accountIds: [A1], reason: '제한', restrictionEndsAt: iso(NOW + DAY) });
});

test('SCR-071 이용 제한 풀기는 이의가 인정됐고 지금 제한 중인 계정만 고른다(그 밖을 넣으면 서버가 요청 전체를 거절한다)', () => {
  const c = mapCaseDetail(rawCase({ status: 'OBJECTED', members: [member(A1, { objectionResult: 'ACCEPTED', restrictedUntil: iso(NOW + DAY) }), member(A2, { objectionResult: 'ACCEPTED', restrictedUntil: null }), member(A3, { objectionResult: 'REJECTED', restrictedUntil: iso(NOW + DAY) })] }));
  assert.deepEqual(actionTargets(c, 'LIFT_RESTRICTION', NOW), [A1]);
  assert.equal(actionBlock(c, 'LIFT_RESTRICTION', NOW), null);
});

test('SCR-071 열린 승인 업무는 사건 기록에서 찾고, 반려·만료·실행으로 닫힌 요청은 열렸다고 하지 않는다', () => {
  const asked = { seq: 5, kind: 'ACTION_REQUESTED', actorId: 'admin-1', note: null, detail: { approvalId: 'ap-1', action: 'CANCEL_TICKETS', accountIds: [A1, A2], targets: [{}, {}, {}] }, occurredAt: iso(NOW) };
  const after = (...events) => openRequestOf({ events: [asked, ...events.map((e, i) => ({ seq: 6 + i, actorId: null, note: null, occurredAt: iso(NOW), ...e }))] });
  assert.deepEqual(after(), { approvalId: 'ap-1', action: 'CANCEL_TICKETS', accountCount: 2, ticketCount: 3, requestedAt: iso(NOW), requestedBy: 'admin-1' });
  // 두 곳 반영을 기다리거나 실행에 실패한 요청은 아직 열려 있다
  assert.equal(after({ kind: 'ACTION_APPROVED', detail: { approvalId: 'ap-1', approved: true, waiting: true } })?.approvalId, 'ap-1');
  assert.equal(after({ kind: 'ACTION_FAILED', detail: { approvalId: 'ap-1' } })?.approvalId, 'ap-1');
  for (const kind of ['ACTION_REJECTED', 'ACTION_EXPIRED', 'ACTION_EXECUTED']) assert.equal(after({ kind, detail: { approvalId: 'ap-1' } }), null, kind);
  assert.equal(openRequestOf({ events: [] }), null);
});

test('C-T71 ⑥ 정상 종료와 증거 묶음·보존 이유/끝·내보내기 본문은 서버 규칙과 같다', () => {
  assert.equal(validateClearance({ reason: '근거 없음' }), undefined);
  assert.match(validateClearance({ reason: ' ' }), /사유/);
  assert.deepEqual(clearanceBody({ reason: '근거 없음', outcomeLabel: 'HUMAN' }), { reason: '근거 없음', outcomeLabel: 'HUMAN' });

  assert.equal(holdChangeIssue({ holdReason: 'OBJECTION', status: 'SEALED' }, 'DISPUTE', '민사 소송 접수'), undefined);
  assert.match(holdChangeIssue({ holdReason: 'DISPUTE', status: 'SEALED' }, 'INVESTIGATION', '수사 착수'), /한 번/);
  assert.match(holdChangeIssue({ holdReason: 'OBJECTION', status: 'SEALED' }, 'DISPUTE', '짧음'), /5자/);
  assert.match(holdChangeIssue({ holdReason: 'OBJECTION', status: 'DISPOSED' }, 'DISPUTE', '민사 소송 접수'), /파기/);
  assert.deepEqual(holdChangeBody('INVESTIGATION', '수사 착수'), { holdReason: 'INVESTIGATION', basis: '수사 착수' });

  assert.equal(holdEndIssue({ holdReason: 'DISPUTE', status: 'SEALED', holdEndRequest: null }, '분쟁 종결'), undefined);
  assert.match(holdEndIssue({ holdReason: 'OBJECTION', status: 'SEALED', holdEndRequest: null }, '이의 종결'), /분쟁|수사/);
  assert.match(holdEndIssue({ holdReason: 'DISPUTE', status: 'SEALED', holdEndRequest: { requestedBy: 'a' } }, '분쟁 종결'), /기다/);
  assert.match(holdEndIssue({ holdReason: 'DISPUTE', status: 'SEALED', holdEndRequest: null }, '짧음'), /5자/);
  assert.deepEqual(holdEndRequestBody('분쟁 종결'), { basis: '분쟁 종결' });

  assert.deepEqual(exportBody('COMPLAINT', '고소장'), { kind: 'COMPLAINT', reason: '고소장' });
  assert.deepEqual(exportBody('AUTHORITY', '기관 제출', B1), { kind: 'AUTHORITY', reason: '기관 제출', dataRequestId: B1 });
});

test('FX-T20 ⑪ [ASVS v5.0.0-5.4.1] 내려받는 파일 이름은 서버 Content-Disposition을 쓰고, 기관 제출은 자료 요청 번호가 있어야 한다', () => {
  assert.equal(exportIssue('AUTHORITY', '기관 제출'), '자료 요청 번호가 필요합니다');
  assert.equal(exportIssue('AUTHORITY', '기관 제출', B1), undefined);
  assert.equal(exportIssue('PROMOTER', ''), '사유를 적어 주세요');
  assert.equal(exportFilename('COMPLAINT', 'attachment; filename="complaint-CASE-2610-0007.json"', 'c'), 'complaint-CASE-2610-0007.json');
  assert.equal(exportFilename('PROMOTER', null, 'CASE-2610-0007'), 'promoter-report-CASE-2610-0007.csv');
  assert.equal(exportFilename('COMPLAINT', undefined, 'CASE-2610-0007'), 'complaint-CASE-2610-0007.json');
  assert.equal(exportContentType('PROMOTER'), 'text/csv; charset=utf-8');
  assert.equal(exportContentType('COMPLAINT'), 'application/json');
});

test('FX-T20 ⑫ 내보내기 오류는 한도·봉인 전·파기·자료 요청으로 갈린다', () => {
  assert.match(workbenchProblem({ status: 429, type: 'export-rate-limited' }), /한도/);
  assert.match(workbenchProblem({ status: 409, type: 'evidence-not-sealed' }), /봉인/);
  assert.match(workbenchProblem({ status: 410, type: 'evidence-disposed' }), /파기/);
  assert.match(workbenchProblem({ status: 422, type: 'data-request-required' }), /자료 요청/);
  assert.match(workbenchProblem({ status: 409, type: 'data-request-not-approved' }), /승인/);
});

test('ADR-0558 SCR-071 소명 요청이 전달되지 않은 계정은 고를 수 없고 막힌 까닭을 보인다. 전달되고 기한이 지난 계정은 고를 수 있다', async () => {
  const { appealNoticeText } = await import('./investigation-case.ts');
  const now = Date.parse('2099-01-05T00:00:00.000Z');
  const m = (accountId, status, over = {}) => ({ accountId, ticketCount: 1, appealResult: 'PENDING', appealDueAt: '2099-01-04T00:00:00.000Z', appealNotice: { status, deliveredAt: status === 'DELIVERED' ? '2099-01-01T00:00:00.000Z' : null }, ...over });
  const c = mapCaseDetail({ caseId: 'c', eventId: 'e', status: 'APPEAL_PENDING', members: [m('pending', 'PENDING'), m('failed', 'FAILED', { appealResult: 'EXPIRED' }), m('late', 'DELIVERED'), m('early', 'DELIVERED', { appealDueAt: '2099-01-06T00:00:00.000Z' }), m('rejected', 'ANSWERED', { appealResult: 'REJECTED' })] });
  for (const action of ['CANCEL_TICKETS', 'RESTRICT']) assert.deepEqual(actionTargets(c, action, now), ['late', 'rejected'], action);
  assert.match(appealNoticeText(c.members[1]), /전달 실패.*표 취소와 이용 제한을 할 수 없/);
  assert.match(appealNoticeText(c.members[2]), /전달됨\(1월 1일/);
  assert.match(workbenchProblem({ status: 409, type: 'https://peaket.example/problems/appeal-notice-not-delivered' }), /전달됐다는 기록이 없어/);
});

test('SCR-071 작업대의 실패 글은 내보내기 글을 빌려 쓰지 않고 까닭마다 다르다', async () => {
  const { workbenchProblem } = await import('./investigation-case.ts');
  assert.match(workbenchProblem({ status: 409, type: 'fraud-case-state' }), /지금 사건 상태/);
  assert.match(workbenchProblem({ status: 412 }), /먼저 고쳤습니다/);
  assert.match(workbenchProblem({ status: 422, type: 'restriction-too-long' }), /1년까지만/);
  for (const status of [0, 400, 403, 404, 410, 429, 503]) assert.doesNotMatch(workbenchProblem({ status }), /내보내/, String(status));
});
