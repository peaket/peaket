// 계정 잠금 풀기 화면(/unlock#token=, d5 §6.1 '잠금 해제 화면', SCR-020, FR-021, auth-controls §3.3).
// 계획 FEAT-partner-account-security-2026-12-23 AS-05·AS-06·AS-17. 화면을 실제로 열어 누르고, 주소창과 서버에 간 요청을 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { held, isOff, offline, open, serverOf, status } from '../../shared/lib/render.test.harness.mjs';
import { alertsShown, bodyOf, BUSY, button, buttons, field, fields, fill, forgets, leavesNoTrace, press, PROTECT, says, UNAVAILABLE } from '../../shared/lib/render.test.auth.mjs';

const UNLOCK = 'POST /v1/partner/auth/unlocks';
const TOKEN = 'Unlock_Token-0123456789abcdefghijklmnopqrst';
const OTHER = 'Second_Token-0123456789abcdefghijklmnopqrst';
const TOTP = '인증 앱의 6자리 코드';
const RECOVERY = '복구 코드';
const DEAD = '이 링크는 더 쓸 수 없습니다';
const link = (token) => `#token=${token}`;
const wrong = (remainingAttempts) => status(422, 'unlock-code-invalid', {}, { remainingAttempts });
const sent = (s) => s.server.calls.filter((c) => `${c.method} ${c.path}` === UNLOCK);

const openUnlock = (t, { hash = link(TOKEN), answer = status(204), search = '' } = {}) =>
  open(t, {
    pathname: '/unlock',
    search,
    hash,
    server: serverOf({ [UNLOCK]: answer }),
    screen: async (load) => (await load('_pages/partner-auth/ui/UnlockPage.tsx')).default({ params: Promise.resolve({}), searchParams: Promise.resolve(Object.fromEntries(new URLSearchParams(search))) }),
  });
/** 로그인으로 가는 [name]. 로그인 화면만 사람 확인의 외부 출처를 여는 CSP를 받으므로(AS-10) 문서를 새로 열어야 한다 */
async function goesToLogin(s, name) {
  const node = button(s, name);
  assert.equal(node.getAttribute('data-next-link'), null, `[${name}]이 문서를 새로 열지 않아, 로그인 화면이 이 화면의 CSP를 이어 쓴다`);
  const to = (await s.click(node)) ?? s.moves.at(-1);
  assert.equal(to, '/login');
}
async function unlock(s, code = '123456') {
  await fill(s, TOTP, code);
  await press(s, '잠금 풀기');
}

test('AS-05 ① [ASVS v5.0.0-14.2.1] 열리자마자 주소에서 토큰을 지우고 코드 칸을 보인다. 라우터가 주소를 다시 써도 돌아오지 않는다', async (t) => {
  const s = await openUnlock(t);
  assert.equal(s.window.location.href, 'https://partner.peaket.example/unlock');
  field(s, TOTP);
  assert.match(s.shownText(), /계정 잠금 풀기/);
  assert.match(s.shownText(), /인증 앱의 6자리 코드나 복구 코드를 넣으면 잠금이 풀립니다\. 그 뒤 비밀번호와 인증 앱 코드로 로그인합니다\./);
  // 주소를 지우는 일은 다음 할 일(타이머)로 미뤄도 된다
  await s.until(() => (s.routerWritesAddress(), !s.window.location.href.includes(TOKEN)), '라우터가 기억한 주소에서도 지우기');
  leavesNoTrace(s, [TOKEN]);
  assert.deepEqual(s.server.calls, [], '코드를 넣기 전에 서버를 불렀다');
});

test('AS-05 ② 인증 앱 코드로 풀면 토큰과 코드를 본문에만 싣고 "잠금을 풀었습니다"와 [ 로그인 ]을 보인다', async (t) => {
  const s = await openUnlock(t);
  await unlock(s);
  await says(s, '잠금을 풀었습니다');
  assert.ok(s.shownText().includes('다시 로그인해 주세요'));
  assert.deepEqual(await bodyOf(sent(s)[0], 'AdminUnlockCreate'), { unlockToken: TOKEN, code: '123456' });
  assert.equal(sent(s).length, 1);
  assert.equal(fields(s, TOTP).length, 0);
  leavesNoTrace(s, [TOKEN, '123456']);
  await goesToLogin(s, '로그인');
});

