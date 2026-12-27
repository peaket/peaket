// 사후 검토 보고서의 실제 요청 흐름 시험(F-03-7 T23, FR-030, ASVS v5.0.0-14.2.1).
// 정본: openapi GET·POST /v1/ops/commands/{commandId}/post-review·post-review-confirmation(역할 commander, 멱등 키·재인증 없음),
// docs/frontend.md §4.1 '오류 모양'(서버 title·detail 원문은 보이지 않는다), d5 §9.2 공통 403·500.
// 가짜는 REST 경계(전역 fetch)만 쓰고, 본문·권한 판단은 진짜 모델을 쓴다.
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { C1, fakeRest, json, problem } from './commands.test.fakes.mjs';

register('../../dashboard/ui/board.test.resolve.mjs', import.meta.url);
globalThis.__PREVIEW__ = false;
globalThis.__OPS_API_ORIGIN__ = 'https://ops-api.test';

const GET = `/v1/ops/commands/${C1}/post-review`;
const POST = `/v1/ops/commands/${C1}/post-review`;
const CONFIRM = `/v1/ops/commands/${C1}/post-review-confirmation`;
const raw = (over = {}) => ({
  commandId: C1,
  type: 'AUTOMATION_STOP',
  state: 'ACKED',
  reason: '자동 조절 오작동',
  executor: { adminAccountId: 'acc-1', displayName: null, role: 'commander' },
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
  execution: { dispatchedAt: null, ackedAt: null, attempts: 0 },
  actionsDuringStop: [],
  impact: { stopped: true, stopDurationSec: null },
  resumption: { revertRequestedAt: null, revertedAt: null, requestedBy: null, approvedBy: null },
  unavailable: [],
  ...over,
});
const submitBody = {
  trigger: 'CONTROL_MALFUNCTION',
  triggerDetail: '자동 조절이 목표를 잘못 올렸습니다',
  whyNoSecondApproval: '목표가 그 자리에 머물 뿐입니다',
  followUps: [],
};

/** 화면처럼 서버 값 캐시를 거쳐 읽는다 */
async function readReview(commandId) {
  const { postReviewQuery } = await import('./post-review-query.ts');
  const { queryClient } = await import('../../../shared/api/query-client.ts');
  queryClient.clear();
  return queryClient.fetchQuery(postReviewQuery(commandId));
}

test('F-03-7 T23-1 조회는 GET 한 번이고 본문·머리에 자격 증명을 싣지 않는다', async () => {
  const api = fakeRest();
  api.install();
  api.on('GET', GET, () => json(200, raw()));
  const r = await readReview(C1);
  assert.equal(r.commandId, C1);
  const sent = api.sent('GET', GET);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].headers['idempotency-key'], undefined);
  assert.equal(sent[0].headers['x-reauth-token'], undefined);
  assert.equal(sent[0].query.reason, undefined);
});

test('F-03-7 T23-2 제출·검토는 commander만이고, 부르면 몸통으로만 보내며 멱등 키·재인증 토큰을 붙이지 않는다', async () => {
  const api = fakeRest();
  api.install();
  api.on('POST', POST, () => json(201, raw({ submittedAt: '2026-11-23T12:00:00.000Z', report: { ...submitBody, followUps: [] } })));
  api.on('POST', CONFIRM, () => json(200, raw({ submittedAt: '2026-11-23T12:00:00.000Z', confirmedAt: '2026-11-23T13:00:00.000Z', assessment: 'APPROPRIATE', comment: '적절했습니다' })));
  const { createPostReviewActions } = await import('./post-review-actions.ts');
  const commander = createPostReviewActions({ role: 'commander', layout: 'desktop' });
  const submit = await commander.submit(C1, submitBody);
  assert.equal(submit.kind, 'done');
  assert.equal(submit.view.commandId, C1);
  const confirm = await commander.confirm(C1, { assessment: 'APPROPRIATE', comment: '적절했습니다' });
  assert.equal(confirm.kind, 'done');
  const posts = api.sent('POST', POST);
  assert.equal(posts.length, 1);
  assert.deepEqual(posts[0].body, submitBody);
  assert.equal(posts[0].headers['idempotency-key'], undefined, '계약에 멱등 키가 없다');
  assert.equal(posts[0].headers['x-reauth-token'], undefined, '계약에 재인증이 없다');
  const confirms = api.sent('POST', CONFIRM);
  assert.equal(confirms.length, 1);
  assert.deepEqual(confirms[0].body, { assessment: 'APPROPRIATE', comment: '적절했습니다' });
});

