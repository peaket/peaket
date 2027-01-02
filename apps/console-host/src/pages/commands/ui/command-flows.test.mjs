// SCR-030 연결 화면의 위험한 흐름(F-03-4, F-03-7, BAT-465): 접수·재인증·승인·반려·되돌리기·사후 검토·감사 탭.
// 진짜 연결 화면을 라우터 아래에 열고 누른다. 서버 대역이 받은 멱등 키·재인증 토큰·본문을 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { done, flat, held, isOff, ok, openConsolePage, serverOf, status, textOf } from '../../../shared/lib/test-render.mjs';
import { C1, C2, E, commandState, dryRunKillSwitch } from '../model/commands.test.fakes.mjs';

const NEW = '8b3e3d7a-3f4c-4b5d-9e6f-7a8b9c0d1e2f';
const COMMANDS = '/v1/ops/commands';
const REAUTH = '/v1/ops/auth/reauthentications';
const CHECKPOINTS = '/v1/ops/audit-checkpoints';
const pending = (commandId, over = {}) => commandState({ commandId, type: 'BOT_LEVEL', state: 'PENDING_APPROVAL', reason: `사유 ${commandId.slice(0, 4)}`, canApprove: true, delivery: null, dryRun: null, ...over });

async function openCommands(t, { role = 'commander', commands = [pending(C1), pending(C2)], url = `/commands?event=${E}`, wide = true, ...routes } = {}) {
  let tokens = 0;
  const server = serverOf({
    'GET /v1/ops/auth/sessions/me': ok({ adminAccountId: 'acc-me', role, displayName: '수진', designations: [] }),
    [`GET ${COMMANDS}`]: ok({ items: commands, nextCursor: null }),
    ...Object.fromEntries(commands.map((c) => [`GET ${COMMANDS}/${c.commandId}`, ok(c)])),
    'POST /v1/ops/command-dry-runs': ok(dryRunKillSwitch()),
    [`POST ${REAUTH}`]: () => ok({ next: 'DONE', reauthToken: `token-${(tokens += 1)}`, factors: ['password', 'totp', 'passkey'], expiresInSeconds: 300 })(),
    [`GET ${CHECKPOINTS}`]: ok({ items: [{ checkpointId: 'cp-1', fromSeq: 1, toSeq: 9, reason: '정기 묶기', createdAt: '2026-12-01T00:00:00.000Z' }], nextCursor: null }),
    [`GET ${CHECKPOINTS}/cp-1/verification`]: ok({ valid: true, rootValid: true, prevValid: true }),
    ...routes,
  });
  const s = await openConsolePage(t, { server, module: 'pages/commands/ui/ConnectedPage.tsx', name: 'ConnectedPage', url, wide });
  await s.until(() => s.all((n) => n.id === 'h-cmd').some((n) => /명령 기록 \d+건/.test(textOf(n))) || s.all((n) => n.tag === 'article').length > 0, '목록');
  return s;
}
const sent = (s, method, path) => s.server.calls.filter((c) => c.method === method && c.path === path);
const byId = (s, id) => s.all((n) => n.id === id)[0];
const toast = (s) => s.all((n) => n.getAttribute('class') === 'toast').map((n) => n.children.join('')).join('');
/** 명령 기록에서 그 명령의 줄 */
const row = (s, commandId) => s.all((n) => ['tr', 'li'].includes(n.tag)).find((n) => textOf(n).includes(`사유 ${commandId.slice(0, 4)}`) && n.querySelector('button'));
const cardShows = (s, commandId) => s.all((n) => n.tag === 'article' && n.children.length > 0).some((n) => n.querySelectorAll('dd').some((d) => d.children.includes(`사유 ${commandId.slice(0, 4)}`)));
/** 기록에서 명령 하나를 연다. 다른 명령의 상세를 보고 있으면 목록으로 돌아가서 고른다 */
async function pick(s, commandId) {
  const [back] = s.buttons('목록으로');
  if (back) await s.click(back);
  await s.until(() => row(s, commandId), '명령 기록의 줄');
  await s.click(row(s, commandId).querySelector('button'));
  await s.until(() => cardShows(s, commandId), '고른 명령의 카드');
}
/** 왼쪽 카탈로그에서 명령을 고른다 */
const compose = (s, name) => s.click(s.all((n) => n.tag === 'button' && n.getAttribute('class') === 'cmd-pick').find((n) => textOf(n).includes(name)));
async function reauthenticate(s) {
  await s.change(s.all((n) => n.getAttribute('type') === 'password')[0], 'pw');
  await s.change(s.all((n) => n.getAttribute('autocomplete') === 'one-time-code' || n.props.autoComplete === 'one-time-code')[0], '123456');
  await s.click(s.button('확인하고 계속'));
}

