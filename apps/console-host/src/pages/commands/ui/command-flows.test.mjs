// SCR-030 연결 화면의 위험한 흐름(F-03-4, F-03-7, BAT-465): 접수·재인증·승인·반려·되돌리기·사후 검토·감사 탭.
// 진짜 연결 화면을 라우터 아래에 열고 누른다. 서버 대역이 받은 멱등 키·재인증 토큰·본문을 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { done, held, ok, openConsolePage, serverOf, status } from '../../../shared/lib/test-render.mjs';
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
  await s.until(() => s.text().includes('명령 2') || s.text().includes('명령 1'), '목록');
  return s;
}
const sent = (s, method, path) => s.server.calls.filter((c) => c.method === method && c.path === path);
const byId = (s, id) => s.all((n) => n.id === id)[0];
const toast = (s) => s.all((n) => n.getAttribute('class') === 'toast').map((n) => n.children.join('')).join('');
const row = (s, commandId) => s.buttons(new RegExp(`사유 ${commandId.slice(0, 4)}`))[0];
const cardShows = (s, commandId) => s.all((n) => n.tag === 'article' && n.children.length > 0).some((n) => n.querySelectorAll('dd').some((d) => d.children.includes(`사유 ${commandId.slice(0, 4)}`)));
async function pick(s, commandId) {
  await s.click(row(s, commandId));
  await s.until(() => cardShows(s, commandId), '고른 명령의 카드');
}
async function reauthenticate(s) {
  await s.change(s.all((n) => n.getAttribute('type') === 'password')[0], 'pw');
  await s.change(s.all((n) => n.getAttribute('autocomplete') === 'one-time-code' || n.props.autoComplete === 'one-time-code')[0], '123456');
  await s.click(s.button('확인하고 계속'));
}

test('F-03-4 SCR030_ 판매 일시정지는 재인증 뒤 접수하고, 503 뒤 다시 보내면 같은 멱등 키에 새 토큰이며, 접수되면 그 명령을 고른다', async (t) => {
  let fail = true;
  const made = commandState({ commandId: NEW, reason: '새 정지' });
  const s = await openCommands(t, { [`POST ${COMMANDS}`]: (req) => (fail ? status(503, 'unavailable') : done(201, made))(req), [`GET ${COMMANDS}/${NEW}`]: ok(made) });
  await s.click(s.buttons(/^명령 3/)[0]);
  await s.change(byId(s, 'cmd-form-reason'), '결제 오류');
  await s.until(() => sent(s, 'POST', '/v1/ops/command-dry-runs').length === 1, '실행 전 모의');
  await s.click(s.button('! 판매를 전면 중단합니다'));
  assert.equal(byId(s, 'kill-reason').value, '결제 오류');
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
  await s.until(() => cardShows(s, C1), '첫 명령을 저절로 고른다');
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
  await s.until(() => cardShows(s, C1), '카드');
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
  await s.until(() => cardShows(s, C1), '카드');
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
  await s.until(() => cardShows(s, C1), '카드');
  await s.click(s.button('반려'));
  await s.change(byId(s, 'reject-reason'), '근거 부족');
  await s.click(s.button('감사 체크포인트'));
  await s.click(s.button('명령'));
  await s.click(row(s, C1));
  assert.equal(byId(s, 'reject-reason').value, '근거 부족');
  await s.click(s.button('반려 확정'));
  await s.until(() => toast(s) === '반려했습니다.', '안내');
  assert.deepEqual(sent(s, 'POST', path).map((c) => c.body), [JSON.stringify({ reason: '근거 부족' })]);
  assert.equal(byId(s, 'reject-reason'), undefined);
});

test('F-03-4 SCR030_ 되돌리기 대화상자는 탭을 바꿔도 쓰던 사유와 함께 남는다', async (t) => {
  const s = await openCommands(t, { commands: [pending(C1, { type: 'KILL_SWITCH', state: 'ACKED' })] });
  await s.until(() => cardShows(s, C1), '카드');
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
  // 답 뒤의 다시 읽기를 붙잡아, 앞 명령의 답이 상세를 덮는 틈이 있으면 드러나게 한다
  const reread = held(ok(second));
  let reads = 0;
  const s = await openCommands(t, {
    commands: [pending(C1), second],
    [`GET ${COMMANDS}/${C2}`]: (req) => ((reads += 1) === 1 ? ok(second)() : reread(req)),
    [`POST ${COMMANDS}/${C1}/approvals`]: answer,
    [`GET ${COMMANDS}/${C2}/post-review`]: ok(report),
  });
  await s.until(() => cardShows(s, C1), '카드');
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
  await s.until(() => cardShows(s, C1), '카드');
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
  await s.until(() => cardShows(s, C1), '카드');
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

test('F-03-7 SCR030_ 그 밖의 명령의 접수 실패 글은 그 카드에 남고, 다른 명령을 고르면 지워진다', async (t) => {
  const s = await openCommands(t, { role: 'operator', [`POST ${COMMANDS}`]: status(422, 'validation-failed'), 'POST /v1/ops/command-dry-runs': ok(dryRunKillSwitch({ reauthRequired: false, approvalMode: 'ONE' })) });
  await s.until(() => cardShows(s, C1), '카드');
  const reason = s.all((n) => n.tag === 'textarea')[0];
  await s.change(reason, '입장 멈춤');
  await s.until(() => s.text().includes('1인 실행입니다'), '모의');
  await s.settle();
  await s.click(s.button('보내기'));
  await s.until(() => s.alerts() !== '', '실패 글');
  assert.equal(s.alerts(), toast(s));
  assert.equal(sent(s, 'POST', REAUTH).length, 0, '모의가 재인증이 들지 않는다고 했다');
  await pick(s, C2);
  assert.equal(s.alerts(), '');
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
  assert.equal(sent(s, 'GET', CHECKPOINTS).length, before + 1);
  assert.equal(byId(s, 'cp-reason').value, '');
});

test('F-03-7 SCR030_ 사후 검토는 열 때마다 새로 읽고, 읽기 실패는 대화상자에서 다시 불러온다', async (t) => {
  const stop = pending(C1, { type: 'KILL_SWITCH', state: 'ACKED', postReviewDueAt: '2026-12-03T00:00:00.000Z' });
  const review = `${COMMANDS}/${C1}/post-review`;
  const s = await openCommands(t, { commands: [stop], [`GET ${review}`]: status(403, 'forbidden') });
  await s.until(() => cardShows(s, C1), '카드');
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
  const lists = () => sent(s, 'GET', COMMANDS).map((c) => Object.fromEntries(new URLSearchParams(c.query)));
  assert.deepEqual(lists().at(-1), { limit: '100', state: 'PENDING_APPROVAL' });
  await s.change(s.all((n) => n.getAttribute('aria-label') === '유형')[0], 'BOT_LEVEL');
  assert.deepEqual(lists().at(-1), { limit: '100', state: 'PENDING_APPROVAL', type: 'BOT_LEVEL' });
  await s.click(row(s, C2));
  assert.ok(s.text().includes('viewer는 목록만 봅니다'));
  assert.equal(s.server.calls.filter((c) => c.path.startsWith(`${COMMANDS}/`)).length, 0);
});
