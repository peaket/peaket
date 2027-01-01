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
const ME = '/v1/ops/auth/sessions/me';
const cancellationServer = (first, routes = {}) =>
  serverOf({
    [`GET ${LIST}`]: ok({ items: [], nextCursor: null }),
    [`GET ${ONE}`]: ok(first),
    [`GET ${TWO}`]: ok(judged({ requestId: 'req-2', title: '둘째 공연', fanNoticeReason: '둘째 안내' })),
    [`POST ${REAUTH}`]: ok({ next: 'DONE', reauthToken: 'reauth-token', factors: ['password', 'totp', 'passkey'], expiresInSeconds: 300 }),
    ...routes,
  });

async function openCancellation(t, server, role = 'commander', wide = true) {
  const { useHostStore } = await import('../../../features/preview-host/model/host.ts');
  useHostStore.getState().setSession({ name: '수진', initial: '수', email: '', role, designations: [] });
  t.after(() => useHostStore.getState().setSession(null));
  const path = '/cancellations/req-1';
  let router;
  const s = await open(t, {
    pathname: path,
    server,
    wide,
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
const APPROVE = '확정';
const CONFIRM = '다시 인증하고 확정합니다';
async function askApproval(s) {
  await s.click(s.button(APPROVE));
  await s.click(s.button(CONFIRM));
}
async function reject(s, reason) {
  await s.click(s.button('반려'));
  await s.change(s.field('반려 사유'), reason);
  await s.click(s.button('반려합니다'));
}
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
  assert.ok(s.text().includes('실행된 환불은 되돌릴 수 없습니다'), '되돌릴 수 없다는 확인이 먼저다');
  await s.click(s.button(CONFIRM));
  await s.click(s.button('취소'));
  assert.deepEqual(s.server.writes(), [], '재인증을 그만두면 아무것도 보내지 않는다');
  await askApproval(s);
  await passReauth(s);
  await s.click(s.button('확정 중…'));
  assert.deepEqual([s.button('반려').props.disabled, s.button('새로 고침').props.disabled], [true, true]);
  s.server.routes[`GET ${ONE}`] = ok(running());
  answer.release();
  await s.until(() => s.text().includes('확정했습니다. 일괄 환불 작업을 시작했습니다.'), '확정');
  assert.deepEqual(s.sent(`${ONE}/approvals`).map((c) => c.headers['x-reauth-token']), ['reauth-token']);
  await s.until(() => s.text().includes('40%'), '진행률');
  assert.equal(s.buttons(APPROVE).length, 0, '확정한 뒤에는 확정 단추가 없다');
});

test('R-T53 확정의 답을 듣지 못하면 모른다고 알리고 다시 읽어, 이미 시작한 환불을 또 확정하지 못하게 한다', async (t) => {
  const s = await openCancellation(t, cancellationServer(judged(), { [`POST ${ONE}/approvals`]: offline }));
  s.server.routes[`GET ${ONE}`] = ok(running());
  await askApproval(s);
  await passReauth(s);
  await s.until(() => s.text().includes('처리되었는지 알 수 없습니다') && s.buttons(APPROVE).length === 0, '모름');
  assert.equal(s.sent(`${ONE}/approvals`).length, 1);
});

test('R-T53 판정한 사람의 확정 거절(403)은 까닭을 알리고 상태를 그대로 둔다', async (t) => {
  const s = await openCancellation(t, cancellationServer(judged(), { [`POST ${ONE}/approvals`]: status(403, 'approver-ineligible') }));
  await askApproval(s);
  await passReauth(s);
  await s.until(() => s.alerts().includes('판정한 분은 두 번째 승인을 할 수 없습니다'), '거절');
  assert.equal(s.button(APPROVE).props.disabled, false);
  assert.equal(s.server.count('GET', ONE), 1);
});

const pausedShare = { pg: 'TOSS', state: 'PAUSED', pauseReason: 'MANUAL', done: 4, failed: 1, unknown: 0 };
const progressWith = (...perPg) => ({ total: 10, done: 4, failed: 1, accountPending: 1, perPg });

test('F-07-15 일시정지·재개는 사유를 적어야 고른 결제사 몫으로 보내고, 전체는 pg를 싣지 않으며, 보낸 뒤 사유를 비운다', async (t) => {
  const paused = running({ status: 'PAUSED', progress: progressWith(pausedShare) });
  const s = await openCancellation(t, cancellationServer(running(), { [`POST ${ONE}/pauses`]: ok(paused), [`POST ${ONE}/resumptions`]: ok(running()) }));
  assert.equal(s.button('재개').props.disabled, true, '멈춘 몫이 없으면 재개할 것이 없다');
  await s.click(s.button('일시정지'));
  assert.equal(s.alerts(), '사유를 적어 주세요');
  await s.change(s.field('결제사 몫'), 'TOSS');
  await s.change(s.field('일시정지·재개 사유'), ' 실패가 많다 ');
  await s.click(s.button('일시정지'));
  await s.until(() => s.text().includes('일괄 환불 작업을 일시정지했습니다'), '정지');
  assert.equal(s.field('일시정지·재개 사유').value, '');
  assert.equal(s.button('일시정지').props.disabled, true);
  await s.change(s.field('일시정지·재개 사유'), '나아졌다');
  await s.change(s.field('결제사 몫'), 'ALL');
  await s.click(s.button('재개'));
  await s.until(() => s.text().includes('재개했습니다'), '재개');
  assert.deepEqual([bodyOf(s.sent(`${ONE}/pauses`)[0]), bodyOf(s.sent(`${ONE}/resumptions`)[0])], [{ reason: '실패가 많다', pg: 'TOSS' }, { reason: '나아졌다' }]);
});

for (const role of ['operator', 'viewer', 'cs_lead']) {
  test(`F-07-15 ${role}에게는 일시정지·재개 단추 대신 누가 하는지를 보인다`, async (t) => {
    const s = await openCancellation(t, cancellationServer(running()), role);
    assert.deepEqual([s.buttons('일시정지').length, s.buttons('재개').length], [0, 0]);
    assert.ok(s.text().includes('일시정지와 재개는 총괄 책임자만 합니다.'));
    assert.equal(s.text().includes('이 화면을 읽기만 합니다'), role !== 'operator');
  });
}

test('F-07-15 스스로 멈춘 몫은 까닭과 재개 조건을 배너로 알리고, 조건이 나빠도 commander의 재개를 막지 않는다', async (t) => {
  const resume = { circuitState: 'closed', calls: 10, failures: 4, failureRateBp: 4_000, windowSeconds: 300, state: 'FAILURE_RATE_HIGH' };
  const other = { pg: 'PORTONE', state: 'RUNNING', done: 0, failed: 0, unknown: 0 };
  const s = await openCancellation(t, cancellationServer(running({ progress: progressWith({ ...pausedShare, pauseReason: 'AUTO_FAILURE_RATE', unknown: 4, resume }, other) })));
  assert.match(s.alerts(), /토스페이먼츠 몫이 멈췄습니다: 1분 취소 실패율이 기준을 넘었습니다\. 다른 결제사 몫은 계속합니다.*최근 5분 실패율 40\.0%\(10회 중 4회\) · 충족 전 · 결과 모름 4건/);
  assert.equal(s.button('재개').props.disabled, false);
  assert.doesNotMatch(s.text(), /TOSS|PORTONE|AUTO_/);
});

test('SCR-047 끝난 작업은 멈추고 다시 열 단추가 없고, 실패가 있으면 CS 처리함으로 잇는다', async (t) => {
  const s = await openCancellation(t, cancellationServer(running({ status: 'COMPLETED', progress: { total: 10, done: 7, failed: 3, perPg: [{ ...pausedShare, state: 'COMPLETED' }] } })));
  assert.ok(s.text().includes('완료했습니다. 실패 3건은 CS 처리함에서 처리합니다'));
  assert.ok(s.text().includes('작업이 끝나 일시정지·재개할 것이 없습니다.'));
  assert.deepEqual([s.buttons('일시정지').length, s.buttons('재개').length], [0, 0]);
  assert.equal(s.all((n) => n.tag === 'a' && n.props.href === '/cs/inbox').length, 1);
});

test('SCR-047 진행률을 읽지 못하면 확정 전이라고 적지 않고, 확정하다 끊긴 요청을 판정하지 않은 사람이 다시 확정할 수 있다', async (t) => {
  const stuck = running({ progress: { state: 'RUNNING' } });
  const s = await openCancellation(t, cancellationServer(stuck, { [`POST ${ONE}/approvals`]: status(409, 'already-approved') }), 'operator');
  assert.ok(s.text().includes('환불 진행률을 읽지 못했습니다'));
  await s.click(s.button('다시 확정'));
  await s.click(s.button(CONFIRM));
  await passReauth(s);
  await s.until(() => s.alerts().includes('이미 확정된 요청입니다'), '두 번 시작하지 않는다');
});

test('BX-T23 ⑤ 매표소에서 판 표는 온라인 값과 나눠 보이고, 확정 창에도 돌려줄 금액을 적는다', async (t) => {
  const dryRun = { targetOrders: 10, refundTotal: 1_000_000, compensationTargets: 10, compensationTotal: 100_000, perPg: [], walkup: { sales: 2, tickets: 3, refundTotal: 133_333, compensationMax: 13_334 } };
  const s = await openCancellation(t, cancellationServer(judged({ dryRun })));
  assert.match(s.text(), /대상 주문\s*10건/);
  assert.match(s.text(), /매표소에서 판 표\(위 값에 더해집니다\)\s*판매\s*2건 · 3장\s*환급\s*₩133,333\s*배상\(최대\)\s*₩13,334/);
  assert.match(s.text(), /배상 ₩100,000 · 매표소 환급 ₩133,333/);
  assert.match(s.text(), /산 카드로 저절로 돌려줍니다/);
  await s.click(s.button(APPROVE));
  assert.match(textOf(s.all((n) => n.getAttribute('role') === 'dialog' || n.getAttribute('role') === 'alertdialog')[0]), /매표소 환급\s*2건 · ₩133,333/);
});

test('BX-T23 ⑥ 연기의 미리보기는 매표소 표를 저절로 돌려준다고 하지 않고, 배상도 적지 않는다', async (t) => {
  const dryRun = { targetOrders: 10, refundTotal: 1_000_000, compensationTargets: 10, compensationTotal: 100_000, perPg: [], walkup: { sales: 2, tickets: 3, refundTotal: 133_333, compensationMax: 13_334 } };
  const s = await openCancellation(t, cancellationServer(judged({ kind: 'POSTPONE', fault: 'ORGANIZER', newStartsAt: '2027-01-20T10:00:00.000Z', dryRun })));
  assert.match(s.text(), /환급\(모두 신청할 때\)\s*₩133,333/);
  assert.match(s.text(), /종이 표는 바뀐 날짜에 그대로 씁니다/);
  assert.match(s.text(), /환급 총액\(모두 신청할 때\)\s*₩1,000,000/);
  // 연기에는 배상금이 없다. 계산해 둔 값이 와도 미리보기·확정·통지 문안 어디에도 보이지 않는다
  assert.doesNotMatch(s.text(), /저절로 돌려줍니다|배상(금|\(최대\)| 대상| 총액| ₩)/);
  await s.click(s.button(APPROVE));
  assert.doesNotMatch(textOf(s.all((n) => n.getAttribute('role') === 'alertdialog')[0]), /배상/);
});

test('SCR-047 판정한 사람에게는 확정과 반려를 끄고 까닭을 보인다', async (t) => {
  const session = { adminAccountId: 'admin-2', displayName: '수진', email: '', role: 'commander', designations: [], sessionId: 's-1' };
  const s = await openCancellation(t, cancellationServer(judged(), { [`GET ${ME}`]: ok(session) }));
  await s.until(() => s.button(APPROVE).props.disabled, '판정자 확인');
  assert.equal(s.button('반려').props.disabled, true);
  assert.ok(s.text().includes('다른 운영자·총괄 책임자에게 확인을 요청하세요'));
});

test('SCR-047 휴대폰에서는 판정과 재개를 큰 화면으로 넘기고, 확정과 일시정지는 할 수 있다(d5 §3.9)', async (t) => {
  await t.test('확정 대기', async (tt) => {
    const s = await openCancellation(tt, cancellationServer(judged()), 'commander', false);
    assert.deepEqual([s.buttons('판정 저장').length, s.button(APPROVE).props.disabled], [0, false]);
    assert.ok(s.text().includes('이 작업은 태블릿이나 데스크톱에서 합니다'));
  });
  await t.test('환불 진행 중', async (tt) => {
    const s = await openCancellation(tt, cancellationServer(running({ progress: progressWith(pausedShare, { ...pausedShare, pg: 'PORTONE', state: 'RUNNING' }) })), 'commander', false);
    assert.deepEqual([s.buttons('재개').length, s.button('일시정지').props.disabled], [0, false]);
  });
});

test('SCR-047 판정 뒤 반려하면 사유가 남아, 다시 판정할 commander가 까닭을 본다', async (t) => {
  const s = await openCancellation(t, cancellationServer(judged(), { [`POST ${ONE}/rejections`]: ok({}) }), 'operator');
  s.server.routes[`GET ${ONE}`] = ok(judged({ status: 'JUDGED', rejectionReason: '배상 대상이 빠졌습니다' }));
  await reject(s, ' 배상 대상이 빠졌습니다 ');
  await s.until(() => s.text().includes('확정을 반려한 사유. 다시 판정해 주세요배상 대상이 빠졌습니다'), '반려 사유');
  assert.deepEqual(s.sent(`${ONE}/rejections`).map(bodyOf), [{ reason: '배상 대상이 빠졌습니다' }]);
});

test('R-T58 ⑬ 최종 반려는 총괄 책임자에게만 보이고, 사유와 재인증을 거쳐 한 번 보낸다. 거절되면 까닭을 알리고 쓰던 사유를 남긴다', async (t) => {
  const path = `${ONE}/final-rejections`;
  let answer = status(409, 'already-approved');
  const s = await openCancellation(t, cancellationServer(judged(), { [`POST ${path}`]: (req) => answer(req) }));
  await s.click(s.button('최종 반려'));
  await s.click(s.button('다시 인증하고 최종 반려합니다'));
  assert.equal(s.alerts(), '반려 사유를 적어 주세요');
  await s.change(s.field('반려 사유'), ' 대관 계약이 유지됩니다 ');
  await s.click(s.button('다시 인증하고 최종 반려합니다'));
  assert.equal(s.sent(path).length, 0, '재인증 전에는 보내지 않는다');
  await passReauth(s);
  await s.until(() => s.sent(path).length === 1, '보내기');
  assert.deepEqual([bodyOf(s.sent(path)[0]), s.sent(path)[0].headers['x-reauth-token']], [{ reason: '대관 계약이 유지됩니다' }, 'reauth-token']);
  await s.until(() => s.alerts() !== '', '거절 까닭');
  assert.match(s.alerts(), /이미/);
  await s.click(s.button('최종 반려'));
  assert.equal(s.field('반려 사유').props.value, ' 대관 계약이 유지됩니다 ');
  answer = ok(judged({ status: 'REJECTED', rejectionReason: '대관 계약이 유지됩니다' }));
  s.server.routes[`GET ${ONE}`] = answer;
  await s.click(s.button('다시 인증하고 최종 반려합니다'));
  await passReauth(s);
  await s.until(() => s.text().includes('요청을 반려한 사유'), '끝난 요청');
  assert.equal(s.buttons('최종 반려').length, 0);
});

for (const [who, role, first] of [['운영자', 'operator', judged()], ['판정 전 요청을 보는 총괄 책임자', 'commander', request()]]) {
  test(`R-T58 ⑬ ${who}에게는 최종 반려가 없다`, async (t) => {
    const s = await openCancellation(t, cancellationServer(first), role);
    assert.equal(s.buttons('최종 반려').length, 0);
  });
}

test('SCR-047 반려가 거절되면 창 안에 까닭을 보이고 쓰던 사유를 남긴다', async (t) => {
  const s = await openCancellation(t, cancellationServer(request(), { [`POST ${ONE}/rejections`]: status(409, 'already-approved') }));
  await reject(s, '파트너가 거둬들였습니다');
  await s.until(() => s.all((n) => n.getAttribute('role') === 'dialog').some((d) => textOf(d).includes('이미 확정된 요청입니다')), '창 안의 까닭');
  assert.equal(s.field('반려 사유').value, '파트너가 거둬들였습니다');
});

test('RV-07 판정 전에는 operator에게 판정과 반려 단추가 없고, 누가 하는지를 보인다', async (t) => {
  const s = await openCancellation(t, cancellationServer(request()), 'operator');
  assert.deepEqual([s.buttons('반려').length, s.buttons('판정 저장').length, s.button(APPROVE).props.disabled], [0, 0, true]);
  assert.ok(s.text().includes('판정과 판정 전 반려는 총괄 책임자가 합니다.'));
});

test('R-T53 새로 고치면 판정 칸을 서버의 새 값으로 다시 채운다', async (t) => {
  const s = await openCancellation(t, cancellationServer(judged()));
  await s.change(s.field('판정 사유'), '쓰던 사유');
  s.server.routes[`GET ${ONE}`] = ok(judged({ fault: 'ORGANIZER', fanNoticeReason: '바뀐 안내' }));
  await s.click(s.button('새로 고침'));
  await s.until(() => s.field('팬 통지 사유').value === '바뀐 안내', '다시 채우기');
  assert.deepEqual([s.fault(), s.field('판정 사유').value], [['ORGANIZER'], '']);
});

test('R-T53 새로 고쳐도 쓰던 일시정지 사유는 남긴다', async (t) => {
  const s = await openCancellation(t, cancellationServer(running()));
  await s.change(s.field('일시정지·재개 사유'), '쓰던 정지 사유');
  s.server.routes[`GET ${ONE}`] = ok(running({ progress: { ...running().progress, done: 5 } }));
  await s.click(s.button('새로 고침'));
  await s.until(() => s.text().includes('50%'), '새 진행률');
  assert.equal(s.field('일시정지·재개 사유').value, '쓰던 정지 사유');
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
  await s.until(() => s.buttons(APPROVE).length === 1, '확정 대기');
  await askApproval(s);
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
  await askApproval(s);
  await s.goTo('/cancellations/req-2');
  await s.until(() => s.text().includes('둘째 공연'), '둘째 요청');
  assert.equal(s.all((n) => n.getAttribute('role') === 'dialog').length, 0);
});

test('ADR-0606 보내는 도중 다른 요청을 열면, 늦은 답이 옮겨 간 요청에 쓰던 글을 지우지 않는다', async (t) => {
  const answer = held(status(204));
  const s = await openCancellation(t, cancellationServer(judged(), { [`POST ${ONE}/rejections`]: answer }));
  await reject(s, '서류가 모자랍니다');
  await s.goTo('/cancellations/req-2');
  await s.until(() => s.text().includes('둘째 공연'), '둘째 요청');
  await s.change(s.field('판정 사유'), '둘째 요청에 쓰던 글');
  answer.release();
  await s.until(() => s.text().includes('반려했습니다'), '늦은 답');
  assert.equal(s.field('판정 사유').value, '둘째 요청에 쓰던 글');
  await s.goTo('/cancellations/req-1');
  await s.until(() => s.server.count('GET', ONE) === 2, '첫 요청을 다시 읽기');
});
