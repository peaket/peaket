// SCR-047 회차 취소의 쓰기(R-T53, F-07-15, d5 §7.8, ADR-0606): 판정·반려·2인 확정·일시정지와 재개를 눌러 서버가 받은 것을 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { freshQueryClient, held, offline, ok, open, serverOf, status, textOf } from '../../../shared/lib/test-render.mjs';

const LIST = '/v1/ops/event-cancellations';
const ONE = `${LIST}/req-1`;
const TWO = `${LIST}/req-2`;
const REAUTH = '/v1/ops/auth/reauthentications';
const request = (over = {}) => ({ requestId: 'req-1', eventId: 'event-1', title: '가짜 공연', kind: 'CANCEL', status: 'REQUESTED', requestedAt: '2026-12-20T00:00:00.000Z', ...over });
const judged = (over = {}) => request({ status: 'PENDING_APPROVAL', fault: 'CONTENT_CHANGE', fanNoticeReason: '공연 취소 안내', judgedBy: { adminAccountId: 'admin-2', displayName: '수진' }, ...over });
const running = (over = {}) => judged({ status: 'RUNNING', progress: { total: 10, done: 4, failed: 1, accountPending: 1, perPg: [{ pg: 'TOSS', state: 'RUNNING', done: 4, failed: 1, unknown: 0 }] }, ...over });
const cancellationServer = (first, routes = {}) =>
  serverOf({
    [`GET ${ONE}`]: ok(first),
    [`GET ${TWO}`]: ok(judged({ requestId: 'req-2', title: '둘째 공연', fanNoticeReason: '둘째 안내' })),
    [`POST ${REAUTH}`]: ok({ next: 'DONE', reauthToken: 'reauth-token', factors: ['password', 'totp', 'passkey'], expiresInSeconds: 300 }),
    ...routes,
  });

async function openCancellation(t, server, role = 'commander') {
  const { useHostStore } = await import('../../../features/preview-host/model/host.ts');
  useHostStore.getState().setSession({ name: '수진', initial: '수', email: '', role, designations: [] });
  t.after(() => useHostStore.getState().setSession(null));
  const path = '/cancellations/req-1';
  let router;
  const s = await open(t, {
    pathname: path,
    server,
    wide: true,
    screen: async () => {
      const { ConnectedPage } = await import('./ConnectedPage.tsx');
      const element = createElement(ConnectedPage);
      router = createMemoryRouter([{ path: '/cancellations', element }, { path: '/cancellations/:requestId', element }], { initialEntries: [path] });
      return createElement(QueryClientProvider, { client: await freshQueryClient() }, createElement(RouterProvider, { router }));
    },
  });
  await s.until(() => !s.text().includes('불러오는 중'), '읽기');
  return Object.assign(s, {
    field: (label) => s.all((n) => ['input', 'textarea', 'select'].includes(n.tag) && n.closest('label')?.children[0] && textOf(n.closest('label').children[0]).startsWith(label))[0],
    fault: () => s.all((n) => n.props.name === 'judge-fault' && n.props.checked).map((n) => n.props.value),
    sent: (path) => s.server.calls.filter((c) => c.method === 'POST' && c.path === path),
    goTo: async (to) => { await router.navigate(to); await s.settle(); },
  });
}
const bodyOf = (call) => JSON.parse(call.body);
const APPROVE = 'admin 재인증하고 확정';
async function passReauth(s) {
  await s.change(s.field('비밀번호'), 'test-password');
  await s.change(s.field('인증 앱의 6자리 코드'), '123456');
  await s.click(s.button('확인하고 계속'));
}

