// 명령 3·11 사후 검토 보고서의 모델 시험(F-03-7 T21·T22, FR-030, POL-021 C-4, C-T10 ②·C-T46 ②, 시험 먼저).
// 정본: docs/features/control-tower.md §6(항목 8개·명령마다 다른 계기·명령 11만 '2인 승인을 기다리지 않은 이유'·48시간/7일),
// openapi CommandPostReview·createOpsCommandPostReview(계기 enum·2,000자·NFC·제어 문자·https 링크·명령마다 맞는 계기),
// docs/design/d5-screen-blueprint.md §7.3 '명령 11 사후 검토 보고서 폼'(휴대폰은 보기만, 실행자 검토 금지).
// 구현 전 트리에는 model/post-review.ts가 없어 가져오기부터 실패한다.
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

register('../../dashboard/ui/board.test.resolve.mjs', import.meta.url);

const load = () => import('./post-review.ts');
const AT = '2026-11-23T11:00:00.000Z';
const ME = 'acc-commander-1';

/** openapi CommandPostReview(시험이 읽는 칸만 채운다) */
function raw(over = {}) {
  return {
    commandId: '6f1c1b5e-1d2a-4f3b-9c4d-5e6f7a8b9c0d',
    type: 'AUTOMATION_STOP',
    state: 'ACKED',
    reason: '자동 조절이 목표를 잘못 올렸습니다',
    executor: { adminAccountId: ME, displayName: null, role: 'commander' },
    dueAt: '2026-11-25T11:00:00.000Z',
    late: false,
    submittedAt: null,
    report: null,
    confirmDueAt: null,
    confirmedAt: null,
    reviewer: null,
    assessment: null,
    comment: null,
    soloSelfReview: false,
    execution: { dispatchedAt: AT, ackedAt: AT, attempts: 1 },
    actionsDuringStop: [],
    impact: { stopped: true, stopDurationSec: null },
    resumption: { revertRequestedAt: null, revertedAt: null, requestedBy: null, approvedBy: null },
    unavailable: [{ key: 'impact.admissionTargetChange', source: 'not-wired', reason: 'source-not-wired' }],
    ...over,
  };
}

const draft = (over = {}) => ({
  trigger: 'CONTROL_MALFUNCTION',
  triggerDetail: '자동 조절이 목표를 3분 동안 두 번 올렸습니다',
  whyNoSecondApproval: '구매자에게 바로 닿는 조치가 아니고 잘못 눌러도 목표가 그 자리에 머뭅니다',
  actionsNote: '',
  impactNote: '',
  followUps: [],
  ...over,
});

test('F-03-7 T21-1 계기는 명령마다 다르고, 명령 11만 "2인 승인을 기다리지 않은 이유"가 필수다', async () => {
  const { validatePostReviewReport, postReviewReportBodyOf, triggersFor, KILL_SWITCH_TRIGGERS, AUTOMATION_STOP_TRIGGERS } = await load();
  assert.deepEqual(triggersFor('KILL_SWITCH'), KILL_SWITCH_TRIGGERS);
  assert.deepEqual(triggersFor('AUTOMATION_STOP'), AUTOMATION_STOP_TRIGGERS);
  assert.equal(KILL_SWITCH_TRIGGERS.includes('MONEY_OR_SEAT_SUSPICION'), true);
  assert.equal(AUTOMATION_STOP_TRIGGERS.includes('CONTROL_MALFUNCTION'), true);
  // 명령 3은 '2인 승인을 기다리지 않은 이유'를 쓰지 않는다(1인 실행이 규칙)
  assert.equal(validatePostReviewReport('KILL_SWITCH', draft({ trigger: 'SYSTEM_FAILURE', whyNoSecondApproval: '' })), null);
  // 명령 11은 필수
  assert.match(validatePostReviewReport('AUTOMATION_STOP', draft({ whyNoSecondApproval: '  ' })), /2인 승인을 기다리지 않은 이유/);
  // 명령에 맞지 않는 계기
  assert.match(validatePostReviewReport('AUTOMATION_STOP', draft({ trigger: 'MONEY_OR_SEAT_SUSPICION' })), /맞지 않는 계기/);
  assert.match(validatePostReviewReport('AUTOMATION_STOP', draft({ trigger: '' })), /계기를 골라/);
  const body = postReviewReportBodyOf('KILL_SWITCH', draft({ trigger: 'SYSTEM_FAILURE', whyNoSecondApproval: '무시' }));
  assert.equal(body.trigger, 'SYSTEM_FAILURE');
  assert.equal(Object.hasOwn(body, 'whyNoSecondApproval'), false, '명령 3 본문에는 그 칸이 없다');
});

