// SCR-064 초대·역할 변경·지정·세션 끊기를 실제로 누른다(SCR-064, ADR-0606). 재인증 뒤 이어지는 요청의 머리와, 다른 계정을 골랐을 때 남는 것을 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { done, held, nameOf, offline, ok, openConsolePage, serverOf, status, textOf } from '../../../shared/lib/test-render.mjs';
import { hideTab, showTab } from '../../../shared/lib/test-focus.mjs';
import { ACC1, ACC2, ACC3, APPROVAL, PROMOTER, SESSION1, account, accountDetail } from '../model/accounts.test.fakes.mjs';

const LIST = '/v1/ops/admin-accounts';
const REAUTH = '/v1/ops/auth/reauthentications';
const ONE = `${LIST}/${ACC1}`;
const page = (items) => ok({ items, nextCursor: null });
const NAMES = [[ACC1, '민호'], [ACC2, '수진'], [ACC3, '지우']];

/** 두 계정이 있는 화면. 재인증은 부를 때마다 새 토큰을 준다 */
async function openAccounts(t, routes = {}) {
  let tokens = 0;
  const server = serverOf({
    'GET /v1/ops/auth/sessions/me': ok({ adminAccountId: 'admin-1', role: 'commander', displayName: '하늘', designations: [] }),
    [`GET ${LIST}`]: page([account(), account({ adminAccountId: ACC2, displayName: '수진' })]),
    'GET /v1/ops/promoters': page([{ promoterId: PROMOTER, legalName: '(주)스텔라' }]),
    [`POST ${REAUTH}`]: () => ok({ next: 'DONE', reauthToken: `token-${(tokens += 1)}`, factors: ['password', 'totp', 'passkey'], expiresInSeconds: 300 })(),
    ...Object.fromEntries(
      NAMES.flatMap(([id, displayName]) => [
        [`GET ${LIST}/${id}`, ok(accountDetail({ adminAccountId: id, displayName }))],
        [`GET ${LIST}/${id}/permission-changes`, page([])],
      ]),
    ),
    ...routes,
  });
  const s = await openConsolePage(t, { server, module: 'pages/accounts/ui/ConnectedPage.tsx', name: 'ConnectedPage', url: '/accounts' });
  await s.until(() => s.text().includes('권한 이력') && !s.text().includes('불러오는 중'), '계정');
  /** 제목이 이 글인 대화상자. 없으면 undefined */
  const dialog = (title) => s.all((n) => ['dialog', 'alertdialog'].includes(n.getAttribute('role'))).find((n) => textOf(n).includes(title));
  const field = (root, label) => {
    const wrap = root.querySelectorAll('label').find((n) => textOf(n).startsWith(label));
    assert.ok(wrap, `[${label}] 칸이 없다`);
    return wrap.querySelector('input,textarea,select');
  };
  const press = async (root, label) => {
    const found = root.querySelectorAll('button').find((n) => nameOf(n) === label);
    assert.ok(found, `[${label}] 단추가 없다`);
    await s.click(found);
  };
  return Object.assign(s, {
    dialog,
    field,
    press,
    writes: (method, path) => server.calls.filter((c) => c.method === method && c.path === path),
    async reauth() {
      const box = dialog('권한을 바꾸기 전에 다시 인증합니다');
      assert.ok(box, '재인증을 묻지 않는다');
      await s.change(field(box, '비밀번호'), 'correct horse battery');
      await s.change(field(dialog('권한을 바꾸기 전에'), '인증 앱의 6자리 코드'), '123456');
      await press(dialog('권한을 바꾸기 전에'), '확인하고 계속');
    },
    /** 역할을 viewer로 바꾸는 칸을 채우고 보낸다(재인증 전까지) */
    async askRole(reason = '당직 교대') {
      await s.click(s.button('역할 바꾸기'));
      await s.change(field(dialog('바꿀 역할'), '바꿀 역할'), 'viewer');
      await s.change(field(dialog('바꿀 역할'), '바꾸는 사유'), reason);
      await press(dialog('바꿀 역할'), '역할 바꾸기');
    },
  });
}

test('SCR064 쓰기 ① 역할 변경은 대상을 적은 재인증 뒤 읽은 판과 그 토큰으로 한 번 보내고, 상세·목록을 다시 읽는다', async (t) => {
  const s = await openAccounts(t, { [`PUT ${ONE}/role`]: ok(account({ role: 'viewer', version: 4 })) });
  await s.askRole();
  assert.equal(s.writes('PUT', `${ONE}/role`).length, 0, '재인증 전에 보냈다');
  assert.ok(textOf(s.dialog('권한을 바꾸기 전에')).includes('민호의 역할 작업을 기록하기 전에'));
  await s.reauth();
  const [put, ...more] = s.writes('PUT', `${ONE}/role`);
  assert.equal(more.length, 0);
  assert.deepEqual([put.headers['if-match'], put.headers['x-reauth-token'], put.headers['idempotency-key']], ['"3"', 'token-1', undefined]);
  assert.deepEqual(JSON.parse(put.body), { role: 'viewer', reason: '당직 교대' });
  assert.equal(s.dialog('바꿀 역할'), undefined);
  assert.ok(s.text().includes('역할을 바꿨습니다. 그 계정의 모든 세션이 끝났습니다.'));
  assert.deepEqual([s.server.count('GET', ONE), s.server.count('GET', LIST)], [2, 2]);
});

