// SCR-020 판매자 정보 변경 요청 대화상자(LCH-170, F-07-9 T1, d5 §6.1 ⑧). 콘솔 레이아웃 아래에 실제 화면을 열어 누른다.
// 읽기의 횟수와 셸과의 공유는 ui/live/seller-queries.test.mjs가, 오류마다의 글은 model/seller-live.test.mjs가 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { done, held, isOff, offline, ok, status } from '../../shared/lib/render.test.harness.mjs';
import { alertsShown, bodyOf, button, dialog, dialogs, field, fields, fill, press, says } from '../../shared/lib/render.test.auth.mjs';
import { consoleServer, openConsole } from '../../shared/lib/render.test.console.mjs';

const CHANGE = 'POST /v1/partner/seller-profile/change-requests';
const PAYOUT = 'GET /v1/partner/payout-account';
const SEND = '변경을 요청합니다';
const CLOSE = '요청하지 않고 닫기';
const EVIDENCE = '근거 서류 참조';
const PENDING = { requestId: '7a1d0000-0000-4000-8000-000000000001', status: 'IN_REVIEW', fields: ['address'], requestedAt: '2026-12-25T00:00:00Z', identityReviewRequired: false };

async function openSeller(t, routes = {}) {
  const server = consoleServer({ [PAYOUT]: ok({ bankCode: '020', payoutAccountLast4: '1234', holderVerified: true, holdUntil: null, agencySyncPending: false, version: 1 }), ...routes });
  const s = await openConsole(t, { server, pathname: '/settings/seller', module: '_pages/partner-settings/ui/SellerPage.tsx' });
  await says(s, '서울 마포구');
  return s;
}
const sent = (s) => s.server.calls.filter((c) => `${c.method} ${c.path}` === CHANGE);
const pick = (s, name, on = true) => s.check(field(s, name, dialog(s)), on);

test('F-07-9 LCH-170 고른 항목만 새 값 칸이 열리고, 푼 항목은 적은 값까지 버려 본문에 싣지 않는다', async (t) => {
  const s = await openSeller(t, { [CHANGE]: done(202, PENDING) });
  await press(s, '변경 요청');
  await press(s, SEND);
  assert.match(alertsShown(s), /바꿀 항목과 새 값을 하나 이상 적어 주세요/);
  await pick(s, '주소');
  await pick(s, '전자우편');
  assert.equal(field(s, '주소 새 값 (필수)').getAttribute('placeholder'), '서울 마포구');
  assert.deepEqual(['주소', '전자우편'].map((x) => field(s, `${x} 새 값 (필수)`).getAttribute('type')), ['text', 'email']);
  await fill(s, '전자우편 새 값 (필수)', 'new@haeoreum.example');
  await pick(s, '전자우편', false);
  assert.equal(fields(s, '전자우편 새 값 (필수)').length, 0);
  await pick(s, '전자우편');
  assert.equal(field(s, '전자우편 새 값 (필수)').value, '');
  await pick(s, '전자우편', false);
  await press(s, SEND);
  assert.match(alertsShown(s), /주소의 새 값을 적어 주세요/);
  assert.equal(sent(s).length, 0);
  await fill(s, '주소 새 값 (필수)', ' 서울 성동구 ');
  await fill(s, EVIDENCE, ' 사업자등록증 2026-1234 ');
  await press(s, SEND);
  await says(s, '변경 요청을 접수했습니다');
  assert.equal(dialogs(s).length, 0);
  assert.deepEqual(await bodyOf(sent(s)[0], 'SellerChangeRequest'), { changes: [{ field: 'address', newValue: '서울 성동구' }], evidenceRef: '사업자등록증 2026-1234' });
});

test('F-07-9 LCH-170 형식 오류와 답을 잃은 때는 창을 두고 까닭을 보이며, 적은 값을 지우지 않아 그대로 다시 보낸다', async (t) => {
  const s = await openSeller(t, { [CHANGE]: status(422, 'invalid-body') });
  await press(s, '변경 요청');
  await pick(s, '전화');
  await fill(s, '전화 새 값 (필수)', '02-1111-2222');
  for (const [answer, words] of [[status(422, 'invalid-body'), /형식을 확인해 주세요/], [offline, /이미 접수됐을 수 있습니다/]]) {
    s.server.routes[CHANGE] = answer;
    await press(s, SEND);
    await s.until(() => words.test(alertsShown(s)), '실패 글');
    assert.equal(field(s, '전화 새 값 (필수)').value, '02-1111-2222');
  }
  const answer = held(done(202, PENDING));
  s.server.routes[CHANGE] = answer;
  const before = sent(s).length;
  await press(s, SEND);
  assert.equal(alertsShown(s), '', '다시 보내는 동안 앞 오류가 남았다');
  // 보내는 동안에는 칸과 버튼이 꺼지고 닫을 수 없다
  for (const n of [button(s, SEND), button(s, CLOSE), field(s, '전화 새 값 (필수)'), field(s, EVIDENCE)]) assert.ok(isOff(n));
  await press(s, CLOSE);
  assert.equal(dialogs(s).length, 1);
  answer.release();
  await says(s, '변경 요청을 접수했습니다');
  assert.equal(sent(s).length, before + 1);
});

