// 두 사람 승인 시연 막대(C-T47 ②, ADR-0095). 데모 빌드의 진짜 명령 화면을 열고 두 단추를 누른다. 대역은 관제 서버와 데모 도우미의 답뿐이다.
// 데모 표시는 화면을 처음 가져올 때 한 번 읽으므로 다른 명령 화면 시험과 파일을 나눈다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { API, ok, openConsolePage, serverOf, status, textOf } from '../../../shared/lib/test-render.mjs';
import { C1, E, commandState } from '../model/commands.test.fakes.mjs';

globalThis.__CONSOLE_DEMO__ = true;
const COMMANDS = '/v1/ops/commands';
const pending = (over = {}) => commandState({ commandId: C1, type: 'BOT_LEVEL', state: 'PENDING_APPROVAL', reason: '시연', canApprove: false, delivery: null, dryRun: null, ...over });

async function openDetail(t, routes, detail = pending()) {
  const server = serverOf({
    'GET /v1/ops/auth/sessions/me': ok({ adminAccountId: 'acc-me', role: 'commander', displayName: '수진', designations: [] }),
    [`GET ${COMMANDS}`]: ok({ items: [detail], nextCursor: null }),
    [`GET ${COMMANDS}/${C1}`]: ok(detail),
    'POST /v1/ops/auth/reauthentications': ok({ next: 'DONE', reauthToken: 'mine', factors: ['password', 'totp', 'passkey'], expiresInSeconds: 300 }),
    ...routes,
  });
  // 데모 도우미의 경로는 콘솔과 같은 출처다. 대역 서버 하나가 두 출처를 함께 받게 한다
  const toApi = server.fetch;
  server.fetch = (input, init) => toApi.call(server, String(input).startsWith('/demo/') ? `${API}${input}` : input, init);
  const s = await openConsolePage(t, { server, module: 'pages/commands/ui/ConnectedPage.tsx', name: 'ConnectedPage', url: `/commands/${C1}?event=${E}`, wide: true });
  await s.until(() => s.all((n) => n.tag === 'article' && textOf(n).includes('시연')).length > 0, '명령 상세');
  return s;
}
const sent = (s, path) => s.server.calls.filter((c) => c.method === 'POST' && c.path === path);

test('C-T47 ② 내 계정으로 누르면 실제 승인 경로로 가서 서버의 거절을 보고, 데모 승인자로 누르면 도우미가 그 명령을 승인한다', async (t) => {
  let isApproved = false;
  const s = await openDetail(t, {
    [`GET ${COMMANDS}/${C1}`]: (req) => ok(pending(isApproved ? { state: 'ACKED' } : {}))(req),
    [`POST ${COMMANDS}/${C1}/approvals`]: status(403, 'command-requester-cannot-approve'),
    'POST /demo/approvals': (req) => {
      isApproved = true;
      return ok({})(req);
    },
  });
  await s.until(() => s.buttons('데모 승인자로 승인').length === 1, '데모 막대');
  await s.click(s.button('내 계정으로 승인해 보기'));
  await s.change(s.all((n) => n.getAttribute('type') === 'password')[0], 'pw');
  await s.change(s.all((n) => n.getAttribute('autocomplete') === 'one-time-code' || n.props.autoComplete === 'one-time-code')[0], '123456');
  await s.click(s.button('확인하고 계속'));
  await s.until(() => s.all((n) => n.getAttribute('class') === 'toast').length > 0, '거절 안내');
  assert.deepEqual(sent(s, `${COMMANDS}/${C1}/approvals`).map((c) => c.headers['x-reauth-token']), ['mine']);

  await s.click(s.button('데모 승인자로 승인'));
  await s.until(() => s.buttons('데모 승인자로 승인').length === 0, '승인된 명령에는 막대가 없다');
  assert.deepEqual(sent(s, '/demo/approvals').map((c) => JSON.parse(c.body)), [{ commandId: C1 }]);
});

test('C-T47 ② 도우미가 꺼져 있으면 다른 창으로 승인하는 길을 알린다', async (t) => {
  const off = await openDetail(t, { 'POST /demo/approvals': () => new Response('{}', { status: 502, headers: { 'content-type': 'application/json' } }) });
  await off.until(() => off.buttons('데모 승인자로 승인').length === 1, '데모 막대');
  await off.click(off.button('데모 승인자로 승인'));
  await off.until(() => off.text().includes('도우미가 켜져 있지 않습니다'), '안내');
});

test('C-T47 ② 승인을 기다리지 않는 명령에는 막대가 없다', async (t) => {
  const s = await openDetail(t, {}, pending({ state: 'ACKED' }));
  await s.settle();
  assert.equal(s.buttons('데모 승인자로 승인').length, 0);
});