test('R-T53 판정은 사유와 팬 통지 사유가 있어야 보내고, 답의 새 상태를 그리며 쓰던 글을 덮지 않는다', async (t) => {
  const s = await openCancellation(t, cancellationServer(request(), { [`POST ${ONE}/judgement`]: ok(judged({ fault: 'FORCE_MAJEURE', dryRun: { targetOrders: 3, refundTotal: 30_000, compensationTargets: 0, compensationTotal: 0, perPg: [] } })) }));
  await s.click(s.button('판정 저장'));
  assert.equal(s.alerts(), '판정 사유를 적어 주세요');
  await s.change(s.field('판정 사유'), ' 태풍 ');
  await s.click(s.button('판정 저장'));
  assert.equal(s.alerts(), '팬 통지 사유를 적어 주세요');
  assert.deepEqual(s.server.writes(), []);
  await s.check(s.all((n) => n.id === 'fault-FORCE_MAJEURE')[0]);
  await s.change(s.field('팬 통지 사유'), '태풍으로 취소합니다');
  await s.click(s.button('판정 저장'));
  await s.until(() => s.text().includes('판정을 저장하고'), '저장');
  assert.deepEqual(s.sent(`${ONE}/judgement`).map(bodyOf), [{ fault: 'FORCE_MAJEURE', reason: '태풍', fanNoticeReason: '태풍으로 취소합니다' }]);
  assert.ok(s.text().includes('₩30,000') && s.text().includes('판정자: 수진'));
  assert.deepEqual([s.field('판정 사유').value, s.field('팬 통지 사유').value], [' 태풍 ', '태풍으로 취소합니다']);
  assert.equal(s.server.count('GET', ONE), 1);
});

test('R-T53 확정은 재인증을 마친 뒤에만 그 토큰으로 1번 보내고, 답을 기다리는 동안 다른 결정도 막는다', async (t) => {
  const answer = held(status(204));
  const s = await openCancellation(t, cancellationServer(judged(), { [`POST ${ONE}/approvals`]: answer }), 'operator');
  await s.click(s.button(APPROVE));
  await s.click(s.button('취소'));
  assert.deepEqual(s.server.writes(), [], '재인증을 그만두면 아무것도 보내지 않는다');
  await s.click(s.button(APPROVE));
  await passReauth(s);
  await s.click(s.button('확정 중…'));
  assert.deepEqual([s.button('반려').props.disabled, s.button('새로 고침').props.disabled], [true, true]);
  s.server.routes[`GET ${ONE}`] = ok(running());
  answer.release();
  await s.until(() => s.text().includes('확정했습니다. 일괄 환불 작업을 시작했습니다.'), '확정');
  assert.deepEqual(s.sent(`${ONE}/approvals`).map((c) => c.headers['x-reauth-token']), ['reauth-token']);
  await s.until(() => s.text().includes('40%'), '진행률');
  assert.equal(s.button(APPROVE).props.disabled, true);
});

test('R-T53 확정의 답을 듣지 못하면 모른다고 알리고 다시 읽어, 이미 시작한 환불을 또 확정하지 못하게 한다', async (t) => {
  const s = await openCancellation(t, cancellationServer(judged(), { [`POST ${ONE}/approvals`]: offline }));
  s.server.routes[`GET ${ONE}`] = ok(running());
  await s.click(s.button(APPROVE));
  await passReauth(s);
  await s.until(() => s.text().includes('처리되었는지 알 수 없습니다') && s.button(APPROVE).props.disabled, '모름');
  assert.equal(s.sent(`${ONE}/approvals`).length, 1);
});

test('R-T53 판정한 사람의 확정 거절(403)은 까닭을 알리고 상태를 그대로 둔다', async (t) => {
  const s = await openCancellation(t, cancellationServer(judged(), { [`POST ${ONE}/approvals`]: status(403, 'approver-ineligible') }));
  await s.click(s.button(APPROVE));
  await passReauth(s);
  await s.until(() => s.alerts().includes('판정한 분은 두 번째 승인을 할 수 없습니다'), '거절');
  assert.equal(s.button(APPROVE).props.disabled, false);
  assert.equal(s.server.count('GET', ONE), 1);
});

