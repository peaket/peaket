// 파트너 셸과 '내 계정'이 로그인한 사람의 값을 그리는가(ADR-0508 결정 1~3, d5 §3.2, SCR-020, SCR-062).
// 계획 FEAT-partner-shell-account-2026-12-22 SA-03·SA-04·SA-05·SA-07. 부품을 실제로 부르고, 서버 답만 바꿔 넣는다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { held, ok, status, textOf } from '../../shared/lib/render.test.harness.mjs';
import { accountMenu, allAvatars, avatars, consoleServer, everyFrame, LOGOUT, logoutButtons, MEMBER, MOCK_WORDS, openAccountMenu, openConsole, openDrawer, profile, ROLE_WORDS, SELLER, sellerOf, SESSION, sessionOf, teamLinks, topBar } from '../../shared/lib/render.test.console.mjs';

const FAILED = '계정 정보를 불러오지 못했습니다';
const hasNoMock = (s) => {
  for (const [i, frame] of everyFrame(s).entries()) {
    const where = i === 0 ? '서버가 내려 준 첫 HTML' : `${i}번째 그림`;
    for (const word of MOCK_WORDS) assert.ok(!frame.text.includes(word), `${where}에 시안 값 '${word}'이(가) 보인다`);
    assert.ok(!frame.avatars.includes('스'), `${where}에 시안의 동그란 글자가 보인다`);
  }
};
/** 확인하지 못한 역할을 글로 보이지 않는다(위 바·계정 메뉴·프로필) */
const hasNoRole = (s) => {
  for (const word of ROLE_WORDS) {
    assert.ok(!textOf(topBar(s)).includes(word), `역할을 모르는데 위 바나 계정 메뉴에 '${word}'가 보인다`);
    assert.ok(!(profile(s)['역할'] ?? '').includes(word), `역할을 모르는데 프로필에 '${word}'가 보인다`);
  }
};
const ready = (s, word) => s.until(() => textOf(topBar(s)).includes(word), `위 바에 '${word}'`);

const PEOPLE = [
  { who: '관리자', session: sessionOf(), company: '해오름컴퍼니', role: '파트너 관리자' },
  { who: '실무자', session: { displayName: '매표 담당', emailMasked: 'ti***@mirinae.example', role: 'partner_member' }, company: '미리내극장', role: '파트너 실무자' },
];
for (const [i, p] of PEOPLE.entries()) {
  test(`SA-03 ${'①②'[i]} ${p.who}로 로그인하면 위 바·메뉴 서랍에 그 회사가, 계정 메뉴에 그 사람의 이름·가린 이메일·역할·회사가 보인다`, async (t) => {
    const s = await openConsole(t, { server: consoleServer({ [SESSION]: ok(p.session), [SELLER]: ok(sellerOf(p.company)) }) });
    await ready(s, p.company);
    const menu = textOf(await openAccountMenu(s));
    for (const word of [p.session.displayName, p.session.emailMasked, p.role, p.company]) assert.ok(menu.includes(word), `계정 메뉴에 '${word}'이(가) 없다: ${menu}`);
    assert.ok(textOf(await openDrawer(s)).includes(p.company), '메뉴 서랍에 회사 이름이 없다');
    const other = PEOPLE[1 - i];
    for (const word of [other.session.displayName, other.company]) assert.ok(!s.text().includes(word), `다른 계정의 값 '${word}'이(가) 보인다`);
    hasNoMock(s);
  });
}

for (const [n, displayName] of [['①', null], ['②', '   ']]) {
  test(`SA-04 ${n} 표시 이름이 ${displayName === null ? 'null' : '빈칸뿐'}이면 이름 자리에 가린 이메일을, 동그란 글자에 회사 이름의 첫 글자를 쓴다`, async (t) => {
    const s = await openConsole(t, { server: consoleServer({ [SESSION]: ok(sessionOf({ displayName })) }) });
    await ready(s, '해오름컴퍼니');
    await s.until(() => profile(s)['업무용 이메일'] === 'ha***@haeoreum.example', '프로필');
    assert.equal(profile(s)['이름 표시'], 'ha***@haeoreum.example');
    assert.deepEqual([...new Set(avatars(s))], ['해']);
    assert.ok(textOf(await openAccountMenu(s)).includes('ha***@haeoreum.example'));
  });
}

for (const [n, displayName, letter] of [['③', '한하늘', '한'], ['④', '🎫매표소', '🎫'], ['⑤', 'Mina Park', 'M']]) {
  test(`SA-04 ${n} 동그란 글자는 이름의 첫 글자 하나이고 깨지지 않는다(${letter})`, async (t) => {
    const s = await openConsole(t, { server: consoleServer({ [SESSION]: ok(sessionOf({ displayName })) }) });
    await s.until(() => avatars(s).includes(letter), `동그란 글자 '${letter}'`);
    assert.deepEqual([...new Set(avatars(s))], [letter]);
  });
}

test('SA-04 ⑥ 이름도 회사 이름도 없으면 동그란 글자는 이메일의 첫 글자다', async (t) => {
  const s = await openConsole(t, { server: consoleServer({ [SESSION]: ok(sessionOf({ displayName: null })), [SELLER]: status(500) }) });
  await s.until(() => avatars(s).includes('h'), "동그란 글자 'h'");
  assert.deepEqual([...new Set(avatars(s))], ['h']);
});