test('F-03-4 SCR030_ 판매 일시정지는 재인증 뒤 접수하고, 503 뒤 다시 보내면 같은 멱등 키에 새 토큰이며, 접수되면 그 명령을 고른다', async (t) => {
  let fail = true;
  const made = commandState({ commandId: NEW, reason: '새 정지' });
  const s = await openCommands(t, { [`POST ${COMMANDS}`]: (req) => (fail ? status(503, 'unavailable') : done(201, made))(req), [`GET ${COMMANDS}/${NEW}`]: ok(made) });
  await compose(s, '판매 일시정지');
  await s.change(byId(s, 'cmd-form-reason'), '결제 오류');
  await s.until(() => sent(s, 'POST', '/v1/ops/command-dry-runs').length === 1, '실행 전 모의');
  await s.click(s.button('! 판매를 전면 중단합니다'));
  assert.equal(byId(s, 'kill-reason').value, '결제 오류');
  assert.ok(isOff(s.button('다시 인증하고 실행')), '확인 문구 없이 실행할 수 있다');
  // 회차 이름을 읽지 못했다(대역에 회차 목록이 없다). 그래도 판매는 멈출 수 있어야 한다
  await s.change(byId(s, 'kill-phrase'), '판매 일시정지');
  await s.click(s.button('다시 인증하고 실행'));
  assert.equal(sent(s, 'POST', COMMANDS).length, 0, '재인증 전에 보냈다');
  await reauthenticate(s);
  await s.until(() => toast(s) !== '', '실패 안내');
  assert.ok(byId(s, 'kill-reason'), '실패했는데 확인 대화상자가 닫혔다');
  assert.ok(s.alerts().includes(toast(s)), '작성 카드에 까닭이 없다');
  fail = false;
  await s.click(s.button('다시 인증하고 실행'));
  await reauthenticate(s);
  await s.until(() => s.all((n) => n.tag === 'dd').some((n) => n.children.includes('새 정지')), '접수한 명령의 상세');
  const posts = sent(s, 'POST', COMMANDS);
  assert.equal(new Set(posts.map((c) => c.headers['idempotency-key'])).size, 1);
  assert.deepEqual([posts[0], posts.at(-1)].map((c) => c.headers['x-reauth-token']), ['token-1', 'token-2']);
  assert.deepEqual(JSON.parse(posts.at(-1).body), { type: 'KILL_SWITCH', reason: '결제 오류', params: { scope: 'EVENT', eventIds: [E] } });
  assert.equal(byId(s, 'cmd-form-reason'), undefined);
  assert.equal(byId(s, 'kill-reason'), undefined);
  assert.equal(sent(s, 'GET', `${COMMANDS}/${NEW}`).length >= 1, true);
});

test('F-03-4 SCR030_ 승인은 재인증을 닫으면 보내지 않고, 마치면 토큰을 한 번 싣는다', async (t) => {
  const approve = `${COMMANDS}/${C1}/approvals`;
  const answer = held(ok(pending(C1, { state: 'ACKED', canApprove: false })));
  const s = await openCommands(t, { [`POST ${approve}`]: answer });
  await pick(s, C1);
  assert.equal(s.buttons(/데모 승인자/).length, 0, '데모 빌드가 아닌데 시연 막대가 있다(C-T47 ③)');
  await s.click(s.button('승인'));
  await s.click(s.button('취소'));
  assert.equal(toast(s), '다시 인증하지 않아 보내지 않았습니다.');
  assert.equal(sent(s, 'POST', approve).length, 0);
  await s.click(s.button('승인'));
  await reauthenticate(s);
  assert.equal(s.button('승인').props.disabled, true, '보내는 중에 다시 누를 수 있다');
  assert.equal(s.button('새로 고침').props.disabled, true);
  assert.equal(byId(s, 'reauth-h'), undefined);
  assert.ok(!s.remembers('token-1'), '재인증 토큰이 화면 상태에 남았다');
  answer.release();
  await s.until(() => toast(s).startsWith('보냈습니다'), '승인 안내');
  assert.deepEqual(sent(s, 'POST', approve).map((c) => c.headers['x-reauth-token']), ['token-1']);
});

test('F-03-4 SCR030_ 반려가 실패하면 쓰던 사유가 남고, 다른 명령을 고르면 반려 칸이 닫힌다', async (t) => {
  const s = await openCommands(t, { [`POST ${COMMANDS}/${C1}/rejections`]: status(409, 'command-state-conflict') });
  await pick(s, C1);
  await s.click(s.button('반려'));
  await s.change(byId(s, 'reject-reason'), '근거 부족');
  await s.click(s.button('반려 확정'));
  await s.until(() => toast(s) !== '', '실패 안내');
  assert.equal(byId(s, 'reject-reason').value, '근거 부족');
  assert.deepEqual(sent(s, 'POST', `${COMMANDS}/${C1}/rejections`).map((c) => [c.body, c.headers['x-reauth-token']]), [[JSON.stringify({ reason: '근거 부족' }), undefined]]);
  await pick(s, C2);
  assert.equal(byId(s, 'reject-reason'), undefined);
  assert.ok(!cardShows(s, C1));
});

