// SCR-073 알림 템플릿 화면 모델 시험(ADR-0391, d5 §7.20, notify §4.12). 구현 전 트리에는 모델이 없어 가져오기부터 실패한다.
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

register('../../dashboard/ui/board.test.resolve.mjs', import.meta.url);
globalThis.__PREVIEW__ = false;

async function model() {
  return import('./notification-templates.ts');
}

const ALL = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'C9', 'C10'];

test('N-T37 ① 역할·기기별 단추: viewer·cs_agent는 읽기, operator는 등록·제출, cs_lead는 검토, commander는 활성·폐기, 휴대폰은 읽기만', async () => {
  const { notificationAvailability } = await model();
  const can = (role, layout, action) => notificationAvailability({ role, layout, action });

  for (const action of ['create', 'submit', 'refresh', 'review', 'activate', 'retire']) {
    assert.equal(can('viewer', 'desktop', action).allowed, false, `viewer ${action}`);
    assert.equal(can('cs_agent', 'desktop', action).allowed, false, `cs_agent ${action}`);
    assert.equal(can('commander', 'phone', action).allowed, false, `phone ${action}`);
    assert.match(can('commander', 'phone', action).reason, /휴대폰/);
  }
  assert.equal(can('operator', 'desktop', 'create').allowed, true);
  assert.equal(can('operator', 'desktop', 'submit').allowed, true);
  assert.equal(can('operator', 'desktop', 'refresh').allowed, true);
  assert.equal(can('operator', 'desktop', 'activate').allowed, false);
  assert.match(can('operator', 'desktop', 'activate').reason, /총괄 책임자/);
  assert.equal(can('cs_lead', 'desktop', 'review').allowed, true);
  assert.equal(can('cs_lead', 'desktop', 'create').allowed, false);
  assert.equal(can('commander', 'tablet', 'activate').allowed, true);
  assert.equal(can('commander', 'tablet', 'retire').allowed, true);
  assert.equal(can('commander', 'tablet', 'review').allowed, false);
});

test('N-T37 ② 초안·검토·폐기 입력 검사가 계약 한도를 지킨다', async () => {
  const { createIssue, reviewIssue, retireIssue } = await model();
  assert.equal(createIssue({ kind: 'BOOKING_CONFIRMED', locale: 'ko', version: '1' }), null);
  assert.equal(createIssue({ kind: 'EVENT_CANCELLATION_CONFIRMED', locale: 'zh', version: '2' }), null);
  assert.match(createIssue({ kind: '', locale: 'ko', version: '1' }), /종류/);
  assert.match(createIssue({ kind: '가'.repeat(1), locale: 'ko', version: '1' }), /영문/);
  assert.match(createIssue({ kind: 'BOOKING_CONFIRMED', locale: 'fr', version: '1' }), /언어/);
  assert.match(createIssue({ kind: 'BOOKING_CONFIRMED', locale: 'ko', version: '0' }), /1 이상/);
  assert.match(createIssue({ kind: 'BOOKING_CONFIRMED', locale: 'ko', version: '1.5' }), /1 이상/);

  assert.equal(reviewIssue({ decision: 'APPROVED', checks: ALL, note: '' }), null);
  assert.match(reviewIssue({ decision: 'APPROVED', checks: ALL.filter((id) => id !== 'C5'), note: '' }), /C5/);
  assert.match(reviewIssue({ decision: 'REJECTED', checks: ALL, note: '   ' }), /반려 사유/);
  assert.match(reviewIssue({ decision: 'REJECTED', checks: ALL, note: 'ㄱ'.repeat(1001) }), /1000/);
  assert.equal(reviewIssue({ decision: 'REJECTED', checks: ALL, note: 'C5 법정 고지가 빠졌습니다' }), null);

  assert.match(retireIssue({ reason: ' ' }), /폐기 사유/);
  assert.match(retireIssue({ reason: 'ㄱ'.repeat(201) }), /200/);
  assert.equal(retireIssue({ reason: '법정 고지가 틀렸습니다' }), null);
});

test('N-T37 ③ 서버 오류를 우리 글로 바꾸고 계약에 있는 401·403·404·409·412·422·428·503을 가른다', async () => {
  const { notificationProblem } = await model();
  assert.match(notificationProblem({ status: 401 }), /로그인/);
  assert.match(notificationProblem({ status: 403 }), /권한/);
  assert.match(notificationProblem({ status: 404 }), /찾을 수 없/);
  assert.match(notificationProblem({ status: 409 }), /먼저 바꿨|지금 상태/);
  assert.match(notificationProblem({ status: 412 }), /먼저 바꿨/);
  assert.match(notificationProblem({ status: 422 }), /값을 확인/);
  assert.match(notificationProblem({ status: 428 }), /먼저/);
  assert.match(notificationProblem({ status: 503 }), /카카오/);
  assert.match(notificationProblem({ status: 409, type: 'notification-template-version-exists' }), /이미 있는 버전/);
  assert.match(notificationProblem({ status: 409, type: 'notification-template-review-required' }), /검토 항목 10가지/);
  assert.match(notificationProblem({ status: 409, type: 'notification-template-hash-mismatch' }), /해시|문안/);
  assert.match(notificationProblem({ status: 403, type: 'notification-template-activation-forbidden' }), /같은 사람/);
  assert.match(notificationProblem({ status: 409, type: 'notification-template-invalid-state' }), /상태/);
  assert.match(notificationProblem({ status: 503, type: 'notify-sender-unavailable' }), /카카오/);
  assert.match(notificationProblem({ status: 422, type: 'idempotency-key-reused' }), /요청 키/);
  assert.match(notificationProblem({ status: 0 }), /잠시 후|다시/);
});

test('N-T37 ④ 본문 변수는 #{} 글자로 남기고, 다음 할 일·제출자·기간 표시가 상태와 맞는다', async () => {
  const { splitVariables, nextAction, submitterOf, daysSince, shortHash, stampKst } = await model();
  assert.deepEqual(splitVariables('안내 #{공연명} 끝'), [
    { text: '안내 ', variable: false },
    { text: '#{공연명}', variable: true },
    { text: ' 끝', variable: false },
  ]);
  assert.deepEqual(splitVariables('#{공연명}#{좌석}'), [
    { text: '#{공연명}', variable: true },
    { text: '#{좌석}', variable: true },
  ]);
  assert.deepEqual(splitVariables('변수 없음'), [{ text: '변수 없음', variable: false }]);

  assert.match(nextAction('DRAFT'), /내부 검토/);
  assert.match(nextAction('READY'), /심사 요청/);
  assert.match(nextAction('APPROVED'), /사용 시작/);
  assert.match(nextAction('ACTIVE'), /운영/);
  assert.match(nextAction('SUSPENDED'), /문자 대체/);
  assert.equal(submitterOf({ events: [{ eventId: 'e', event: 'SUBMITTED', actorId: 'acc-1', createdAt: '2026-12-01T00:00:00Z' }] }), 'acc-1');
  assert.equal(submitterOf({ events: [] }), null);
  assert.equal(daysSince('2026-12-01T00:00:00.000Z', Date.parse('2026-12-02T00:00:00.000Z')), 1);
  assert.equal(daysSince('not-a-date'), 0);
  assert.equal(shortHash('a'.repeat(64)), 'aaaaaaaa…');
  assert.equal(shortHash('abc'), 'abc');
  assert.match(stampKst('2026-12-02T03:00:00.000Z'), /KST$/);
  assert.equal(stampKst(null), '—');
  assert.equal(stampKst('not-a-date'), '—');
});
