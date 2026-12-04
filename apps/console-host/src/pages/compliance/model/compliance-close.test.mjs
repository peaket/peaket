// F-03-7-close T28: 자료 추출 요청자 본인의 승인을 서버가 403 data-request-self-approval로 막을 때 화면 글(C-T59 ②, 시험 먼저).
// 정본: docs/design/d5-screen-blueprint.md SCR-032 '요청자 본인에게는 [ 승인 ] 비활성 + 이유 "요청한 분은 승인할 수 없습니다. 다른 commander가 승인합니다"',
// docs/features/control-tower.md §9 '자료 추출·제출 승인'(요청자가 아닌 commander가 승인), docs/frontend.md §4.1(서버 title·detail을 화면에 그대로 보이지 않는다),
// openapi x-peaket-problem-types data-request-self-approval(403). 계획 docs/review/plans/F-03-7-close.md §4.4 '구현이 새로 만드는 글'.
// 구현 전 트리에서는 그 문제 종류도 일반 403 글('…권한이 없습니다')로 바뀌어 ①이 실패한다.
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

register('../../dashboard/ui/board.test.resolve.mjs', import.meta.url);

const load = () => import('./compliance.ts');

/** d5 SCR-032 요청자 본인 승인 막힘 이유 글(정본 글 그대로) */
const SELF_APPROVAL = '요청한 분은 승인할 수 없습니다. 다른 commander가 승인합니다';
/** 서버 원문(openapi data-request-self-approval title과 다르게 고른 시험 값). 화면 글에 섞이면 안 된다 */
const SERVER_DETAIL = '요청자 본인(시험 원문 7f3a)은 승인하거나 거부할 수 없습니다';
const SERVER_TITLE = '요청자 본인은 승인하거나 거부할 수 없습니다';

test('F-03-7 T28 C-T59 ② ① 본인 승인 403(data-request-self-approval)은 정본 글이고 서버 title·detail을 싣지 않는다', async () => {
  const { complianceProblemMessage } = await load();
  const got = complianceProblemMessage({ status: 403, type: 'data-request-self-approval', detail: SERVER_DETAIL, title: SERVER_TITLE });
  assert.equal(got, SELF_APPROVAL);
  assert.equal(got.includes('시험 원문 7f3a'), false, '서버 detail을 화면 글에 실었다');
  assert.equal(got.includes(SERVER_TITLE), false, '서버 title을 화면 글에 실었다');
});

test('F-03-7 T28 C-T59 ② ② 다른 403·재인증 만료 403·503은 본인 승인 글로 바뀌지 않고 서버 원문도 싣지 않는다', async () => {
  const { complianceProblemMessage } = await load();
  const other403 = complianceProblemMessage({ status: 403, type: 'forbidden', detail: SERVER_DETAIL });
  const reauth = complianceProblemMessage({ status: 403, type: 'reauth-required', detail: SERVER_DETAIL });
  const unavailable = complianceProblemMessage({ status: 503, type: 'compliance-core-unavailable', detail: SERVER_DETAIL });
  for (const [name, text] of [['다른 403', other403], ['재인증 만료 403', reauth], ['503', unavailable]]) {
    assert.notEqual(text, SELF_APPROVAL, `${name}이 본인 승인 글로 바뀌었다`);
    assert.equal(text.includes('시험 원문 7f3a'), false, `${name} 글에 서버 detail이 실렸다`);
    assert.equal(text.trim().length > 0, true, `${name} 글이 비었다`);
  }
  // 앞 계획 T8·T27과 같은 뜻을 지킨다: 권한 403은 권한을, 재인증 만료는 다시 인증을, 503은 다시 시도를 말한다
  assert.match(other403, /권한/);
  assert.match(reauth, /다시 인증/);
  assert.match(unavailable, /다시 시도/);
  // 재인증 만료와 일반 권한 403은 서로 다른 글이다(재인증 만료를 권한 없음으로 읽지 않게)
  assert.notEqual(reauth, other403);
});