test('F-03-4 SCR030_ 한 명령에 쓰던 반려 사유는 다른 명령의 반려 칸에 나타나지 않는다', async (t) => {
  const s = await openCommands(t);
  await pick(s, C1);
  await s.click(s.button('반려'));
  await s.change(byId(s, 'reject-reason'), '첫 명령의 사유');
  await pick(s, C2);
  await s.click(s.button('반려'));
  assert.equal(byId(s, 'reject-reason').value, '');
  await pick(s, C1);
  assert.equal(byId(s, 'reject-reason'), undefined, '돌아온 명령에 반려 칸이 되살아났다');
});

test('F-03-4 SCR030_ 같은 명령을 고른 채 감사 탭에 다녀와도 열린 반려 칸과 쓰던 사유가 남고, 그대로 보낸다', async (t) => {
  const path = `${COMMANDS}/${C1}/rejections`;
  const s = await openCommands(t, { [`POST ${path}`]: ok(pending(C1, { state: 'REJECTED', canApprove: false })) });
  await pick(s, C1);
  await s.click(s.button('반려'));
  await s.change(byId(s, 'reject-reason'), '근거 부족');
  await s.click(s.button('감사 체크포인트'));
  await s.click(s.button('명령'));
  assert.equal(byId(s, 'reject-reason').value, '근거 부족');
  await s.click(s.button('반려 확정'));
  await s.until(() => toast(s) === '반려했습니다.', '안내');
  assert.deepEqual(sent(s, 'POST', path).map((c) => c.body), [JSON.stringify({ reason: '근거 부족' })]);
  assert.equal(byId(s, 'reject-reason'), undefined);
});

test('F-03-4 SCR030_ 되돌리기 대화상자는 탭을 바꿔도 쓰던 사유와 함께 남는다', async (t) => {
  const s = await openCommands(t, { commands: [pending(C1, { type: 'KILL_SWITCH', state: 'ACKED' })] });
  await pick(s, C1);
  await s.click(s.button('판매 재개 요청'));
  await s.change(byId(s, 'revert-reason'), '결제 복구');
  await s.click(s.button('감사 체크포인트'));
  assert.equal(byId(s, 'revert-reason').value, '결제 복구');
  await s.click(s.button('명령'));
  assert.equal(byId(s, 'revert-reason').value, '결제 복구');
});

test('F-03-7 SCR030_ 앞 명령의 승인 답이 늦게 와도, 지금 연 명령의 사후 검토 보고서에 쓰던 글이 남는다', async (t) => {
  const answer = held(ok(pending(C1, { state: 'ACKED', canApprove: false })));
  const executor = { adminAccountId: 'acc-me', displayName: '수진', role: 'commander' };
  const report = { commandId: C2, type: 'KILL_SWITCH', reason: '정지', executor, execution: { dispatchedAt: null, ackedAt: null, attempts: 1 }, impact: { stopDurationSec: null, stopped: true }, resumption: { revertRequestedAt: null, revertedAt: null, requestedBy: null, approvedBy: null }, actionsDuringStop: [], unavailable: [], dueAt: null, late: false, submittedAt: null, report: null, confirmedAt: null };
  const second = pending(C2, { type: 'KILL_SWITCH', state: 'ACKED', postReviewDueAt: '2026-12-03T00:00:00.000Z' });
  // 답 뒤의 다시 읽기를 붙잡아, 앞 명령의 답이 상세를 덮는 틈이 있으면 드러나게 한다(앞의 두 번은 적용 중 줄과 상세가 읽는다)
  const reread = held(ok(second));
  let reads = 0;
  const s = await openCommands(t, {
    commands: [pending(C1), second],
    [`GET ${COMMANDS}/${C2}`]: (req) => ((reads += 1) <= 2 ? ok(second)() : reread(req)),
    [`POST ${COMMANDS}/${C1}/approvals`]: answer,
    [`GET ${COMMANDS}/${C2}/post-review`]: ok(report),
  });
  await pick(s, C1);
  await s.click(s.button('승인'));
  await reauthenticate(s);
  await pick(s, C2);
  await s.click(s.button('보고서 쓰기'));
  await s.until(() => s.text().includes('무엇을 보고 멈췄는지(필수)'), '보고서 칸');
  const detailOf = () => s.all((n) => n.tag === 'textarea' && n.closest('[role="dialog"]'))[0];
  await s.change(detailOf(), '승인율이 떨어졌다');
  answer.release();
  await s.until(() => toast(s).startsWith('보냈습니다'), '안내');
  await s.settle();
  assert.ok(cardShows(s, C2), '앞 명령의 답이 고른 명령의 상세를 덮었다');
  assert.equal(detailOf()?.value, '승인율이 떨어졌다');
  reread.release();
  await s.settle();
  assert.equal(detailOf()?.value, '승인율이 떨어졌다');
});