test('SCR064 쓰기 ② 먼저 고친 계정(412)이면 쓰던 사유를 둔 채 까닭을 보이고, 다시 누르면 새로 읽은 판과 새 토큰을 싣는다', async (t) => {
  const versions = [3, 8, 9];
  const answers = [status(412, 'precondition-failed'), ok(account({ role: 'viewer', version: 9 }))];
  const s = await openAccounts(t, {
    [`GET ${ONE}`]: () => ok(accountDetail({ version: versions.shift() ?? 9 }))(),
    [`PUT ${ONE}/role`]: () => answers.shift()(),
  });
  await s.askRole();
  await s.reauth();
  assert.ok(textOf(s.dialog('바꿀 역할')).includes('다른 운영자가 먼저 고쳤습니다'));
  assert.equal(s.field(s.dialog('바꿀 역할'), '바꾸는 사유').value, '당직 교대');
  await s.press(s.dialog('바꿀 역할'), '역할 바꾸기');
  await s.reauth();
  assert.deepEqual(s.writes('PUT', `${ONE}/role`).map((c) => [c.headers['if-match'], c.headers['x-reauth-token']]), [['"3"', 'token-1'], ['"8"', 'token-2']]);
});

test('SCR064 쓰기 ③ 재인증을 닫으면 보내지 않고 대화상자에 알리며, 다시 열면 앞 글과 사유가 없다', async (t) => {
  const s = await openAccounts(t);
  await s.askRole();
  await s.press(s.dialog('권한을 바꾸기 전에'), '취소');
  assert.deepEqual(s.server.writes(), []);
  assert.ok(textOf(s.dialog('바꿀 역할')).includes('다시 인증하지 않아 취소했습니다'));
  await s.press(s.dialog('바꿀 역할'), '바꾸지 않고 닫기');
  await s.click(s.button('역할 바꾸기'));
  assert.ok(!textOf(s.dialog('바꿀 역할')).includes('취소했습니다'));
  assert.equal(s.field(s.dialog('바꿀 역할'), '바꾸는 사유').value, '');
});

test('SCR064 쓰기 ④ 승인으로 넘어간 역할 변경의 안내는 상세를 다시 읽어도 남고, 다른 계정을 고르면 사라진다', async (t) => {
  const s = await openAccounts(t, { [`PUT ${ONE}/role`]: done(202, { approvalId: APPROVAL }) });
  await s.askRole();
  await s.reauth();
  const NOTICE = 'commander 역할 변경은 다른 commander의 승인을 기다립니다.';
  assert.equal(s.server.count('GET', ONE), 2);
  assert.ok(s.text().includes(NOTICE));
  assert.ok(s.text().includes(`승인 업무로 넘겼습니다 (${APPROVAL})`));
  await s.click(s.button('수진'));
  assert.ok(!s.text().includes(NOTICE));
  await s.click(s.button('민호'));
  assert.ok(!s.text().includes(NOTICE));
});

test('SCR064 쓰기 ⑤ 초대는 재인증이 만료되면 새 토큰과 같은 멱등 키로 한 번 더 보내고, 초대한 계정을 그 탭에서 연다', async (t) => {
  const invited = account({ adminAccountId: ACC3, displayName: '지우', group: 'PARTNER', role: 'partner_admin', status: 'INVITED', promoterId: PROMOTER });
  const answers = [status(403, 'reauth-required'), done(201, invited)];
  const s = await openAccounts(t, { [`POST ${LIST}`]: () => answers.shift()(), [`GET ${LIST}/${ACC3}`]: ok(accountDetail(invited)) });
  s.server.routes[`GET ${LIST}`] = (req) => page(req.query.includes('group=PARTNER') ? [invited] : [account()])();
  await s.click(s.button('초대 보내기'));
  const box = () => s.dialog('관리 계정 초대');
  await s.change(s.field(box(), '업무 이메일'), 'jiwoo@stella.example');
  await s.change(s.field(box(), '표시 이름'), '지우');
  await s.change(s.field(box(), '역할'), 'partner_admin');
  await s.change(s.field(box(), '소속 파트너'), PROMOTER);
  await s.press(box(), '초대 링크 보내기');
  await s.reauth();
  await s.reauth();
  const posts = s.writes('POST', LIST);
  assert.deepEqual(posts.map((c) => c.headers['x-reauth-token']), ['token-1', 'token-2']);
  assert.ok(posts[0].headers['idempotency-key']);
  assert.equal(posts[0].headers['idempotency-key'], posts[1].headers['idempotency-key']);
  assert.equal(box(), undefined);
  assert.equal(s.button('파트너 계정').getAttribute('aria-selected'), 'true');
  assert.equal(s.button('지우').getAttribute('aria-current'), 'true');
  assert.equal(s.server.count('GET', `${LIST}/${ACC3}`), 1);
});

