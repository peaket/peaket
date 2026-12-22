// 팀 계정(d5 §6.1 ⑨, SCR-020, FR-021, ADR-0519 결정 6). 계획 FEAT-partner-account-security-2026-12-23 AS-15·AS-16.
// 콘솔의 /settings/team을 실제로 연다. 서버 대역의 답은 partner-team-accounts.controller.ts의 꼴이다(이름이 없으면 빈 글, 접속한 적 없으면 lastLoginAt이 없다).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { held, ok, status, textOf } from '../../shared/lib/render.test.harness.mjs';
import { consoleServer, everyFrame, MEMBER, MOCK_WORDS, openConsole, SESSION, sessionOf } from '../../shared/lib/render.test.console.mjs';
import { alertsShown, button, buttons, contractOf, press, says, squash } from '../../shared/lib/render.test.auth.mjs';

process.env.TZ = 'America/New_York';

const PATH = '/v1/partner/team-accounts';
const TEAM = `GET ${PATH}`;
const DENIED = '파트너 관리자만 볼 수 있습니다';
const ME = { displayName: '한하늘', emailMasked: 'ha***@haeoreum.example', role: 'partner_admin', status: 'ACTIVE', locked: false, lastLoginAt: '2026-10-14T10:20:00.000Z' };
const account = (displayName, emailMasked, over = {}) => ({ displayName, emailMasked, role: 'partner_member', status: 'ACTIVE', locked: false, ...over });
const TICKET = account('매표 담당', 'ti***@haeoreum.example', { lastLoginAt: '2026-12-22T15:30:00.000Z', locked: true });
const INVITED = account('새 실무자', 'ne***@haeoreum.example', { status: 'INVITED' });
const EXPIRED = account('늦은 사람', 'la***@haeoreum.example', { status: 'INVITE_EXPIRED' });
const page = (items, nextCursor = null) => ok({ items, nextCursor });

const openTeam = (t, { answer = page([ME, TICKET]), session, search = '' } = {}) =>
  openConsole(t, { pathname: '/settings/team', search, module: '_pages/partner-settings/ui/TeamPage.tsx', server: consoleServer({ [TEAM]: answer, ...(session ? { [SESSION]: session } : {}) }) });
const asked = (s) => s.server.count('GET', PATH);
/** 그 이메일의 줄. 표와 카드 목록을 함께 그리면 둘 다다 */
function rowsOf(s, email) {
  const rows = s.shown((n) => (n.tag === 'tr' || n.tag === 'li') && textOf(n).includes(email)).map((n) => squash(textOf(n)));
  assert.ok(rows.length > 0, `${email}의 줄이 없다: ${s.shownText()}`);
  return rows;
}
const mine = (s) => s.shown((n) => (n.tag === 'tr' || n.tag === 'li') && textOf(n).includes('(나)'));

test('AS 준비: 대역의 답이 계약과 같다', async () => {
  (await contractOf('PartnerTeamAccountPage')).parse({ items: [ME, TICKET, INVITED, EXPIRED], nextCursor: 'bzI' });
});

test('AS-15 ① 서버의 계정마다 이름·가린 이메일·역할·상태·잠김·마지막 접속(KST)이 보이고, 시안 값은 한 번도 보이지 않는다', async (t) => {
  const s = await openTeam(t, { answer: page([ME, TICKET, INVITED, EXPIRED]) });
  await says(s, 'ti***@haeoreum.example');
  for (const [email, wanted, not] of [
    ['ha***@', ['한하늘', '파트너 관리자', '활성', '10/14(수) 19:20 KST'], /잠김|초대|접속한 적/],
    ['ti***@', ['매표 담당', '파트너 실무자', '잠김', '12/23(수) 00:30 KST'], /초대|접속한 적/],
    ['ne***@', ['새 실무자', '초대 대기', '접속한 적 없음'], /잠김|활성|만료/],
    ['la***@', ['늦은 사람', '초대 만료', '접속한 적 없음'], /잠김|활성|대기/],
  ]) {
    for (const row of rowsOf(s, email)) {
      for (const w of wanted) assert.ok(row.includes(w), `'${w}'가 없다: ${row}`);
      assert.doesNotMatch(row, not);
      assert.doesNotMatch(row, /ACTIVE|INVITE|partner_|undefined|null|Invalid|1970/);
    }
  }
  assert.ok(s.shownText().includes('계정 추가·삭제·역할 변경은 PEAKET 운영자에게 요청하세요'));
  assert.equal(buttons(s, /더 보기/).length, 0);
  assert.equal(asked(s), 1);
  for (const [i, frame] of everyFrame(s).entries()) for (const word of [...MOCK_WORDS, 'op***@', 'tk***@']) assert.ok(!frame.text.includes(word), `${i}번째 그림에 시안 값 '${word}'이(가) 보인다`);
});

test('AS-15 ② 다음 쪽이 있으면 [ 더 보기 ]가 커서를 그대로 보내 이어 붙이고, 두 번 눌러도 한 번만 부르며, 끝나면 사라진다', async (t) => {
  const s = await openTeam(t, { answer: page([ME, TICKET], 'bzI') });
  await says(s, 'ti***@haeoreum.example');
  const next = held(page([INVITED]));
  s.server.routes[TEAM] = next;
  const more = button(s, /더 보기/);
  await Promise.all([s.click(more), s.click(more)]);
  for (const b of buttons(s, /더 보기/)) await s.click(b);
  assert.equal(asked(s), 2);
  assert.equal(new URLSearchParams(s.server.calls.at(-1).query).get('cursor'), 'bzI');
  rowsOf(s, 'ti***@');
  next.release();
  await says(s, 'ne***@haeoreum.example');
  rowsOf(s, 'ha***@');
  assert.equal(buttons(s, /더 보기/).length, 0);
});

