// SCR-042 예매 제한 소명의 실제 화면 모델 시험(ADR-0213 결정 3, d5 §5.24, openapi getMyBookingRestriction·createAppeal·listAppeals·getAppeal).
// ① 제한 상태 → 폼 ② 제출 본문·성공 상태 ③ 기한 경과·이미 제출 ④ 401·5xx ⑤ 실제 경로 갈래를 확인한다.
// `pnpm --filter @peaket/web test`가 타입 지우기로 .ts를 그대로 읽는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  appealLiveProblem,
  appealResultBadge,
  appealResultText,
  appealReviewText,
  appealScheduleText,
  appealStatusText,
  createAppealBody,
  findRestrictionAppeal,
  mapAppeal,
  mapRestriction,
  remainingHoursText,
  resolveAppealTarget,
  resolveRestrictionScreen,
  resultDueDateText,
  restrictionReasonText,
  restrictionScheduleText,
} from './restriction-live.ts';

const HOUR = 3_600_000;
const NOW = Date.parse('2026-10-25T03:00:00.000Z'); // 10/25(일) 12:00 KST
const RID = '0194b220-0000-7000-8000-000000000101';
const CASE = '0194b220-0000-7000-8000-000000000301';

const restrictionRaw = (over = {}) => ({
  status: 'ACTIVE',
  restrictionId: RID,
  reasonCode: 'FRAUD',
  startsAt: '2026-10-24T03:00:00.000Z',
  endsAt: null,
  appealDueAt: '2026-10-27T09:00:00.000Z', // 10/27(화) 18:00 KST
  ...over,
});

const appealRaw = (over = {}) => ({
  appealId: '0194b220-0000-7000-8000-000000000201',
  kind: 'RESTRICTION',
  targetId: RID,
  status: 'SUBMITTED',
  result: null,
  resultNote: null,
  reasonCode: 'FRAUD',
  dueAt: '2026-10-27T09:00:00.000Z',
  resultDueAt: '2026-10-28T09:00:00.000Z', // 10/28(수) 18:00 KST
  submittedAt: '2026-10-25T01:00:00.000Z',
  decidedAt: null,
  ...over,
});

test('UI-05 ① 예매 제한 상태를 사유·기한·남은 시간으로 읽고 작성 화면을 고른다', () => {
  const r = mapRestriction(restrictionRaw(), NOW);
  assert.equal(r.status, 'ACTIVE');
  assert.equal(r.restrictionId, RID);
  assert.equal(r.reasonCode, 'FRAUD');
  assert.equal(r.reasonText, '부정 예매 이용 제한');
  assert.equal(r.dueText, '10/27(화) 18:00');
  assert.equal(r.remainingHours, 54);
  assert.equal(remainingHoursText(r.remainingHours), '남은 시간 54시간');
  assert.match(restrictionScheduleText(), /3영업일/);

  const screen = resolveRestrictionScreen(RID, r, [], NOW);
  assert.equal(screen.mode, 'form');
  if (screen.mode === 'form') assert.equal(screen.restriction.restrictionId, RID);

  // 서버가 LIFTED·EXPIRED를 NONE으로 주는 것과 모르는 값은 제한 없음이다
  assert.equal(mapRestriction(restrictionRaw({ status: 'LIFTED' }), NOW).status, 'NONE');
  assert.equal(resolveRestrictionScreen(RID, mapRestriction(restrictionRaw({ status: 'NONE' }), NOW), [], NOW).mode, 'empty');
});

test('UI-05 ② 제출 본문은 kind RESTRICTION·targetId=restrictionId이고, 성공하면 접수됨·처리 중을 보인다', () => {
  assert.deepEqual(createAppealBody({ kind: 'RESTRICTION', targetId: RID }, '  회사 일정이 바뀌어 한꺼번에 취소했습니다.  '), {
    kind: 'RESTRICTION',
    targetId: RID,
    body: '회사 일정이 바뀌어 한꺼번에 취소했습니다.',
  });

  const r = mapRestriction(restrictionRaw(), NOW);
  const appeal = mapAppeal(appealRaw());
  assert.equal(appeal.status, 'SUBMITTED');
  assert.equal(appealStatusText(appeal), '접수됨');
  assert.equal(appealReviewText(appeal), '처리 중');
  assert.equal(appealResultBadge(appeal), null);
  assert.equal(resultDueDateText(appeal.resultDueAtMs), '10/28(수)');
  assert.match(appealScheduleText(appeal), /3영업일 안\(10\/28\(수\)까지\)/);

  // 이미 낸 소명이 있으면 제한이 아직 ACTIVE여도 다시 쓰지 않고 제출 상태를 보인다
  const screen = resolveRestrictionScreen(RID, r, [appeal], NOW);
  assert.equal(screen.mode, 'submitted');
  if (screen.mode === 'submitted') assert.equal(screen.appeal.appealId, appeal.appealId);
  assert.equal(findRestrictionAppeal(RID, [appeal])?.appealId, appeal.appealId);
});