test('SCR064 쓰기 ⑥ 지정은 근거를 싣고, 거절되면 까닭을 보이고 계정을 다시 읽는다. 거두기도 재인증을 거친다', async (t) => {
  const PATH = `${ONE}/designations`;
  const s = await openAccounts(t, {
    [`GET ${ONE}`]: ok(accountDetail({ role: 'commander', designations: ['ACCESS_REVIEWER'] })),
    [`POST ${PATH}`]: status(409, 'designation-conflict'),
    [`DELETE ${PATH}/ACCESS_REVIEWER`]: status(204),
  });
  await s.click(s.button('지정 관리'));
  const box = () => s.dialog('지정 관리');
  await s.check(box().querySelectorAll('input')[0]);
  await s.change(s.field(box(), '지정 근거'), ' 지정 문서 2026-12 ');
  await s.press(box(), '지정하기');
  await s.reauth();
  assert.deepEqual(s.writes('POST', PATH).map((c) => [JSON.parse(c.body), c.headers['x-reauth-token']]), [[{ kind: 'FRAUD_INVESTIGATOR', basis: '지정 문서 2026-12' }, 'token-1']]);
  assert.ok(textOf(box()).includes('부정 거래 조사관과 가명정보 취급자는 함께 둘 수 없습니다'));
  assert.equal(s.server.count('GET', ONE), 2);
  await s.press(box(), '지정 거두기');
  assert.ok(/지정 거두기 작업을 기록하기 전에/.test(textOf(s.dialog('권한을 바꾸기 전에'))));
  await s.reauth();
  assert.equal(s.writes('DELETE', `${PATH}/ACCESS_REVIEWER`)[0].headers['x-reauth-token'], 'token-2');
  assert.equal(box(), undefined);
  assert.ok(s.text().includes('지정을 거두었습니다.'));
});

test('SCR064 쓰기 ⑦ 세션 끊기는 재인증 없이 고른 세션만 끊고, 가는 동안에는 다시 보내거나 닫지 못한다', async (t) => {
  const PATH = `${ONE}/sessions/${SESSION1}`;
  const answer = held(status(409, 'admin-account-state-conflict'));
  const s = await openAccounts(t, { [`DELETE ${PATH}`]: answer });
  await s.click(s.button('민호의 Chrome · Windows 세션 강제 종료'));
  const box = () => s.dialog('세션을 강제 종료할까요?');
  assert.ok(textOf(box()).includes('민호의 Chrome · Windows 세션을 끊습니다.'));
  await s.press(box(), '강제 종료');
  await s.press(box(), '끊는 중…');
  await s.key('Escape');
  assert.ok(box(), '보내는 중에 닫혔다');
  answer.release();
  await s.until(() => !box(), '닫힘');
  await s.settle();
  assert.deepEqual(s.server.writes(), [`DELETE ${PATH}`]);
  assert.equal(s.writes('DELETE', PATH)[0].headers['x-reauth-token'], undefined);
  assert.ok(s.text().includes('지금 계정 상태에서는 할 수 없습니다'));
  assert.equal(s.server.count('GET', ONE), 2);
});

// 나누기 전에는 열린 대화상자가 목록의 첫 계정으로 대상을 바꿔, 확인한 사람이 다른 계정에 보낼 수 있었다
test('SCR064 쓰기 ⑧ 재인증하는 사이 고른 계정이 목록에서 사라지면 대화상자를 닫고, 보낸 일의 실패는 알림으로 알린다', async (t) => {
  const s = await openAccounts(t, { [`PUT ${ONE}/role`]: status(409, 'last-partner-admin') });
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 60_000 });
  s.server.routes[`GET ${LIST}`] = page([account({ adminAccountId: ACC2, displayName: '수진' })]);
  await s.askRole();
  await hideTab(s);
  await showTab(s);
  await s.until(() => s.button('수진').getAttribute('aria-current') === 'true', '다음 계정');
  assert.equal(s.dialog('바꿀 역할'), undefined);
  await s.reauth();
  assert.deepEqual(s.server.writes(), [`POST ${REAUTH}`, `PUT ${ONE}/role`]);
  assert.ok(s.text().includes('파트너사의 마지막 관리자는 낮추거나 지울 수 없습니다'));
});

test('SCR064 쓰기 초대의 답을 듣지 못해 다시 보내면 같은 멱등 키를 써 초대가 두 번 가지 않는다', async (t) => {
  const s = await openAccounts(t, { [`POST ${LIST}`]: offline });
  await s.click(s.button('초대 보내기'));
  const box = () => s.dialog('관리 계정 초대');
  await s.change(s.field(box(), '업무 이메일'), 'new@peaket.example');
  await s.change(s.field(box(), '표시 이름'), '새 사람');
  const submit = async () => {
    await s.press(box(), '초대 링크 보내기');
    await s.reauth();
    await s.until(() => s.alerts() !== '' && !s.text().includes('보내는 중'), '실패');
  };
  await submit();
  await submit();
  const keys = s.writes('POST', LIST).map((c) => c.headers['idempotency-key']);
  assert.ok(keys.length >= 2);
  assert.equal(new Set(keys).size, 1);
});