test('SA-05 ① 두 값을 읽는 동안 시안 값도 실패 글도 보이지 않고, 답이 오면 그 값으로 바뀐다', async (t) => {
  const session = held(ok(MEMBER));
  const seller = held(ok(sellerOf()));
  const s = await openConsole(t, { server: consoleServer({ [SESSION]: session, [SELLER]: seller }) });
  await s.until(() => s.server.calls.some((c) => c.path === '/v1/partner/auth/sessions/me') && s.server.calls.some((c) => c.path === '/v1/partner/seller-profile'), '두 읽기의 요청');
  await openAccountMenu(s);
  hasNoMock(s);
  hasNoRole(s);
  assert.ok(!s.text().includes(FAILED), '읽는 중인데 실패라고 한다');
  session.release();
  seller.release();
  await s.until(() => ['매표 담당', '파트너 실무자'].every((w) => textOf(accountMenu(s)).includes(w)) && textOf(topBar(s)).includes('해오름컴퍼니'), '읽은 값');
});

const FAILURES = [
  { n: '②', what: '내 세션 읽기만', broken: { [SESSION]: status(500) }, shown: ['해오름컴퍼니'] },
  { n: '③', what: '판매자 정보 읽기만', broken: { [SELLER]: status(500) }, shown: ['한하늘', 'ha***@haeoreum.example', '파트너 관리자'] },
  { n: '④', what: '두 읽기 모두', broken: { [SESSION]: status(500), [SELLER]: status(500) }, shown: [] },
];
for (const f of FAILURES) {
  test(`SA-05 ${f.n} ${f.what} 실패하면 읽은 값은 보이고 메뉴에 실패 글과 [다시 시도]가 있으며, 다시 시도가 성공하면 모두 보인다`, async (t) => {
    const s = await openConsole(t, { server: consoleServer(f.broken) });
    await openAccountMenu(s);
    await s.until(() => textOf(accountMenu(s)).includes(FAILED), '메뉴의 실패 글');
    for (const word of f.shown) assert.ok(textOf(accountMenu(s)).includes(word), `읽은 값 '${word}'이(가) 메뉴에 없다`);
    hasNoMock(s);
    if (SESSION in f.broken) hasNoRole(s);
    Object.assign(s.server.routes, { [SESSION]: ok(sessionOf()), [SELLER]: ok(sellerOf()) });
    const retry = s.buttons('다시 시도').find((b) => accountMenu(s).contains(b));
    assert.ok(retry, '계정 메뉴에 [다시 시도]가 없다');
    await s.click(retry);
    await s.until(() => ['한하늘', '해오름컴퍼니', '파트너 관리자'].every((w) => textOf(accountMenu(s)).includes(w)) && !s.text().includes(FAILED), '다시 읽은 값');
  });
}

test('SA-05 ⑤ 계정 정보를 읽지 못해도 로그아웃은 된다', async (t) => {
  const s = await openConsole(t, { server: consoleServer({ [SESSION]: status(500), [SELLER]: status(500), [LOGOUT]: status(204) }) });
  await openAccountMenu(s);
  const [logout] = logoutButtons(s);
  assert.ok(logout, '[로그아웃] 버튼이 없다');
  await s.click(logout);
  await s.until(() => s.moves.length > 0, '로그인 화면으로 이동');
  assert.deepEqual(s.moves, ['/login']);
});

test('SA-05 ⑥ SA-06 역할을 읽지 못하면 관리자 메뉴를 그린다(권한은 서버가 막는다)', async (t) => {
  const s = await openConsole(t, { server: consoleServer({ [SESSION]: status(500) }) });
  await openAccountMenu(s);
  await s.until(() => s.text().includes(FAILED), '실패 글');
  assert.ok(teamLinks(s).length > 0, '[팀 계정] 메뉴가 없다');
});

for (const [n, session, name] of [['①', sessionOf(), '한하늘'], ['②', sessionOf({ displayName: '매표 담당', role: 'partner_member' }), '매표 담당']]) {
  test(`SA-07 ${n} '내 계정' 프로필은 셸과 같은 값이고 두 읽기는 한 번씩만 나간다(${session.role})`, async (t) => {
    const s = await openConsole(t, { server: consoleServer({ [SESSION]: ok(session) }) });
    await s.until(() => profile(s)['이름 표시'] === name && profile(s)['소속'] === '해오름컴퍼니', '프로필 값');
    assert.deepEqual(profile(s), { '이름 표시': name, '업무용 이메일': 'ha***@haeoreum.example', 역할: session.role === 'partner_admin' ? '파트너 관리자' : '파트너 실무자', 소속: '해오름컴퍼니' });
    // 위 바 둘과 프로필 카드의 동그란 글자가 모두 같다
    assert.deepEqual(allAvatars(s), [name[0], name[0], name[0]]);
    await openAccountMenu(s);
    hasNoMock(s);
    assert.equal(s.server.count('GET', '/v1/partner/auth/sessions/me'), 1);
    assert.equal(s.server.count('GET', '/v1/partner/seller-profile'), 1);
  });
}
