// 시안(?state=)과 실제 화면의 셸 차이(ADR-0508 결정 5·6, d5 §3.2, SCR-062). 계획 FEAT-partner-shell-account-2026-12-22 SA-11·SA-12.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nameOf, status, textOf } from '../../shared/lib/render.test.harness.mjs';
import { accountMenu, avatars, consoleServer, drawer, LOGOUT, openAccountMenu, openConsole, profile, teamLinks, topBar } from '../../shared/lib/render.test.console.mjs';

const preview = (state, extra = '') => `?state=${encodeURIComponent(state)}${extra}`;
const words = (node) => textOf(node).replace(/\s+/g, ' ').trim();

test('SA-11 ① 실제 화면에는 알림 버튼도 알림 글도 없다', async (t) => {
  const s = await openConsole(t, { server: consoleServer() });
  await s.until(() => textOf(topBar(s)).includes('해오름컴퍼니'), '회사 이름');
  assert.deepEqual(s.buttons(/알림/).map(nameOf), []);
  assert.ok(!s.text().includes('알림함'));
});

test('SA-11 ② SA-12 시안에는 알림함 3건 버튼이 그대로 있고 누르면 목록이 열린다', async (t) => {
  const s = await openConsole(t, { server: consoleServer(), search: preview('내 계정') });
  await s.click(s.button('알림함 3건'));
  assert.ok(s.text().includes('읽지 않은 알림 3건'));
});

test('SA-12 ① 시안의 위 바·계정 메뉴·프로필은 지금 글 그대로이고 서버를 부르지 않는다', async (t) => {
  const s = await openConsole(t, { server: consoleServer(), search: preview('내 계정') });
  assert.equal(words(topBar(s)), 'PEAKET파트너(주)스텔라엔터테인먼트3스파트너 관리자 계정 메뉴(내 계정·로그아웃)스');
  assert.deepEqual(avatars(s), ['스', '스']);
  await openAccountMenu(s);
  assert.equal(words(accountMenu(s)), '파트너 담당자파트너 관리자(주)스텔라엔터테인먼트내 계정로그아웃');
  assert.deepEqual(profile(s), { '이름 표시': '파트너 담당자', '업무용 이메일': 'op***@stella.example', 역할: '파트너 관리자', 소속: '(주)스텔라엔터테인먼트' });
  assert.deepEqual(s.server.calls, []);
});

test('SA-12 ② 시안의 메뉴 서랍은 지금 글 그대로다', async (t) => {
  const s = await openConsole(t, { server: consoleServer(), search: preview('메뉴 열림') });
  assert.equal(words(drawer(s)), 'PEAKET(주)스텔라엔터테인먼트공연 관리상품설정내 계정판매자 정보정산 계좌팀 계정웹훅로그아웃');
  assert.deepEqual(s.server.calls, []);
});

test('SA-12 ③ 시안의 역할은 ?role=을 따른다', async (t) => {
  const s = await openConsole(t, { server: consoleServer(), search: preview('내 계정', '&role=member') });
  assert.equal(teamLinks(s).length, 0);
  assert.equal(profile(s)['역할'], '파트너 실무자');
  assert.deepEqual(s.server.calls, []);
});

for (const [n, state, role, title] of [
  ['④', '긴급 공지 팝업', 'alertdialog', '[발생] 오픈 직후 입장이 잠시 멈출 수 있습니다'],
  ['⑤', '유휴 만료 2분 전 경고', 'alertdialog', '2분 뒤 자동으로 잠깁니다'],
  ['⑥', '유휴 만료', 'dialog', '세션이 끝났습니다'],
]) {
  test(`SA-12 ${n} 시안 '${state}'의 대화상자가 그대로 열려 있다`, async (t) => {
    const s = await openConsole(t, { server: consoleServer(), search: preview(state) });
    const open = s.all((n) => n.getAttribute('role') === role && n.getAttribute('aria-modal') === 'true');
    assert.equal(open.length, 1, '열린 대화상자가 하나가 아니다');
    assert.ok(words(open[0]).includes(title), words(open[0]));
    assert.deepEqual(s.server.calls, []);
  });
}

for (const [n, where, state, show] of [
  ['⑦', '계정 메뉴', '내 계정', openAccountMenu],
  ['⑧', '메뉴 서랍', '메뉴 열림', async (s) => drawer(s)],
  ['⑨', '유휴 만료 대화상자', '유휴 만료', async (s) => s.all((x) => x.getAttribute('aria-modal') === 'true')[0]],
]) {
  test(`SA-12 ${n} 시안 ${where}의 [로그아웃]을 눌러도 서버를 부르지 않는다`, async (t) => {
    const s = await openConsole(t, { server: consoleServer({ [LOGOUT]: status(204) }), search: preview(state) });
    const box = await show(s);
    const [logout] = s.all((x) => (x.tag === 'a' || x.tag === 'button') && nameOf(x) === '로그아웃' && box.contains(x));
    assert.ok(logout, `${where}에 [로그아웃]이 없다`);
    await s.click(logout);
    assert.deepEqual(s.server.calls, []);
  });
}
