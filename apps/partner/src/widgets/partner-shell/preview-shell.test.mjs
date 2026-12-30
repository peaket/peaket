// 시안(?state=)과 실제 화면의 셸 차이(ADR-0508 결정 5·6, d5 §3.2, SCR-062). 계획 FEAT-partner-shell-account-2026-12-22 SA-11·SA-12.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nameOf, status, textOf } from '../../shared/lib/render.test.harness.mjs';
import { accountMenu, avatars, bellKnowsNothing, consoleServer, drawer, everyFrame, inboxBadge, inboxPanel, LOGOUT, MOCK_WORDS, openAccountMenu, openConsole, openInbox, profile, teamLinks, topBar } from '../../shared/lib/render.test.console.mjs';

const preview = (state, extra = '') => `?state=${encodeURIComponent(state)}${extra}`;
const words = (node) => textOf(node).replace(/\s+/g, ' ').trim();

// 알림함이 생기기 전에는 '실제 화면에 알림 버튼이 없다'였다(ADR-0508 결정 5). ADR-0509가 버튼을 되돌려, 남은 뜻인 '시안 알림을 보이지 않는다'만 본다
test('SA-11 ① PI-12 실제 화면의 알림함 버튼은 시안의 3건이 아니라 서버의 수를 보이고, 열어도 시안 알림이 없다', async (t) => {
  const s = await openConsole(t, { server: consoleServer() });
  await s.until(() => textOf(topBar(s)).includes('해오름컴퍼니'), '회사 이름');
  assert.equal(inboxBadge(s), '');
  bellKnowsNothing(s);
  await openInbox(s);
  for (const [i, frame] of everyFrame(s).entries()) for (const word of MOCK_WORDS) assert.ok(!frame.text.includes(word), `${i}번째 그림에 시안 값 '${word}'이(가) 보인다`);
});

test('SA-11 ② SA-12 시안에는 알림함 3건 버튼이 그대로 있고 누르면 목록이 열린다', async (t) => {
  const s = await openConsole(t, { server: consoleServer(), search: preview('내 계정') });
  await s.click(s.button('알림함 3건'));
  assert.ok(s.text().includes('읽지 않은 알림 3건'));
});

test('PI-17 ① 시안의 알림함은 지금 글 그대로이고, 시간이 지나거나 탭을 다시 보거나 알림을 눌러도 서버를 부르지 않는다', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: Date.parse('2026-12-22T02:00:00Z') });
  const s = await openConsole(t, { server: consoleServer(), search: preview('내 계정') });
  await openInbox(s);
  assert.equal(
    words(inboxPanel(s)),
    '알림함읽지 않은 알림 3건읽지 않음판매 승인 반려 · 가을 뮤지컬사유: 통신판매업 신고번호 누락 · 10/12(월) 11:05 KST읽지 않음정산서 이의 기한 내일10/15(목)까지 · 지난 공연 정산서 1건읽지 않음웹훅 수신 실패 3회공연 결과 이벤트 · 10/14(수) 18:40 KST판매 승인 · LUMEN 콘서트 2026 서울10/8(목) 14:20 KST',
  );
  await s.show(false);
  await s.show(true);
  t.mock.timers.tick(3 * 60_000);
  await s.settle();
  const [first] = s.all((n) => n.tag === 'a' && textOf(n).includes('판매 승인 반려'));
  assert.equal(await s.click(first), '/events/evt-autumn-musical');
  assert.deepEqual(s.server.calls, []);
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

test('UN-15 ⑤ 시안의 긴급 공지 팝업은 지금 글 그대로이고, 닫아도 시간이 지나도 서버를 부르지 않는다', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: Date.parse('2026-12-22T02:00:00Z') });
  const s = await openConsole(t, { server: consoleServer(), search: preview('긴급 공지 팝업') });
  const [popup] = s.all((n) => n.getAttribute('role') === 'alertdialog');
  assert.equal(
    words(popup),
    '긴급 공지PEAKET 운영자 · 10/14(수) 19:42 KST[발생] 오픈 직후 입장이 잠시 멈출 수 있습니다10/14(수) 19:30 KST 오픈 전 점검에서 결제 대행사 상태 확인이 아직 끝나지 않았습니다. 20:00 오픈까지 확인되지 않으면 입장을 잠시 멈춘 채 판매를 시작하고, 확인되는 대로 입장을 이어 갑니다. 대기 순서와 판매 조건은 바뀌지 않습니다. 파트너께서 하실 일은 없습니다. 19:55 KST까지 다음 소식을 알려 드립니다.같은 공지를 등록한 이메일로도 보냈습니다. 확인한 뒤에도 알림함에 남습니다.알림함에서 보기공지를 확인했습니다',
  );
  await s.click(s.button('공지를 확인했습니다'));
  assert.equal(s.all((n) => n.getAttribute('role') === 'alertdialog').length, 0);
  t.mock.timers.tick(3 * 60_000);
  await s.settle();
  assert.deepEqual(s.server.calls, []);
});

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