test('F-03-4 SCR030_ 반려를 보내는 중에 다른 명령을 고르면, 늦게 온 답 뒤에도 고른 명령의 카드이고 사유가 딴 명령에 실리지 않는다', async (t) => {
  const answer = held(ok(pending(C1, { state: 'REJECTED', canApprove: false })));
  const s = await openCommands(t, { [`POST ${COMMANDS}/${C1}/rejections`]: answer });
  await pick(s, C1);
  await s.click(s.button('반려'));
  await s.change(byId(s, 'reject-reason'), '근거 부족');
  await s.click(s.button('반려 확정'));
  await pick(s, C2);
  await s.click(s.button('반려'));
  assert.equal(byId(s, 'reject-reason'), undefined, '보내는 중에는 다른 명령의 반려도 잠긴다');
  answer.release();
  await s.until(() => toast(s) === '반려했습니다.', '안내');
  await s.until(() => cardShows(s, C2), '고른 명령');
  assert.equal(byId(s, 'reject-reason'), undefined);
  assert.deepEqual(s.server.writes(), [`POST ${COMMANDS}/${C1}/rejections`]);
});

test('F-03-4 SCR030_ 판매 재개는 사유를 받고 재인증 뒤 보내며, 실패하면 대화상자와 사유가 남는다', async (t) => {
  const revert = `${COMMANDS}/${C1}/reversions`;
  let fail = true;
  const stop = pending(C1, { type: 'KILL_SWITCH', state: 'ACKED' });
  const s = await openCommands(t, { commands: [stop], [`POST ${revert}`]: (req) => (fail ? status(409, 'command-state-conflict') : done(202, { ...stop, state: 'REVERT_PENDING', canApprove: false }))(req) });
  await pick(s, C1);
  await s.click(s.button('판매 재개 요청'));
  await s.change(byId(s, 'revert-reason'), '결제 복구');
  await s.click(s.button('다시 인증하고 요청'));
  await reauthenticate(s);
  await s.until(() => toast(s) !== '', '실패 안내');
  assert.equal(byId(s, 'revert-reason').value, '결제 복구');
  fail = false;
  await s.click(s.button('다시 인증하고 요청'));
  await reauthenticate(s);
  await s.until(() => toast(s).startsWith('재개 승인을 요청했습니다'), '안내');
  assert.equal(byId(s, 'revert-reason'), undefined);
  assert.deepEqual(sent(s, 'POST', revert).map((c) => [JSON.parse(c.body).reason, c.headers['x-reauth-token']]), [['결제 복구', 'token-1'], ['결제 복구', 'token-2']]);
});

test('F-03-7 SCR030_ 접수 실패 글은 작성 판에 남고, 다른 명령을 고르면 지워진다', async (t) => {
  const s = await openCommands(t, { role: 'operator', [`POST ${COMMANDS}`]: status(422, 'validation-failed'), 'POST /v1/ops/command-dry-runs': ok(dryRunKillSwitch({ reauthRequired: false, approvalMode: 'ONE' })) });
  await compose(s, '대기열 들여보내기 멈춤');
  await s.change(byId(s, 'cmd-form-reason'), '입장 멈춤');
  await s.until(() => s.text().includes('1인 실행입니다'), '미리보기');
  await s.click(s.button('보내기'));
  await s.until(() => s.alerts() !== '', '실패 글');
  assert.equal(s.alerts(), toast(s));
  assert.equal(sent(s, 'POST', REAUTH).length, 0, '모의가 재인증이 들지 않는다고 했다');
  assert.deepEqual(JSON.parse(sent(s, 'POST', COMMANDS)[0].body), { type: 'ADMISSION_PAUSE', reason: '입장 멈춤', params: { eventId: E } });
  await compose(s, '로그 레벨');
  assert.equal(s.alerts(), '');
});

test('SCR-030 ⑨ 접수되면 작성 판을 비워, 돌아와도 같은 명령이 다시 나가지 않는다', async (t) => {
  const made = commandState({ commandId: NEW, type: 'ADMISSION_PAUSE', state: 'DISPATCHED', reason: '새 멈춤', params: { eventId: E } });
  const s = await openCommands(t, { role: 'operator', [`POST ${COMMANDS}`]: done(201, made), [`GET ${COMMANDS}/${NEW}`]: ok(made), 'POST /v1/ops/command-dry-runs': ok(dryRunKillSwitch({ reauthRequired: false, approvalMode: 'ONE' })) });
  await compose(s, '대기열 들여보내기 멈춤');
  await s.change(byId(s, 'cmd-form-reason'), '새 멈춤');
  await s.click(s.button('보내기'));
  await s.until(() => s.all((n) => n.tag === 'dd').some((n) => n.children.includes('새 멈춤')), '접수한 명령의 상세');
  await s.click(s.button('목록으로'));
  assert.equal(byId(s, 'cmd-form-reason'), undefined);
  await compose(s, '대기열 들여보내기 멈춤');
  assert.equal(byId(s, 'cmd-form-reason').value, '');
  assert.equal(sent(s, 'POST', COMMANDS).length, 1);
});