test('UI-05 ③ 기한이 지난 제한은 제출을 막고, 처리된 소명은 결과·닫힘 화면으로 보인다', () => {
  const overdue = mapRestriction(restrictionRaw({ appealDueAt: '2026-10-24T03:00:00.000Z' }), NOW);
  assert.equal(overdue.remainingHours, 0);
  assert.equal(resolveRestrictionScreen(RID, overdue, [], NOW).mode, 'overdue');

  // 끝 시각이 지난 제한은 풀린 것으로 본다
  const ended = mapRestriction(restrictionRaw({ endsAt: '2026-10-25T01:00:00.000Z' }), NOW);
  assert.equal(resolveRestrictionScreen(RID, ended, [], NOW).mode, 'empty');

  const decided = mapAppeal(appealRaw({ status: 'DECIDED', result: 'LIFTED', decidedAt: '2026-10-26T00:00:00.000Z' }));
  const result = resolveRestrictionScreen(RID, overdue, [decided], NOW);
  assert.equal(result.mode, 'result');
  assert.deepEqual(appealResultBadge(decided), { text: '제한 해제', tone: 'success' });
  assert.match(appealResultText(decided) ?? '', /다시 예매/);

  const kept = mapAppeal(appealRaw({ status: 'DECIDED', result: 'KEPT', resultNote: '일정 변경을 확인할 수 없습니다' }));
  assert.deepEqual(appealResultBadge(kept), { text: '제한 유지', tone: 'danger' });
  assert.equal(kept.resultNote, '일정 변경을 확인할 수 없습니다');

  const invalid = mapAppeal(appealRaw({ status: 'INVALID' }));
  assert.equal(resolveRestrictionScreen(RID, overdue, [invalid], NOW).mode, 'closed');
});

test('UI-05 ③ 양도 회수 결과는 회수하지 않음·회수됨이고 공개 원천이 없어 폼을 만들지 않는다', () => {
  const notReclaimed = mapAppeal(appealRaw({ kind: 'RECLAIM', result: 'NOT_RECLAIMED', status: 'DECIDED', dueAt: null }));
  assert.deepEqual(appealResultBadge(notReclaimed), { text: '회수하지 않음', tone: 'success' });
  assert.match(appealScheduleText(notReclaimed), /입장이 시작되기 전/);

  const reclaimed = mapAppeal(appealRaw({ kind: 'RECLAIM', result: 'RECLAIMED', status: 'DECIDED', dueAt: null }));
  assert.deepEqual(appealResultBadge(reclaimed), { text: '회수됨', tone: 'danger' });
  assert.match(appealResultText(reclaimed) ?? '', /결제한 분/);
});

test('UI-05 ④ 401·409·404·5xx·오프라인을 화면 문구로 바꾼다', () => {
  const auth = appealLiveProblem({ status: 401 });
  assert.equal(auth.kind, 'auth');
  assert.equal(auth.retry, false);
  assert.match(auth.message, /로그인/);

  const conflict = appealLiveProblem({ status: 409 }, 'submit');
  assert.equal(conflict.kind, 'conflict');
  assert.equal(conflict.retry, false);
  assert.match(conflict.message, /기한|이미/);

  assert.equal(appealLiveProblem({ status: 404 }).kind, 'not-found');
  assert.equal(appealLiveProblem({ status: 422 }, 'submit').kind, 'invalid');

  const server = appealLiveProblem({ status: 500 });
  assert.equal(server.kind, 'unavailable');
  assert.equal(server.retry, true);
  assert.match(server.message, /잠시 뒤/);
  assert.equal(appealLiveProblem({ status: 503 }, 'submit').kind, 'unavailable');

  const offline = appealLiveProblem(new TypeError('Failed to fetch'));
  assert.equal(offline.kind, 'offline');
  assert.equal(offline.retry, true);
  assert.match(offline.message, /연결/);
});

test('UI-05 ⑤ 실제 주소의 갈래: 제한/양도 회수는 restriction, 부정 예매는 fraud, 모르는 id는 other', () => {
  const r = mapRestriction(restrictionRaw(), NOW);
  assert.equal(resolveAppealTarget(RID, r, []), 'restriction');
  assert.equal(resolveAppealTarget(RID, r, [mapAppeal(appealRaw())]), 'restriction');
  assert.equal(resolveAppealTarget(CASE, mapRestriction(restrictionRaw({ status: 'NONE' }), NOW), [mapAppeal(appealRaw({ kind: 'FRAUD_CASE', targetId: CASE, appealId: 'ap-fraud' }))]), 'fraud');
  assert.equal(resolveAppealTarget('unknown', mapRestriction(restrictionRaw({ status: 'NONE' }), NOW), []), 'other');

  assert.equal(restrictionReasonText('FRAUD'), '부정 예매 이용 제한');
  assert.equal(restrictionReasonText(null), '예매 제한');
  assert.equal(restrictionReasonText('CANCEL_ABUSE'), '예매 제한(CANCEL_ABUSE)');
  assert.equal(mapRestriction(restrictionRaw({ appealDueAt: null }), NOW).dueText, '안내 없음');
});