test('AS-15 ③ 더 읽기가 실패하면 읽은 줄을 두고 알리며, 다시 할 수 있다', async (t) => {
  const s = await openTeam(t, { answer: page([ME, TICKET], 'bzI') });
  await says(s, 'ti***@haeoreum.example');
  s.server.routes[TEAM] = status(500);
  await press(s, /더 보기/);
  await s.until(() => alertsShown(s) !== '', '실패 글');
  rowsOf(s, 'ti***@');
  s.server.routes[TEAM] = page([INVITED]);
  await press(s, /더 보기|다시/);
  await says(s, 'ne***@haeoreum.example');
  assert.equal(alertsShown(s), '');
});

test('AS-15 ④ (나)는 목록을 끝까지 읽었고 이름과 가린 이메일이 나와 같은 줄이 하나일 때 그 줄에만 붙는다', async (t) => {
  const s = await openTeam(t, { answer: page([TICKET, ME, account('한하늘', 'hb***@haeoreum.example'), account('다른 이름', 'ha***@haeoreum.example')]) });
  await s.until(() => mine(s).length > 0, '(나)');
  for (const row of mine(s)) assert.ok(textOf(row).includes('한하늘') && textOf(row).includes('ha***@'), textOf(row));
  assert.equal(mine(s).length, rowsOf(s, 'hb***@').length);
});

test('AS-15 ⑤ 다음 쪽이 남았으면 (나)를 붙이지 않고, 끝까지 읽은 뒤에 붙인다', async (t) => {
  const s = await openTeam(t, { answer: page([ME], 'bzE') });
  await says(s, 'ha***@haeoreum.example');
  await s.settle();
  assert.equal(mine(s).length, 0);
  s.server.routes[TEAM] = page([TICKET]);
  await press(s, /더 보기/);
  await s.until(() => mine(s).length > 0, '(나)');
});

for (const [n, what, items, session] of [
  ['⑥', '같은 줄이 둘이면(뒤쪽에 있어도)', [ME, TICKET, { ...ME, lastLoginAt: undefined }], undefined],
  ['⑦', '같은 줄이 없으면', [TICKET, { ...ME, displayName: '한하늘 (옛)' }], undefined],
  ['⑨', '내 표시 이름이 없으면(목록의 이름도 비었고 이메일이 같아도)', [{ ...ME, displayName: '' }, TICKET], ok(sessionOf({ displayName: null }))],
  ['⑧', '내가 누구인지 읽지 못했으면', [ME, TICKET], status(500)],
]) {
  test(`AS-15 ${n} ${what} 아무 줄에도 (나)를 붙이지 않는다`, async (t) => {
    const s = await openTeam(t, { answer: page(items), session });
    await says(s, 'ti***@haeoreum.example');
    await s.settle();
    assert.equal(mine(s).length, 0);
  });
}

test('AS-16 ① 실무자가 주소를 직접 열면 역할이 늦게 와도 목록을 부르지 않고 관리자만 볼 수 있다고 보인다', async (t) => {
  const session = held(ok(MEMBER));
  const s = await openTeam(t, { session });
  assert.equal(asked(s), 0, '역할을 알기 전에 목록을 불렀다');
  assert.ok(!s.shownText().includes(DENIED), '역할을 알기 전에 막았다');
  session.release();
  await says(s, DENIED);
  await s.settle();
  assert.equal(asked(s), 0);
  assert.equal(alertsShown(s), '');
});

for (const [n, type] of [['②', 'about:blank'], ['③', 'forbidden'], ['④', 'partner-admin-required']]) {
  test(`AS-16 ${n} 역할을 읽지 못해 불렀다가 역할 때문에 403(${type})을 받아도 같은 글이다`, async (t) => {
    const s = await openTeam(t, { session: status(500), answer: status(403, type) });
    await says(s, DENIED);
    assert.equal(asked(s), 1);
  });
}

test('AS-16 ⑤ 읽는 중·실패·0명은 서로 다르게 보이고, 실패는 다시 읽을 수 있다', async (t) => {
  const NONE = /계정이 (아직 )?없습니다|0명/;
  const first = held(status(500));
  const s = await openTeam(t, { answer: first });
  await says(s, /불러오는 중|읽는 중/, '읽는 중');
  assert.doesNotMatch(s.shownText(), NONE);
  assert.ok(!s.shownText().includes(DENIED));
  first.release();
  await s.until(() => alertsShown(s) !== '', '실패');
  assert.doesNotMatch(s.shownText(), /불러오는 중|읽는 중/);
  assert.doesNotMatch(s.shownText(), NONE);
  s.server.routes[TEAM] = page([]);
  await press(s, /다시/);
  await says(s, NONE, '0명');
  assert.equal(alertsShown(s), '');
  assert.doesNotMatch(s.shownText(), /불러오는 중|읽는 중/);
});

test('AS-16 ⑥ 관리자는 역할이 늦게 와도 목록을 본다. 이름이 같은 나의 값은 셸의 것과 같다', async (t) => {
  const session = held(ok(sessionOf()));
  const s = await openTeam(t, { session });
  session.release();
  await says(s, 'ti***@haeoreum.example');
  await s.until(() => mine(s).length > 0, '(나)');
  assert.equal(asked(s), 1);
});