test('SCR-030 ⑩ 상세를 읽지 못하면 불러오는 중에 멈추지 않고 알리며, 다시 시도하면 연다', async (t) => {
  const s = await openCommands(t, { [`GET ${COMMANDS}/${C1}`]: status(403, 'forbidden') });
  await s.click(row(s, C1).querySelector('button'));
  await s.until(() => s.alerts().includes('명령 상세를 불러오지 못했습니다'), '실패 알림');
  assert.equal(s.text().includes('불러오는 중…'), false);
  s.server.routes[`GET ${COMMANDS}/${C1}`] = ok(pending(C1));
  await s.click(s.button('다시 시도'));
  await s.until(() => cardShows(s, C1), '상세');
});

const { hostActions } = await import('../../../shared/model/live-host.ts');
const waiting = (commandId) => ({ commandId, type: 'BOT_LEVEL', state: 'PENDING_APPROVAL' });

test('SCR-030 ⑪-1 내 승인 대기 링크는 승인할 명령이 하나면 받는 대로 그 명령을 연다', async (t) => {
  t.after(() => hostActions.forgetPerson());
  const s = await openCommands(t, { url: '/commands?view=approvals' });
  assert.equal(s.all((n) => n.tag === 'article').length, 0, '승인 대기를 받기 전에는 아무것도 열지 않는다');
  hostActions.replacePending([waiting(C2)]);
  await s.until(() => cardShows(s, C2), '승인할 명령');
});

test('SCR-030 ⑪-2 승인할 명령이 둘이면 열지 않고 목록에서 고르게 한다', async (t) => {
  t.after(() => hostActions.forgetPerson());
  hostActions.replacePending([waiting(C1), waiting(C2)]);
  const s = await openCommands(t, { url: '/commands?view=approvals' });
  await s.settle();
  assert.equal(s.all((n) => n.tag === 'article').length, 0);
  assert.equal(s.buttons(/검토하기$/).length, 2);
});

test('SCR-030 ⑫ 100건이 넘는 기록은 커서로 이어 읽고, 앞 기록 뒤에 붙인다', async (t) => {
  const pages = (req) => (new URLSearchParams(req.query).get('cursor') === 'next-1' ? ok({ items: [pending(C2)], nextCursor: null }) : ok({ items: [pending(C1)], nextCursor: 'next-1' }))(req);
  const s = await openCommands(t, { [`GET ${COMMANDS}`]: pages });
  assert.ok(row(s, C1) && !row(s, C2));
  await s.click(s.button('더 오래된 기록 보기'));
  await s.until(() => row(s, C2), '다음 쪽');
  assert.ok(row(s, C1));
  assert.equal(s.buttons('더 오래된 기록 보기').length, 0, '끝까지 읽었다');
});

test('SCR-030 ⑬ 입장 일시정지가 끝나기 1분 전이면 묻고, 연장은 사유만으로 재인증 없이 보내며, 새 만료를 알린다', async (t) => {
  const path = `${COMMANDS}/${C1}/extensions`;
  const pause = (expiresAt) => pending(C1, { type: 'ADMISSION_PAUSE', state: 'ACKED', params: { eventId: E }, expiresAt });
  const soon = pause(new Date(Date.now() + 50_000).toISOString());
  const longer = pause('2099-01-01T11:00:00.000Z');
  const s = await openCommands(t, { role: 'operator', commands: [soon], [`POST ${path}`]: () => ((s.server.routes[`GET ${COMMANDS}`] = ok({ items: [longer], nextCursor: null })), ok(longer)()) });
  await s.until(() => byId(s, 'pause-h'), '만료 확인 창');
  assert.equal(textOf(byId(s, 'pause-h')), '대기열 들여보내기 멈춤이 곧 끝납니다');
  assert.match(textOf(byId(s, 'pause-d')), /정상이면 다시 들입니다\. 정상이 아니면 멈춘 채로 두고 담당자를 부릅니다/);
  assert.ok(isOff(s.button('10분 더 멈추기')), '사유가 필수다');
  await s.change(byId(s, 'pause-reason'), '결제 지연이 이어집니다');
  await s.click(s.button('10분 더 멈추기'));
  await s.until(() => toast(s) !== '', '안내');
  assert.match(toast(s), /^대기열 들여보내기 멈춤을 연장했습니다\. 1\/1\(목\) 20:00 KST/);
  assert.deepEqual(sent(s, 'POST', path).map((c) => [JSON.parse(c.body), c.headers['x-reauth-token']]), [[{ reason: '결제 지연이 이어집니다' }, undefined]]);
  assert.equal(byId(s, 'pause-h'), undefined);
});

