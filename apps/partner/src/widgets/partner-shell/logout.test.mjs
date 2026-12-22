// 파트너 셸의 로그아웃(ADR-0508 결정 4, ADR-0505, POL-019, SCR-062). 계획 FEAT-partner-shell-account-2026-12-22 SA-08·SA-09·SA-10.
// 버튼을 실제로 눌러 서버에 간 요청, 문서 이동, 보이는 글을 본다. 묻는 창(confirm)이 뜨면 도우미가 시험을 실패시킨다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { held, offline, status } from '../../shared/lib/render.test.harness.mjs';
import { consoleServer, LOGOUT, logoutButtons, openAccountMenu, openConsole, openDrawer, TOUCHED_KEY, topBar } from '../../shared/lib/render.test.console.mjs';

const SENT = 'DELETE /v1/partner/auth/sessions/me';
const PLACES = [
  { where: '계정 메뉴', show: openAccountMenu },
  { where: '메뉴 서랍', show: openDrawer },
];
/** 그 자리의 [로그아웃] 버튼 */
async function logoutIn(s, place) {
  const box = await place.show(s);
  const found = logoutButtons(s).find((b) => box.contains(b));
  assert.ok(found, `${place.where}에 [로그아웃] 버튼이 없다(링크는 버튼이 아니다)`);
  return found;
}

let n = 0;
for (const place of PLACES) {
  for (const code of [204, 401]) {
    n += 1;
    test(`SA-08 ${'①②③④'[n - 1]} SA-10 ${place.where}의 [로그아웃]은 묻지 않고 DELETE를 한 번 보내고, ${code}이면 유휴 기록을 지우고 /login으로 바꿔 간다 [ASVS v5.0.0-7.4.4]`, async (t) => {
      const s = await openConsole(t, { server: consoleServer({ [LOGOUT]: status(code, 'unauthorized') }) });
      assert.notEqual(s.localStorage.getItem(TOUCHED_KEY), null);
      await s.click(await logoutIn(s, place));
      await s.until(() => s.moves.length > 0, '로그인 화면으로 이동');
      assert.deepEqual(s.moves, ['/login']);
      // 401에 토큰을 갱신해 다시 보내지 않는다
      assert.deepEqual(s.server.writes(), [SENT]);
      assert.equal(s.server.calls.find((c) => c.method === 'DELETE').credentials, 'include');
      assert.equal(s.localStorage.getItem(TOUCHED_KEY), null);
    });
  }
}

test('SA-08 ⑤ 보내는 중에 두 자리에서 다시 눌러도 요청은 한 번이고, 답이 오기 전에는 화면을 떠나지 않는다', async (t) => {
  const answer = held(status(204));
  const s = await openConsole(t, { server: consoleServer({ [LOGOUT]: answer }) });
  const button = await logoutIn(s, PLACES[0]);
  // 같은 그림에서 연달아 누른 것(다시 그려지기 전의 두 번째 누르기)도 한 번이다
  button.props.onClick?.({ preventDefault() {}, stopPropagation() {}, currentTarget: button, target: button });
  await s.click(button);
  for (const b of logoutButtons(s)) await s.click(b);
  await openDrawer(s);
  for (const b of logoutButtons(s)) await s.click(b);
  assert.deepEqual(s.server.writes(), [SENT]);
  assert.deepEqual(s.moves, []);
  answer.release();
  await s.until(() => s.moves.length > 0, '로그인 화면으로 이동');
  assert.deepEqual(s.moves, ['/login']);
  assert.deepEqual(s.server.writes(), [SENT]);
});

const FAILURES = [
  { n: '①', what: '연결 실패', answer: offline, place: PLACES[0] },
  { n: '②', what: '500', answer: status(500), place: PLACES[1] },
  { n: '③', what: '503', answer: status(503, 'admin-login-unavailable'), place: PLACES[0] },
  { n: '④', what: '403', answer: status(403, 'forbidden'), place: PLACES[1] },
];
for (const f of FAILURES) {
  test(`SA-09 ${f.n} ${f.place.where}에서 ${f.what}이면 화면에 남아 알리고, [다시 시도]가 성공하면 로그인 화면으로 간다`, async (t) => {
    const s = await openConsole(t, { server: consoleServer({ [LOGOUT]: f.answer }) });
    await s.click(await logoutIn(s, f.place));
    await s.until(() => s.alerts().includes('로그아웃하지 못했습니다'), 'role="alert" 실패 글');
    assert.deepEqual(s.moves, []);
    assert.notEqual(s.localStorage.getItem(TOUCHED_KEY), null, '끝나지 않은 세션의 유휴 기록을 지웠다');
    assert.deepEqual(s.server.writes(), [SENT]);
    assert.ok(topBar(s), '셸이 사라졌다');
    s.server.routes[LOGOUT] = status(204);
    await s.click(s.button('다시 시도'));
    await s.until(() => s.moves.length > 0, '로그인 화면으로 이동');
    assert.deepEqual(s.moves, ['/login']);
    assert.deepEqual(s.server.writes(), [SENT, SENT]);
    assert.equal(s.localStorage.getItem(TOUCHED_KEY), null);
  });
}

test('SA-10 ② 다른 탭에서 로그아웃했으면 이 탭은 다음 누르기 뒤 401을 받고 보던 주소를 next로 로그인 화면에 간다', async (t) => {
  const gone = status(401, 'unauthorized');
  const server = consoleServer();
  const s = await openConsole(t, { server });
  await s.settle();
  assert.deepEqual(s.moves, []);
  for (const key of [...Object.keys(server.routes), 'POST /v1/partner/auth/access-tokens']) server.routes[key] = gone;
  await openAccountMenu(s);
  const { partnerApi, OPERATIONS } = await s.load('shared/api/index.ts');
  await assert.rejects(partnerApi().request(OPERATIONS.getPartnerAuthSecuritySettings), { status: 401 });
  assert.deepEqual(s.moves, ['/login?next=%2Fsettings%2Faccount']);
});