test('F-07-15 일시정지·재개는 commander가 사유를 적어야 고른 결제사 몫으로 보내고, 보낸 뒤 사유를 비운다', async (t) => {
  const s = await openCancellation(t, cancellationServer(running(), { [`POST ${ONE}/pauses`]: ok(running({ status: 'PAUSED' })), [`POST ${ONE}/resumptions`]: ok(running()) }));
  await s.click(s.button('일시정지'));
  assert.equal(s.alerts(), '사유를 적어 주세요');
  await s.change(s.field('결제사 몫'), 'TOSS');
  await s.change(s.field('일시정지·재개 사유'), ' 실패가 많다 ');
  await s.click(s.button('일시정지'));
  await s.until(() => s.text().includes('일괄 환불 작업을 일시정지했습니다'), '정지');
  assert.equal(s.field('일시정지·재개 사유').value, '');
  await s.change(s.field('일시정지·재개 사유'), '나아졌다');
  await s.change(s.field('결제사 몫'), 'ALL');
  await s.click(s.button('재개'));
  await s.until(() => s.text().includes('재개했습니다'), '재개');
  assert.deepEqual([bodyOf(s.sent(`${ONE}/pauses`)[0]), bodyOf(s.sent(`${ONE}/resumptions`)[0])], [{ reason: '실패가 많다', pg: 'TOSS' }, { reason: '나아졌다', pg: null }]);
});

for (const role of ['operator', 'viewer', 'cs_lead']) {
  test(`F-07-15 ${role}에게는 일시정지·재개가 까닭과 함께 꺼져 있다`, async (t) => {
    const s = await openCancellation(t, cancellationServer(running()), role);
    for (const [name, title] of [['일시정지', 'commander만 일시정지할 수 있습니다'], ['재개', 'commander만 재개할 수 있습니다']]) {
      assert.deepEqual([s.button(name).props.disabled, s.button(name).props.title], [true, title]);
    }
    assert.ok(s.text().includes('commander만 일시정지·재개할 수 있습니다.'));
    assert.equal(s.text().includes('이 화면을 읽기만 합니다'), role !== 'operator');
  });
}

test('F-07-15 재개 조건이 나빠도 경고만 보이고 commander의 재개를 막지 않는다', async (t) => {
  const resume = { circuitState: 'closed', calls: 10, failures: 4, failureRateBp: 4_000, windowSeconds: 300, state: 'FAILURE_RATE_HIGH' };
  const s = await openCancellation(t, cancellationServer(running({ progress: { total: 10, done: 4, failed: 1, accountPending: 1, perPg: [{ pg: 'TOSS', state: 'PAUSED', resume }] } })));
  const [badge] = s.all((n) => n.tag === 'span' && textOf(n).startsWith('실패율 40.0%'));
  assert.match(badge.getAttribute('class'), /badge-warning/);
  assert.equal(s.button('재개').props.disabled, false);
});

test('RV-07 판정 전 반려는 operator에게 꺼져 있다', async (t) => {
  const s = await openCancellation(t, cancellationServer(request()), 'operator');
  assert.deepEqual([s.button('반려').props.disabled, s.button('판정 저장').props.disabled], [true, true]);
});

test('R-T53 새로 고치면 판정 칸을 서버의 새 값으로 다시 채우고, 일시정지 사유는 남긴다', async (t) => {
  const s = await openCancellation(t, cancellationServer(running({ status: 'PENDING_APPROVAL' })));
  await s.change(s.field('판정 사유'), '쓰던 사유');
  await s.change(s.field('반려 사유'), '쓰던 반려');
  await s.change(s.field('일시정지·재개 사유'), '쓰던 정지 사유');
  s.server.routes[`GET ${ONE}`] = ok(running({ status: 'PENDING_APPROVAL', fault: 'ORGANIZER', fanNoticeReason: '바뀐 안내' }));
  await s.click(s.button('새로 고침'));
  await s.until(() => s.field('팬 통지 사유').value === '바뀐 안내', '다시 채우기');
  assert.deepEqual([s.fault(), s.field('판정 사유').value, s.field('반려 사유').value, s.field('일시정지·재개 사유').value], [['ORGANIZER'], '', '', '쓰던 정지 사유']);
});

test('R-T53 다시 읽지 못하면 쓰던 판정 글을 지우지 않고 판정·반려·확정을 막는다', async (t) => {
  const s = await openCancellation(t, cancellationServer(judged()));
  await s.change(s.field('판정 사유'), '쓰던 사유');
  s.server.routes[`GET ${ONE}`] = status(403, 'role-not-allowed');
  await s.click(s.button('새로 고침'));
  await s.until(() => s.button(APPROVE).props.disabled, '막기');
  assert.equal(s.field('판정 사유').value, '쓰던 사유');
  assert.deepEqual([s.button('반려').props.disabled, s.button('판정 저장').props.disabled], [true, true]);
});