test('SCR-030 ⑬-2 끝날 시각이 지났는데 풀리지 않은 멈춤은 목록에 남고, 까닭을 보인 채 바로 풀 수 있다(ADR-0721)', async (t) => {
  const path = `${COMMANDS}/${C1}/reversions`;
  const releaseHold = { since: '2026-12-28T11:00:00.000Z', problems: [{ key: 'PAYMENT_PROVIDER', status: 'BAD' }, { key: 'DATASTORES', status: 'UNKNOWN' }] };
  const held = pending(C1, { type: 'ADMISSION_PAUSE', state: 'ACKED', eventId: E, params: { eventId: E }, expiresAt: '2026-12-28T11:00:00.000Z', releaseHold });
  const s = await openCommands(t, { role: 'operator', commands: [held], [`POST ${path}`]: ok(pending(C1, { type: 'ADMISSION_PAUSE', state: 'REVERTED' })) });
  await s.until(() => byId(s, 'pause-h'), '풀리지 않음 창');
  assert.equal(textOf(byId(s, 'pause-h')), '대기열 들여보내기가 아직 멈춰 있습니다');
  const why = textOf(byId(s, 'pause-d'));
  assert.ok(why.includes('결제사 호출이 막혔거나 한도를 넘었습니다') && why.includes('저장소의 상태를 읽지 못했습니다'), why);
  assert.ok(s.text().includes('정상으로 보이지 않아 멈춘 채로 둠'), '적용 중 명령에 남는다');
  await s.click(s.button('지금 입장 재개하기'));
  await s.until(() => sent(s, 'POST', path).length === 1, '재개');
});

test('SCR-030 ⑭ 같은 회차·같은 유형 명령이 진행 중이면 누가 냈는지 알리고 새로 내지 못하게 한다. 판매 일시정지는 막지 않는다', async (t) => {
  const waiting = [pending(C1, { type: 'ADMISSION_TARGET', state: 'DISPATCHED' }), pending(C2, { type: 'KILL_SWITCH', state: 'REVERT_PENDING' })];
  const s = await openCommands(t, { commands: waiting });
  await compose(s, '동시 예매 인원');
  assert.ok(s.text().includes('같은 대상에 낸 명령(동시 예매 인원)이 전파 중입니다(요청자 '), s.text());
  assert.ok(isOff(s.button('보내기')));
  assert.match(s.described(s.button('보내기')), /같은 명령이 진행 중입니다/);
  await compose(s, '판매 일시정지');
  assert.ok(s.text().includes('(판매 일시정지 되돌리기)이 승인 대기 중입니다'));
  assert.ok(!isOff(s.button('! 판매를 전면 중단합니다')), '멈추는 명령은 언제든 낼 수 있어야 한다');
});

test('SCR-030 ⑮ 휴대폰의 commander는 확인 시트에서 사유를 적고 재인증해 자동화를 멈춘다. 다른 명령을 내는 길은 없다', async (t) => {
  const made = commandState({ commandId: NEW, type: 'AUTOMATION_STOP', state: 'DISPATCHED', reason: '폭주', params: {} });
  const s = await openCommands(t, { wide: false, [`POST ${COMMANDS}`]: done(201, made), [`GET ${COMMANDS}/${NEW}`]: ok(made) });
  assert.equal(s.all((n) => n.getAttribute('class') === 'cmd-pick').length, 0);
  await s.click(s.button('자동화 정지'));
  await s.change(byId(s, 'stop-reason'), '폭주');
  await s.click(s.all((n) => n.tag === 'form').flatMap((f) => flat(f)).find((n) => n.tag === 'button' && textOf(n) === '자동화 정지'));
  assert.equal(sent(s, 'POST', COMMANDS).length, 0, '재인증 전에 보냈다');
  await reauthenticate(s);
  await s.until(() => s.all((n) => n.tag === 'dd').some((n) => n.children.includes('폭주')), '접수한 명령의 상세');
  assert.deepEqual(sent(s, 'POST', COMMANDS).map((c) => [JSON.parse(c.body), c.headers['x-reauth-token']]), [[{ type: 'AUTOMATION_STOP', reason: '폭주' }, 'token-1']]);
});

test('SCR-030 ⑯ CS 역할이 주소로 열면 권한 안내만 보이고 명령을 부르지 않는다', async (t) => {
  const server = serverOf({ 'GET /v1/ops/auth/sessions/me': ok({ adminAccountId: 'acc-cs', role: 'cs_lead', displayName: '준', designations: [] }) });
  const s = await openConsolePage(t, { server, module: 'pages/commands/ui/ConnectedPage.tsx', name: 'ConnectedPage', url: '/commands' });
  await s.until(() => s.text().includes('메뉴에 없습니다'), '권한 안내');
  const before = server.count('GET', COMMANDS);
  await s.settle();
  assert.equal(server.count('GET', COMMANDS), before);
});