test('F-07-9 LCH-170 같은 틱에 두 번 눌러도 변경 요청은 한 번만 나간다', async (t) => {
  const s = await openSeller(t, { [CHANGE]: done(202, PENDING) });
  await press(s, '변경 요청');
  await pick(s, '주소');
  await fill(s, '주소 새 값 (필수)', '서울 성동구');
  const send = button(s, SEND);
  await Promise.all([s.click(send), s.click(send)]);
  await says(s, '변경 요청을 접수했습니다');
  assert.equal(sent(s).length, 1);
});

for (const [what, answer] of [['연결이 끊겨', offline], ['500으로', status(500)]]) {
  test(`F-07-9 LCH-170 ${what} 답을 잃으면 판매자 정보를 다시 읽고, 같은 내용은 앞의 멱등 키로, 고친 내용은 새 키로 보낸다`, async (t) => {
    const s = await openSeller(t, { [CHANGE]: answer });
    const reads = () => s.server.count('GET', '/v1/partner/seller-profile');
    const lastKey = () => sent(s).at(-1).headers['idempotency-key'];
    await press(s, '변경 요청');
    await pick(s, '주소');
    await fill(s, '주소 새 값 (필수)', '서울 성동구');
    await press(s, SEND);
    await s.until(() => /이미 접수됐을 수 있습니다/.test(alertsShown(s)), '답을 잃은 글');
    await s.until(() => reads() === 2, '다시 읽기');
    assert.equal(field(s, '주소 새 값 (필수)').value, '서울 성동구');
    const first = lastKey();
    assert.match(first, /^[0-9a-f-]{36}$/);
    await fill(s, '주소 새 값 (필수)', '서울 중구');
    await press(s, SEND);
    await s.until(() => reads() === 3, '다시 읽기');
    const second = lastKey();
    assert.notEqual(second, first);
    s.server.routes[CHANGE] = done(202, PENDING);
    await press(s, SEND);
    await says(s, '변경 요청을 접수했습니다');
    assert.equal(lastKey(), second);
  });
}

test('F-07-9 LCH-170 답을 잃고 다시 읽는 중에 다시 보내 접수되면, 늦게 온 옛 판매자 정보가 검토 중 표시를 지우지 않는다', async (t) => {
  const s = await openSeller(t, { [CHANGE]: status(500) });
  const SELLER = 'GET /v1/partner/seller-profile';
  const stale = held(s.server.routes[SELLER]);
  s.server.routes[SELLER] = stale;
  await press(s, '변경 요청');
  await pick(s, '주소');
  await fill(s, '주소 새 값 (필수)', '서울 성동구');
  await press(s, SEND);
  await s.until(() => /이미 접수됐을 수 있습니다/.test(alertsShown(s)), '답을 잃은 글');
  s.server.routes[CHANGE] = done(202, PENDING);
  await press(s, SEND);
  await says(s, '검토 중 · 12/25 요청');
  assert.equal(s.server.count('GET', '/v1/partner/seller-profile'), 2);
  stale.release();
  await s.settle();
  assert.match(s.shownText(), /검토 중 · 12\/25 요청/);
});

test('F-07-9 LCH-170 닫았다 다시 열면 빈 칸이고, 서버가 역할로 거절하면(403) 닫고 [변경 요청]을 끈다', async (t) => {
  const s = await openSeller(t, { [CHANGE]: status(403, 'partner-admin-required') });
  await press(s, '변경 요청');
  await pick(s, '주소');
  await fill(s, '주소 새 값 (필수)', '서울 성동구');
  await fill(s, EVIDENCE, '사업자등록증');
  await press(s, CLOSE);
  await press(s, '변경 요청');
  assert.equal(fields(s, '주소 새 값 (필수)').length, 0);
  assert.equal(field(s, EVIDENCE).value, '');
  await pick(s, '주소');
  await fill(s, '주소 새 값 (필수)', '서울 성동구');
  await press(s, SEND);
  await s.until(() => isOff(button(s, '변경 요청')), '버튼이 꺼짐');
  assert.equal(dialogs(s).length, 0);
  assert.match(alertsShown(s), /변경 요청은 파트너 관리자만 할 수 있습니다/);
});