test('AS-05 ③ 복구 코드로도 풀 수 있고, 인증 앱 코드로 되돌아갈 수 있다', async (t) => {
  const s = await openUnlock(t);
  await press(s, '복구 코드로 풀기');
  assert.equal(fields(s, TOTP).length, 0);
  await press(s, /인증 앱 코드로/);
  field(s, TOTP);
  await press(s, '복구 코드로 풀기');
  await fill(s, RECOVERY, 'ABCD-EFGH-JKMN-PQRS');
  await press(s, '잠금 풀기');
  await says(s, '잠금을 풀었습니다');
  const { unlockToken, code } = await bodyOf(sent(s)[0], 'AdminUnlockCreate');
  assert.deepEqual([unlockToken, code.replace(/[\s-]/g, '')], [TOKEN, 'ABCDEFGHJKMNPQRS']);
});

for (const [n, what, hash] of [
  ['④', '토큰이 없으면', ''],
  ['⑤', '다른 조각이면', '#main'],
  ['⑥', '잘린 토큰이면', link(TOKEN.slice(0, 42))],
  ['⑦', '토큰에 쓸 수 없는 글자가 있으면', link(`${TOKEN.slice(0, 42)}.`)],
  ['⑧', '토큰이 비었으면', link('')],
]) {
  test(`AS-05 ${n} ${what} 서버를 부르지 않고 링크 안내를 보인다`, async (t) => {
    const s = await openUnlock(t, { hash });
    assert.match(s.shownText(), /이 링크는 더 쓸 수 없습니다|링크를 다시 열어 주세요/);
    assert.deepEqual([fields(s, TOTP).length, buttons(s, '잠금 풀기').length], [0, 0]);
    assert.deepEqual(s.server.calls, []);
    if (hash.startsWith('#token=')) assert.equal(s.window.location.hash, '');
  });
}

for (const [n, what, mode, code] of [['⑨', '인증 앱 코드가 다섯 자리면', TOTP, '12345'], ['⑩', '복구 코드가 짧으면', RECOVERY, 'ABCD-EFGH'], ['⑪', '코드를 비우면', TOTP, '']]) {
  test(`AS-05 ${n} ${what} 보내지 않고 까닭을 보인다(링크의 시도 횟수를 헛되이 쓰지 않는다)`, async (t) => {
    const s = await openUnlock(t);
    if (mode === RECOVERY) await press(s, '복구 코드로 풀기');
    await fill(s, mode, code);
    await press(s, '잠금 풀기');
    assert.match(alertsShown(s), /코드/);
    assert.deepEqual(sent(s), []);
  });
}

test('AS-05 ⑫ 같은 탭에 새 링크를 붙여 넣어도 토큰을 읽고 바로 지운 뒤 그 토큰으로 푼다', async (t) => {
  const s = await openUnlock(t, { hash: link(OTHER), answer: status(410, 'unlock-link-invalid') });
  await unlock(s);
  await says(s, DEAD);
  s.server.routes[UNLOCK] = status(204);
  await s.pasteHash(link(TOKEN));
  assert.equal(s.window.location.hash, '');
  await unlock(s);
  await says(s, '잠금을 풀었습니다');
  assert.equal((await bodyOf(sent(s)[1], 'AdminUnlockCreate')).unlockToken, TOKEN);
  leavesNoTrace(s, [TOKEN, OTHER]);
});

test('AS-05 ⑬ 답을 기다리는 동안 다시 눌러도 한 번만 보낸다', async (t) => {
  const answer = held(status(204));
  const s = await openUnlock(t, { answer });
  await fill(s, TOTP, '123456');
  const send = button(s, '잠금 풀기');
  await Promise.all([s.click(send), s.click(send)]);
  const input = fields(s, TOTP)[0];
  if (input && !isOff(input)) {
    input.focus();
    await s.key('Enter');
  }
  assert.equal(sent(s).length, 1);
  answer.release();
  await says(s, '잠금을 풀었습니다');
  assert.equal(sent(s).length, 1);
});