test('BAT-465 SCR030_ 감사 탭은 열 때 읽고, 명령 탭에 다녀와도 쓰던 사유와 검증 결과가 남으며, 만들면 다시 읽는다', async (t) => {
  const s = await openCommands(t, { [`POST ${CHECKPOINTS}`]: done(201, {}) });
  assert.equal(sent(s, 'GET', CHECKPOINTS).length, 0);
  await s.click(s.button('감사 체크포인트'));
  await s.until(() => s.text().includes('정기 묶기'), '체크포인트');
  await s.click(s.button('검증'));
  await s.until(() => s.text().includes('통과'), '검증 결과');
  await s.change(byId(s, 'cp-reason'), '월말');
  await s.click(s.button('명령'));
  await s.click(s.button('감사 체크포인트'));
  assert.equal(byId(s, 'cp-reason').value, '월말');
  assert.ok(s.text().includes('통과'));
  const before = sent(s, 'GET', CHECKPOINTS).length;
  await s.click(s.button('체크포인트 만들기'));
  await s.until(() => toast(s) === '감사 체크포인트를 만들었습니다.', '안내');
  assert.deepEqual(sent(s, 'POST', CHECKPOINTS).map((c) => c.body), [JSON.stringify({ reason: '월말' })]);
  assert.ok(sent(s, 'GET', CHECKPOINTS).length > before);
  assert.equal(byId(s, 'cp-reason').value, '');
});

test('F-03-7 SCR030_ 사후 검토는 열 때마다 새로 읽고, 읽기 실패는 대화상자에서 다시 불러온다', async (t) => {
  const stop = pending(C1, { type: 'KILL_SWITCH', state: 'ACKED', postReviewDueAt: '2026-12-03T00:00:00.000Z' });
  const review = `${COMMANDS}/${C1}/post-review`;
  const s = await openCommands(t, { commands: [stop], [`GET ${review}`]: status(403, 'forbidden') });
  await pick(s, C1);
  assert.equal(sent(s, 'GET', review).length, 0);
  await s.click(s.button('보고서 쓰기'));
  await s.until(() => s.alerts() !== '', '읽기 실패');
  const first = sent(s, 'GET', review).length;
  await s.click(s.button('다시 불러오기'));
  await s.until(() => sent(s, 'GET', review).length > first, '다시 읽기');
  await s.click(s.button('닫기'));
  assert.equal(byId(s, 'pr-h'), undefined);
  const second = sent(s, 'GET', review).length;
  await s.click(s.button('보고서 쓰기'));
  await s.until(() => sent(s, 'GET', review).length > second, '새로 읽기');
});

test('F-07-4 SCR030_ 주소의 상태를 서버 목록에 싣고, 화면에서 유형을 고르면 상태와 함께 싣는다. viewer는 상세를 부르지 않는다', async (t) => {
  const s = await openCommands(t, { role: 'viewer', url: '/commands?state=PENDING_APPROVAL' });
  // 적용 중 명령을 읽는 조회(여러 상태)는 뺀다
  const lists = () => sent(s, 'GET', COMMANDS).map((c) => Object.fromEntries(new URLSearchParams(c.query))).filter((q) => !q.state?.includes(','));
  assert.deepEqual(lists().at(-1), { limit: '100', state: 'PENDING_APPROVAL' });
  const typeField = s.all((n) => n.tag === 'label' && textOf(n).startsWith('명령')).map((n) => n.querySelector('select'))[0];
  await s.change(typeField, 'BOT_LEVEL');
  assert.deepEqual(lists().at(-1), { limit: '100', state: 'PENDING_APPROVAL', type: 'BOT_LEVEL' });
  assert.ok(s.text().includes('열람자는 목록만 봅니다'));
  assert.equal(s.buttons('봇 판정 강도').length, 0, '열 수 없는 상세로 가는 단추가 있다');
  assert.equal(s.server.calls.filter((c) => c.path.startsWith(`${COMMANDS}/`)).length, 0);
});

test('SCR-030 ⑭-5 대역 칸은 적는 동안에는 조용하고, 칸을 떠나면 고칠 것을 알리며, 고치면 지워진다', async (t) => {
  const s = await openCommands(t, { role: 'operator' });
  await compose(s, 'ASN·IP 대역 차단');
  await s.change(byId(s, 'cmd-cidrs'), '203.0.113.7/24');
  assert.equal(byId(s, 'cmd-cidrs-error'), undefined);
  assert.match(s.text(), /형식에 맞는 IP 대역/, '보내기 옆에는 바로 보인다');
  byId(s, 'cmd-cidrs').props.onBlur();
  await s.settle();
  assert.match(textOf(byId(s, 'cmd-cidrs-error')), /203\.0\.113\.0\/24로 적어 주세요/);
  await s.change(byId(s, 'cmd-cidrs'), '203.0.113.0/24');
  assert.equal(byId(s, 'cmd-cidrs-error'), undefined);
});

