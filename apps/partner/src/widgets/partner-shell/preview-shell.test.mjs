// 시안(?state=)과 실제 화면의 셸 차이(ADR-0508 결정 5·6, d5 §3.2, SCR-062). 계획 FEAT-partner-shell-account-2026-12-22 SA-11·SA-12.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nameOf, textOf } from '../../shared/lib/render.test.harness.mjs';
import { accountMenu, avatars, consoleServer, drawer, openAccountMenu, openConsole, profile, teamLinks, topBar } from '../../shared/lib/render.test.console.mjs';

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
