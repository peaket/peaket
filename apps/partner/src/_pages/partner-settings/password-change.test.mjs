// 내 계정의 비밀번호 바꾸기(d5 §6.1 ⑦·'비밀번호 거절', SCR-020, FR-021, auth-controls §3.5·§4.3, ADR-0519 결정 2·3).
// 계획 FEAT-partner-account-security-2026-12-23 AS-11과 같은 폼의 AS-03·AS-04·AS-17. 콘솔의 '내 계정'을 실제로 열어 누른다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ok, status } from '../../shared/lib/render.test.harness.mjs';
import { consoleServer, openConsole } from '../../shared/lib/render.test.console.mjs';
import { AGAIN_FIELD, CHANGE, changeFormTests, changes, CURRENT, CURRENT_FIELD, dialog, dialogs, everSaid, field, fillChange, forgets, NEW, NEW_FIELD, press, rejected, says, sendChange } from '../../shared/lib/render.test.auth.mjs';

const DEVICES = 'GET /v1/partner/auth/sessions';
const DONE = '이 계정의 다른 로그인은 모두 끝났습니다';
const device = (sessionId, current) => ({ sessionId, deviceName: current ? 'Chrome · Windows' : 'Safari · iPad', lastActiveAt: '2026-12-22T02:00:00.000Z', current, otherSessions: 0 });

async function openChange(t, routes = {}) {
  const s = await openConsole(t, { server: consoleServer(routes) });
  await says(s, '남은 코드 9개');
  await press(s, '비밀번호 바꾸기');
  return { s, box: () => dialog(s) };
}

test('AS-11 ① [ 비밀번호 바꾸기 ]가 재인증 없이 폼을 대화상자로 연다. 다음 기능에서 다룬다는 글은 없다', async (t) => {
  const s = await openConsole(t, { server: consoleServer() });
  await says(s, '남은 코드 9개');
  assert.doesNotMatch(s.shownText(), /다음 기능에서 다룹니다/);
  assert.equal(dialogs(s).length, 0);
  await press(s, '비밀번호 바꾸기');
  for (const name of [CURRENT_FIELD, NEW_FIELD, AGAIN_FIELD]) field(s, name, dialog(s));
  assert.deepEqual(s.server.writes(), []);
});

test('AS-11 ② 바꾸면 대화상자가 닫히고 다른 로그인이 끝났음을 알리며, 로그인 기기 목록을 다시 읽는다', async (t) => {
  let ended = false;
  const { s, box } = await openChange(t, {
    [DEVICES]: () => ok({ items: ended ? [device('a', true)] : [device('a', true), device('b', false)] })(),
    [CHANGE]: () => ((ended = true), status(204)()),
  });
  await says(s, 'Safari · iPad');
  await fillChange(s, box);
  await sendChange(s, box);
  await s.until(() => everSaid(s, DONE), `"${DONE}"`);
  await s.until(() => dialogs(s).length === 0 && !s.shownText().includes('Safari · iPad') && s.shownText().includes('Chrome · Windows'), '다시 읽은 기기 목록');
  assert.deepEqual(s.server.writes(), [CHANGE]);
  assert.deepEqual(s.moves, []);
});

test('AS-11 ③ AS-17 닫으면 적은 비밀번호를 버리고, 다시 열면 빈 칸과 오류 없는 폼이다', async (t) => {
  const { s, box } = await openChange(t, { [CHANGE]: rejected('COMMON', '너무 흔한 비밀번호입니다') });
  await fillChange(s, box);
  await sendChange(s, box);
  await says(s, '너무 흔한 비밀번호입니다');
  await press(s, /^(닫기|취소)$/, box());
  assert.equal(dialogs(s).length, 0);
  forgets(s, [CURRENT, NEW]);
  await press(s, '비밀번호 바꾸기');
  for (const name of [CURRENT_FIELD, NEW_FIELD, AGAIN_FIELD]) assert.equal(field(s, name, box()).value, '');
  assert.ok(!s.shownText().includes('너무 흔한 비밀번호입니다'));
  assert.equal(changes(s).length, 1);
});

changeFormTests('AS-03 AS-11', '내 계정', {
  open: openChange,
  sees: (s) => s.until(() => dialogs(s).length === 0 && everSaid(s, DONE), '바꾼 뒤의 내 계정'),
});