test('R-T53 다른 요청을 열면 그 요청의 판정 값으로 채우고 앞 요청의 쓰던 글은 남지 않는다', async (t) => {
  const s = await openCancellation(t, cancellationServer(judged()));
  await s.change(s.field('판정 사유'), '앞 요청의 사유');
  await s.goTo('/cancellations/req-2');
  await s.until(() => s.text().includes('둘째 공연'), '둘째 요청');
  assert.deepEqual([s.fault(), s.field('판정 사유').value, s.field('팬 통지 사유').value], [['CONTENT_CHANGE'], '', '둘째 안내']);
});

test('R-T53 보내는 도중 다른 요청에 다녀와도 답이 올 때까지 같은 확정이나 일시정지를 또 보내지 못한다', async (t) => {
  const pause = held(ok(running({ status: 'PAUSED' })));
  const s = await openCancellation(t, cancellationServer(running(), { [`POST ${ONE}/pauses`]: pause }));
  await s.change(s.field('일시정지·재개 사유'), '실패가 많다');
  await s.click(s.button('일시정지'));
  await s.goTo('/cancellations/req-2');
  await s.goTo('/cancellations/req-1');
  await s.until(() => s.buttons('일시정지 중…').length === 1, '돌아오기');
  assert.equal(s.button('일시정지 중…').props.disabled, true);
  pause.release();
  await s.until(() => s.text().includes('일괄 환불 작업을 일시정지했습니다'), '늦은 답');

  const approval = held(status(204));
  s.server.routes[`GET ${ONE}`] = ok(judged());
  s.server.routes[`POST ${ONE}/approvals`] = approval;
  await s.click(s.button('새로 고침'));
  await s.until(() => !s.button(APPROVE).props.disabled, '확정 대기');
  await s.click(s.button(APPROVE));
  await passReauth(s);
  await s.goTo('/cancellations/req-2');
  await s.until(() => s.text().includes('둘째 공연'), '둘째 요청');
  assert.equal(s.button('확정 중…').props.disabled, true);
  approval.release();
  await s.until(() => s.text().includes('확정했습니다'), '늦은 확정');
  assert.deepEqual([s.sent(`${ONE}/approvals`).length, s.sent(`${TWO}/approvals`).length, s.sent(`${ONE}/pauses`).length], [1, 0, 1]);
});

test('ADR-0606 재인증 창을 연 채 다른 요청으로 가면 창이 닫혀, 앞 요청을 보고 한 인증으로 다른 요청을 확정하지 못한다', async (t) => {
  const s = await openCancellation(t, cancellationServer(judged()));
  await s.click(s.button(APPROVE));
  await s.goTo('/cancellations/req-2');
  await s.until(() => s.text().includes('둘째 공연'), '둘째 요청');
  assert.equal(s.all((n) => n.getAttribute('role') === 'dialog').length, 0);
});

test('ADR-0606 보내는 도중 다른 요청을 열면, 늦은 답이 옮겨 간 요청에 쓰던 글을 지우지 않는다', async (t) => {
  const answer = held(status(204));
  const s = await openCancellation(t, cancellationServer(judged(), { [`POST ${ONE}/rejections`]: answer }));
  await s.change(s.field('반려 사유'), '서류가 모자랍니다');
  await s.click(s.button('반려'));
  await s.goTo('/cancellations/req-2');
  await s.until(() => s.text().includes('둘째 공연'), '둘째 요청');
  await s.change(s.field('반려 사유'), '둘째 요청에 쓰던 글');
  answer.release();
  await s.until(() => s.text().includes('반려했습니다'), '늦은 답');
  assert.equal(s.field('반려 사유').value, '둘째 요청에 쓰던 글');
  await s.goTo('/cancellations/req-1');
  await s.until(() => s.server.count('GET', ONE) === 2, '첫 요청을 다시 읽기');
});