test('AS-06 ① 코드가 틀리면 칸 옆에 남은 횟수를 보이고 같은 링크로 다시 할 수 있다', async (t) => {
  const s = await openUnlock(t, { answer: wrong(2) });
  await unlock(s, '111111');
  const words = '코드가 맞지 않습니다. 이 링크로 2번 더 시도할 수 있습니다';
  await says(s, words);
  assert.ok(s.described(field(s, TOTP)).includes(words), '코드 칸이 오류 글을 가리키지 않는다');
  s.server.routes[UNLOCK] = wrong(1);
  await unlock(s, '222222');
  await says(s, '이 링크로 1번 더 시도할 수 있습니다');
  s.server.routes[UNLOCK] = status(204);
  await unlock(s);
  await says(s, '잠금을 풀었습니다');
  for (const call of sent(s)) assert.equal((await bodyOf(call, 'AdminUnlockCreate')).unlockToken, TOKEN);
  assert.equal(sent(s).length, 3);
});

for (const [n, what, answer] of [['②', '남은 횟수가 0이면', wrong(0)], ['③', '쓸 수 없는 링크(410)면', status(410, 'unlock-link-invalid')]]) {
  test(`AS-06 ${n} ${what} 더 넣게 하지 않고 다시 받는 길을 알린다`, async (t) => {
    const s = await openUnlock(t, { answer });
    await unlock(s);
    await says(s, DEAD);
    assert.ok(s.shownText().includes('로그인 화면에서 [해제 링크 다시 받기]를 누르세요'));
    assert.doesNotMatch(s.shownText(), /0번 더/);
    assert.equal(buttons(s, '잠금 풀기').length, 0);
    forgets(s, [TOKEN]);
    await goesToLogin(s, '로그인 화면으로');
  });
}

test('AS-06 ④ 보호 잠금(423)은 원인을 쓰지 않고 운영자의 재초대를 안내하며, 새 링크를 받으라고 하지 않는다', async (t) => {
  const s = await openUnlock(t, { answer: PROTECT });
  await unlock(s);
  await s.until(() => buttons(s, '잠금 풀기').length === 0, '더 넣지 못하는 화면');
  assert.match(s.shownText(), /운영자.*재초대/);
  assert.doesNotMatch(s.shownText(), /해제 링크 다시 받기|더 쓸 수 없습니다/);
  assert.equal(fields(s, TOTP).length, 0);
  assert.doesNotMatch(s.shownText(), /코드가 (맞지|틀)|\d+번|실패|비밀번호가 (맞지|틀)/);
  forgets(s, [TOKEN]);
});

for (const [n, what, answer] of [['⑤', '바쁨(429)', BUSY], ['⑥', '장애(503)', UNAVAILABLE], ['⑦', '500', status(500)], ['⑧', '연결 실패', offline]]) {
  test(`AS-06 ${n} ${what}이면 그 화면에 머물러 같은 링크로 다시 할 수 있다`, async (t) => {
    const s = await openUnlock(t, { answer });
    await unlock(s);
    await s.until(() => /다시 시도/.test(alertsShown(s)), `${what}의 글`);
    assert.doesNotMatch(s.shownText(), /코드가 맞지 않습니다|더 쓸 수 없습니다|번 더 시도/);
    s.server.routes[UNLOCK] = status(204);
    await unlock(s);
    await says(s, '잠금을 풀었습니다');
    assert.deepEqual(await bodyOf(sent(s).at(-1), 'AdminUnlockCreate'), { unlockToken: TOKEN, code: '123456' });
  });
}

test('AS-17 ① [ASVS v5.0.0-14.3.3] 잠금을 풀고 나면 링크 토큰과 코드가 화면의 메모리에서도 지워진다', async (t) => {
  const s = await openUnlock(t);
  assert.equal(s.remembers(TOKEN), true, '도우미가 화면이 든 토큰을 찾지 못한다');
  await unlock(s, '654321');
  await says(s, '잠금을 풀었습니다');
  forgets(s, [TOKEN, '654321']);
  leavesNoTrace(s, [TOKEN, '654321']);
});
