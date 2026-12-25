// 판매자 정보를 셸(회사 이름)과 화면이 한 캐시로 읽는지 본다(FE-T50 ㉕~㉙, docs/frontend.md §3.1.1, ADR-0600, F-07-9 LCH-170).
// 콘솔 레이아웃 아래에 실제 화면을 열고, 요청은 서버 대역이 받은 것을 센다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { done, ok, status } from '../../../../shared/lib/render.test.harness.mjs';
import { consoleServer, LOGOUT, logoutButtons, openAccountMenu, openConsole, SELLER, sellerOf } from '../../../../shared/lib/render.test.console.mjs';

const PROFILE_PATH = '/v1/partner/seller-profile';
const PAYOUT_PATH = '/v1/partner/payout-account';
const PAYOUT = `GET ${PAYOUT_PATH}`;
const CHANGE_PATH = '/v1/partner/seller-profile/change-requests';
const payout = ok({ bankCode: '020', payoutAccountLast4: '1234', holderVerified: true, holdUntil: null, agencySyncPending: false, version: 1 });
const PENDING = { requestId: '7a1d0000-0000-4000-8000-000000000001', status: 'PENDING', fields: ['address'], requestedAt: '2026-12-25T00:00:00Z' };

const openSeller = (t, routes = {}) =>
  openConsole(t, { server: consoleServer({ [PAYOUT]: payout, ...routes }), pathname: '/settings/seller', module: '_pages/partner-settings/ui/SellerPage.tsx' });
const loaded = (s) => s.until(() => s.text().includes('서울 마포구'), '판매자 정보');

async function requestChange(s) {
  await s.click(s.button('변경 요청'));
  const [address] = s.all((n) => n.getAttribute('id') === 'sr-live-c3');
  await s.check(address);
  const [value] = s.all((n) => (n.getAttribute('id') ?? '').startsWith('sr-live-v-'));
  await s.change(value, '서울 성동구');
  await s.click(s.button('변경을 요청합니다'));
}

test('FE-T50 ㉕ LCH-170 셸과 판매자 정보 화면이 함께 읽어도 판매자 정보 요청은 1번이다(전에는 2번)', async (t) => {
  const s = await openSeller(t);
  await loaded(s);
  assert.equal(s.server.count('GET', PROFILE_PATH), 1);
  assert.equal(s.server.count('GET', PAYOUT_PATH), 1);
});

test('FE-T50 ㉖-1 LCH-170 정산 계좌를 읽지 못해도 판매자 정보는 그린다', async (t) => {
  await loaded(await openSeller(t, { [PAYOUT]: status(500) }));
});

test('FE-T50 ㉖-2 LCH-170 판매자 정보를 읽지 못하면 다시 불러올 수 있다', async (t) => {
  const s = await openSeller(t, { [SELLER]: status(500) });
  await s.until(() => s.buttons(/다시 불러오기|다시 시도/).length > 0, '실패 글');
  s.server.routes[SELLER] = ok(sellerOf());
  await s.click(s.buttons(/다시 불러오기|다시 시도/).at(-1));
  await loaded(s);
});

test('FE-T50 ㉗ LCH-170 변경 요청이 받아들여지면 다시 묻지 않고 서버의 답으로 검토 중을 보인다', async (t) => {
  const s = await openSeller(t, { [`POST ${CHANGE_PATH}`]: done(202, PENDING) });
  await loaded(s);
  await requestChange(s);
  await s.until(() => s.text().includes('검토 중'), '검토 중 표시');
  assert.equal(s.server.count('POST', CHANGE_PATH), 1);
  assert.equal(s.server.count('GET', PROFILE_PATH), 1);
});

test('FE-T50 ㉘ LCH-170 다른 사람이 먼저 요청했으면(409) 한 번 다시 읽어 셸과 화면이 함께 새 값을 그린다', async (t) => {
  const s = await openSeller(t, { [`POST ${CHANGE_PATH}`]: status(409, 'seller-change-pending') });
  await loaded(s);
  s.server.routes[SELLER] = ok({ ...sellerOf('해오름공연'), pendingChange: PENDING });
  await requestChange(s);
  await s.until(() => s.text().includes('해오름공연'), '새 값');
  assert.equal(s.server.count('GET', PROFILE_PATH), 2);
  await openAccountMenu(s);
  assert.ok(!s.text().includes('해오름컴퍼니'), '셸에 앞 이름이 남았다');
});

test('FE-T50 ㉙ 다른 탭이 로그아웃하면 받아 둔 값을 버리고 새로 묻고, 이 탭이 로그아웃하면 떠나는 사이 다시 묻지 않는다', async (t) => {
  const s = await openSeller(t, { [LOGOUT]: status(204) });
  await loaded(s);
  const otherTab = new BroadcastChannel('peaket.session');
  t.after(() => otherTab.close());
  const heard = [];
  otherTab.onmessage = (e) => heard.push(e.data);

  // 부품의 상태에 든 앞 사람의 것(쓰던 요청)도 함께 사라져야 한다
  await s.click(s.button('변경 요청'));
  const [evidence] = s.all((n) => n.getAttribute('id') === 'sr-live-ref');
  await s.change(evidence, '앞 사람의 근거 서류');
  assert.ok(s.remembers('앞 사람의 근거 서류'));

  s.server.routes[SELLER] = ok(sellerOf('다른회사'));
  otherTab.postMessage('logout');
  await s.until(() => s.text().includes('다른회사'), '새 값');
  assert.ok(!s.remembers('앞 사람의 근거 서류'), '앞 사람이 쓰던 글이 남았다');
  assert.ok(!s.text().includes('해오름컴퍼니'), '앞 사람의 회사가 남았다');
  assert.equal(s.server.count('GET', PROFILE_PATH), 2);

  await openAccountMenu(s);
  await s.click(logoutButtons(s)[0]);
  await s.until(() => s.moves.length > 0 && heard.includes('logout'), '로그인 화면으로 가고 다른 탭에 알리기');
  assert.deepEqual(s.moves, ['/login']);
  assert.equal(s.server.count('GET', PROFILE_PATH), 2);
});