test('F-03-7 T21-2 글은 NFC 한 번·앞뒤 공백 지우기·2,000자이며, 제어 문자와 양방향 제어 문자는 막는다(경계 양쪽)', async () => {
  const { validatePostReviewReport, postReviewReportBodyOf } = await load();
  const e = 'e\u0301'; // NFD é
  const body = postReviewReportBodyOf('AUTOMATION_STOP', draft({ triggerDetail: `  ${e}  ` }));
  assert.equal(body.triggerDetail, 'é', 'NFC로 정규화한다');
  assert.equal(validatePostReviewReport('AUTOMATION_STOP', draft({ triggerDetail: '가'.repeat(2000) })), null);
  assert.match(validatePostReviewReport('AUTOMATION_STOP', draft({ triggerDetail: '가'.repeat(2001) })), /2,000자/);
  assert.equal(validatePostReviewReport('AUTOMATION_STOP', draft({ triggerDetail: '줄\n바꿈\t탭은 된다' })), null, '줄바꿈·탭은 받는다');
  assert.match(validatePostReviewReport('AUTOMATION_STOP', draft({ triggerDetail: `숨은\u0000문자` })), /쓸 수 없는 문자/);
  assert.match(validatePostReviewReport('AUTOMATION_STOP', draft({ triggerDetail: `방향\u202e바꿈` })), /쓸 수 없는 문자/);
});

test('F-03-7 T21-3 후속 조치는 기한 YYYY-MM-DD·https 링크만 받고, 빈 줄은 본문에서 뺀다', async () => {
  const { validatePostReviewReport, postReviewReportBodyOf } = await load();
  const base = draft({
    followUps: [
      { task: '결제사 승인 지연 기준 다시 보기', owner: '수진', dueDate: '2026-12-01', issueUrl: 'https://github.com/peaket/peaket/issues/1' },
      { task: '', owner: '', dueDate: '', issueUrl: '' },
    ],
  });
  assert.equal(validatePostReviewReport('AUTOMATION_STOP', base), null);
  const body = postReviewReportBodyOf('AUTOMATION_STOP', base);
  assert.equal(body.followUps.length, 1, '빈 줄은 빼고 보낸다');
  assert.deepEqual(body.followUps[0], { task: '결제사 승인 지연 기준 다시 보기', owner: '수진', dueDate: '2026-12-01', issueUrl: 'https://github.com/peaket/peaket/issues/1' });
  for (const bad of [
    { ...base.followUps[0], dueDate: '2026-13-01' },
    { ...base.followUps[0], dueDate: '12/01/2026' },
    { ...base.followUps[0], issueUrl: 'http://example.com/a' },
    { ...base.followUps[0], issueUrl: 'javascript:alert(1)' },
    { ...base.followUps[0], issueUrl: 'not a url' },
    { ...base.followUps[0], task: '가'.repeat(2001) },
  ]) {
    assert.notEqual(validatePostReviewReport('AUTOMATION_STOP', draft({ followUps: [bad] })), null, JSON.stringify(bad));
  }
});

test('F-03-7 T22-1 지금 계정의 일: 실행한 commander는 제출, 다른 commander는 검토, operator·휴대폰은 보기만이다', async () => {
  const { postReviewMode } = await load();
  const submitted = raw({ submittedAt: '2026-11-23T12:00:00.000Z', report: { trigger: 'CONTROL_MALFUNCTION', triggerDetail: '설명', followUps: [] } });
  assert.equal(postReviewMode({ role: 'commander', layout: 'desktop', raw: raw(), myAccountId: ME }).mode, 'submit');
  assert.equal(postReviewMode({ role: 'commander', layout: 'tablet', raw: submitted, myAccountId: ME }).mode, 'view');
  assert.match(postReviewMode({ role: 'commander', layout: 'desktop', raw: submitted, myAccountId: ME }).reason, /실행한 분은 검토할 수 없습니다/);
  assert.equal(postReviewMode({ role: 'commander', layout: 'desktop', raw: submitted, myAccountId: 'acc-commander-2' }).mode, 'confirm');
  assert.equal(postReviewMode({ role: 'operator', layout: 'desktop', raw: raw(), myAccountId: 'acc-op' }).mode, 'view');
  const phone = postReviewMode({ role: 'commander', layout: 'phone', raw: raw(), myAccountId: ME });
  assert.equal(phone.mode, 'view');
  assert.match(phone.reason, /태블릿이나 데스크톱/);
  assert.equal(postReviewMode({ role: 'viewer', layout: 'desktop', raw: raw(), myAccountId: null }).mode, 'view');
  assert.equal(postReviewMode({ role: 'commander', layout: 'desktop', raw: null, myAccountId: ME }).mode, 'closed');
  assert.equal(postReviewMode({ role: 'commander', layout: 'desktop', raw: submitted, myAccountId: 'acc-commander-2' }).mode, 'confirm');
});

test('F-03-7 T22-2 검토는 판단과 의견이 필수이고, 의견은 제출 글과 같은 글자 규칙을 지킨다', async () => {
  const { validatePostReviewConfirmation, postReviewConfirmationBodyOf, emptyPostReviewConfirmation } = await load();
  assert.match(validatePostReviewConfirmation(emptyPostReviewConfirmation()), /정지가 적절했는지 골라/);
  assert.match(validatePostReviewConfirmation({ assessment: 'APPROPRIATE', comment: ' ' }), /검토 의견/);
  assert.match(validatePostReviewConfirmation({ assessment: 'APPROPRIATE', comment: `숨은\u0000문자` }), /쓸 수 없는 문자/);
  assert.match(validatePostReviewConfirmation({ assessment: 'APPROPRIATE', comment: '가'.repeat(2001) }), /2,000자/);
  assert.deepEqual(postReviewConfirmationBodyOf({ assessment: 'INCONCLUSIVE', comment: '  자료가 더 필요합니다  ' }), { assessment: 'INCONCLUSIVE', comment: '자료가 더 필요합니다' });
});