test('F-03-7 T23-3 operator·휴대폰 commander의 제출·검토는 요청 0이고 까닭이 보인다', async () => {
  const api = fakeRest();
  api.install();
  const { createPostReviewActions } = await import('./post-review-actions.ts');
  const operator = createPostReviewActions({ role: 'operator', layout: 'desktop' });
  const phone = createPostReviewActions({ role: 'commander', layout: 'phone' });
  const a = await operator.submit(C1, submitBody);
  assert.equal(a.kind, 'blocked');
  assert.match(a.reason, /commander/);
  const b = await phone.confirm(C1, { assessment: 'APPROPRIATE', comment: '좋았습니다' });
  assert.equal(b.kind, 'blocked');
  assert.match(b.reason, /태블릿이나 데스크톱/);
  assert.equal(api.sent('POST', POST).length, 0);
  assert.equal(api.sent('POST', CONFIRM).length, 0);
});

test('F-03-7 T23-4 403·404·409·422·503을 서로 다른 우리 글로 바꾸고 서버 원문은 싣지 않는다', async () => {
  const api = fakeRest();
  api.install();
  api.on('POST', POST, [
    () => problem(403, 'post-review-not-executor'),
    () => problem(409, 'post-review-conflict', { detail: 'already-submitted' }),
    () => problem(422, 'post-review-invalid', { detail: 'trigger' }),
  ]);
  api.on('POST', CONFIRM, [() => problem(503, 'admin-account-unavailable', { retryAfter: 5 }), () => problem(403, 'post-review-self-confirm')]);
  api.on('GET', GET, [() => problem(404, 'post-review-not-open'), () => problem(404, 'not-found')]);
  const { createPostReviewActions } = await import('./post-review-actions.ts');
  const a = createPostReviewActions({ role: 'commander', layout: 'desktop' });
  const notExecutor = await a.submit(C1, submitBody);
  const conflict = await a.submit(C1, submitBody);
  const invalid = await a.submit(C1, submitBody);
  const unavailable = await a.confirm(C1, { assessment: 'APPROPRIATE', comment: '좋았습니다' });
  const self = await a.confirm(C1, { assessment: 'APPROPRIATE', comment: '좋았습니다' });
  const { postReviewProblemOf } = await import('./post-review-actions.ts');
  const missing = await readReview(C1).then(() => assert.fail('404인데 읽었다'), postReviewProblemOf);
  assert.match(notExecutor.message, /실행한 commander만/);
  assert.match(conflict.message, /이미 제출했거나 검토를 마쳤거나/);
  assert.match(invalid.message, /값이 올바르지 않습니다/);
  assert.match(unavailable.message, /관리 계정 서비스/);
  assert.match(self.message, /실행한 분은 검토할 수 없습니다/);
  assert.match(missing.message, /명령이 처음 전파된 뒤에 열립니다/);
  const unknown = await readReview(C1).then(() => assert.fail('404인데 읽었다'), postReviewProblemOf);
  assert.match(unknown.message, /^명령을 찾을 수 없습니다/);
  for (const r of [notExecutor, conflict, invalid, unavailable, self, missing]) {
    assert.equal(r.message.includes('서버 원문 제목'), false);
    assert.equal(r.message.includes('sql:'), false);
  }
});