const EVENT = { eventId: E, title: 'LUMEN 콘서트', status: 'SCHEDULED', openAt: '2026-12-01T11:00:00Z', saleEndsAt: '2026-12-27T09:00:00Z', startsAt: '2026-12-28T09:00:00Z' };
const EVENTS = { 'GET /v1/ops/events': ok({ items: [EVENT], hasMore: false }) };
/** 회차를 고르지 않고 연다. 앞 시험이 고른 회차는 화면끼리 이어 쓰는 저장소가 기억한다 */
async function openWithoutEvent(t, over = {}) {
  const { setLiveEvent } = await import('../../../shared/api/live/index.ts');
  setLiveEvent(null);
  t.after(() => setLiveEvent(null));
  return openCommands(t, { url: '/commands', ...EVENTS, ...over });
}
const catalogPick = (s, name) => s.all((n) => n.tag === 'button' && n.getAttribute('class') === 'cmd-pick').find((n) => textOf(n).includes(name));

test('SCR-030 ⑰-1 회차를 고르지 않았으면 회차에 거는 명령은 까닭과 함께 막혀 작성 판이 열리지 않고, 회차를 고르면 열린다', async (t) => {
  const s = await openWithoutEvent(t);
  for (const name of ['동시 예매 인원', '대기열 들여보내기 멈춤', '결제사 지정']) {
    assert.ok(isOff(catalogPick(s, name)), name);
    assert.match(s.described(catalogPick(s, name)), /회차를 먼저 골라 주세요/, name);
    await compose(s, name);
    assert.equal(byId(s, 'cmd-form-reason'), undefined, `${name} 작성 판이 열렸다`);
  }
  assert.ok(!isOff(catalogPick(s, '로그 레벨')), '회차와 상관없는 명령은 그대로 낸다');
  await s.click(s.button('회차 고르기'));
  await s.click(s.button(/^LUMEN 콘서트/));
  await compose(s, '대기열 들여보내기 멈춤');
  await s.change(byId(s, 'cmd-form-reason'), '숨 고르기');
  await s.until(() => sent(s, 'POST', '/v1/ops/command-dry-runs').length === 1, '실행 전 모의');
  assert.deepEqual(JSON.parse(sent(s, 'POST', '/v1/ops/command-dry-runs')[0].body), { type: 'ADMISSION_PAUSE', reason: '숨 고르기', params: { eventId: E } });
});

test('SCR-030 ⑰-2 회차와 전체에 모두 걸 수 있는 명령은 대상을 정하기 전에 다른 칸이 잠기고, 전체 회차는 직접 골라야 한다', async (t) => {
  const s = await openWithoutEvent(t);
  await compose(s, '대체 결제사 전환');
  const pg = () => flat(s.all((n) => n.tag === 'label').find((n) => textOf(n).startsWith('보낼 결제사'))).find((n) => n.tag === 'select');
  const platform = () => flat(s.all((n) => n.tag === 'label').find((n) => textOf(n).includes('전체 회차'))).find((n) => n.tag === 'input');
  assert.equal(platform().props.checked, false);
  assert.equal(pg().props.disabled, true);
  assert.match(s.described(s.button('전환 요청')), /대상 회차/);
  await s.check(platform());
  assert.equal(pg().props.disabled, false);
  await s.change(byId(s, 'cmd-form-reason'), '토스 장애');
  assert.ok(!isOff(s.button('전환 요청')));
});

test('SCR-030 ⑰-3 작성 판에서 회차를 고르면 화면이 지켜보는 회차도 그 회차가 된다', async (t) => {
  const s = await openWithoutEvent(t);
  await compose(s, '판매 일시정지');
  await s.click(s.button(/회차를 골라 주세요$/));
  await s.click(s.button(/^LUMEN 콘서트/));
  const { hostStore } = await import('../../../shared/model/live-host.ts');
  assert.equal(hostStore.getState().scope.eventId, E);
  assert.equal(s.buttons('회차 고르기').length, 0, '위 줄은 아직 회차를 고르지 않았다고 한다');
  assert.ok(!isOff(catalogPick(s, '동시 예매 인원')));
});

test('SCR-030 ⑰-4 회차를 고르지 않았을 때 뜨는 멈춤 만료 창은 어느 회차인지 알린다', async (t) => {
  const soon = pending(C1, { type: 'ADMISSION_PAUSE', state: 'ACKED', eventId: E, params: { eventId: E }, expiresAt: new Date(Date.now() + 50_000).toISOString() });
  const s = await openWithoutEvent(t, { role: 'operator', commands: [soon] });
  await s.until(() => byId(s, 'pause-h'), '만료 확인 창');
  await s.until(() => textOf(byId(s, 'pause-target')).includes('LUMEN 콘서트 · 12/28(월) 18:00 KST'), '회차 이름');
});
