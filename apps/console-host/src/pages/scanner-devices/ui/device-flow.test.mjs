// SCR-053 스캐너 기기 화면의 눌러 보는 시험(FR-065, d5 §7.11, ADR-0606). 진짜 연결 화면을 열고 서버 대역이 받은 요청과 보이는 글을 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { done, flat, held, isOff, nameOf, ok, openConsolePage, serverOf, status, textOf } from '../../../shared/lib/test-render.mjs';

globalThis.__SCANNER_ORIGIN__ = 'https://scanner.test';

const DEVICES = '/v1/ops/scanner-devices';
const PROMOTERS = '/v1/ops/promoters';
const NOW = Date.parse('2026-12-27T03:00:00.000Z');
const TOAST_MS = 5_000;
const device = (deviceId, over = {}) => ({ deviceId, name: `기기 ${deviceId}`, promoterId: 'p-1', status: 'ACTIVE', credentialType: 'DEVICE_KEY', lastSeenAt: '2026-12-27T02:59:51.000Z', ...over });
const codeOf = (enrollmentCode) => ({ enrollmentCode, enrollmentCodeExpiresAt: '2026-12-27T03:10:00.000Z' });

const deviceServer = (routes = {}) =>
  serverOf({
    [`GET ${DEVICES}`]: ok({ items: [device('A'), device('B', { promoterId: 'p-2' })], nextCursor: null }),
    [`GET ${PROMOTERS}`]: ok({ items: [{ promoterId: 'p-1', legalName: '하늘기획' }, { promoterId: 'p-2', legalName: '바다공연' }], nextCursor: null }),
    ...routes,
  });

async function openDevices(t, server, role = 'operator', wide = true) {
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: NOW });
  const { useHostStore } = await import('../../../features/preview-host/model/host.ts');
  useHostStore.setState({ session: { name: '민호', initial: '민', email: '', role, designations: [] } });
  t.after(() => useHostStore.setState({ session: null }));
  const s = await openConsolePage(t, { server, module: 'pages/scanner-devices/ui/ConnectedPage.tsx', name: 'ConnectedPage', url: '/scanner-devices', wide });
  await s.until(() => !s.text().includes('불러오는 중'), '읽기');
  await s.settle();
  return s;
}
const byRole = (s, role) => s.all((n) => n.getAttribute('role') === role)[0];
const inside = (box, name) => flat(box).find((n) => n.tag === 'button' && nameOf(n) === name);
const input = (box, tag) => flat(box).find((n) => n.tag === tag);
const detail = (s) => textOf(s.all((n) => n.getAttribute('aria-labelledby') === 'h-detail')[0]);
const toast = (s) => s.all((n) => n.props.className === 'toast').map(textOf).join('');
const sent = (s) => s.server.calls.filter((c) => c.method === 'POST').map((c) => [c.path, c.body ? JSON.parse(c.body) : null]);
async function fillRegister(s, name, promoterId) {
  await s.change(input(byRole(s, 'dialog'), 'input'), name);
  await s.change(input(byRole(s, 'dialog'), 'select'), promoterId);
}

test('SCR053_ 등록하면 새 기기를 골라 등록 코드와 QR을 보이고, 목록을 다시 읽으며, 다음 등록은 빈 칸으로 연다', async (t) => {
  const s = await openDevices(t, deviceServer());
  s.server.routes[`POST ${DEVICES}`] = () => {
    s.server.routes[`GET ${DEVICES}`] = ok({ items: [device('A'), device('C')], nextCursor: null });
    return done(201, { ...device('C'), ...codeOf('BCDF-GHJK-LMNP') })();
  };
  await s.click(s.button('기기 등록하기'));
  assert.ok(isOff(inside(byRole(s, 'dialog'), '등록')), '빈 채로는 보내지 못한다');
  await fillRegister(s, '  남문-01  ', 'p-1');
  await s.click(inside(byRole(s, 'dialog'), '등록'));
  await s.until(() => detail(s).includes('BCDF-GHJK-LMNP'), '등록 코드');
  await s.until(() => s.all((n) => n.tag === 'img').length === 1, 'QR');
  assert.ok(detail(s).startsWith('기기 상세기기 C') && detail(s).includes('10분 동안 한 번'));
  assert.deepEqual(sent(s), [[DEVICES, { name: '남문-01', promoterId: 'p-1' }]]);
  assert.equal(s.server.count('GET', DEVICES), 2);
  assert.match(toast(s), /기기를 등록했습니다/);
  t.mock.timers.tick(TOAST_MS);
  await s.settle();
  assert.equal(toast(s), '');
  await s.click(s.button('기기 등록하기'));
  assert.deepEqual([input(byRole(s, 'dialog'), 'input').value, input(byRole(s, 'dialog'), 'select').value], ['', '']);
});

test('SCR053_ 등록이 거절되면 창과 쓴 값이 남고, 닫았다 열어도 남으며, 보내는 동안 다시 눌러도 한 번만 보낸다', async (t) => {
  const denied = held(status(403, 'forbidden'));
  const s = await openDevices(t, deviceServer({ [`POST ${DEVICES}`]: denied }));
  await s.click(s.button('기기 등록하기'));
  await fillRegister(s, '남문-01', 'p-2');
  await s.click(inside(byRole(s, 'dialog'), '등록'));
  await s.click(inside(byRole(s, 'dialog'), '등록 중…'));
  assert.ok(isOff(s.button('등록 코드 만들기')) && isOff(s.button('즉시 폐기')), '보내는 동안 다른 쓰기도 잠근다');
  denied.release();
  await s.until(() => textOf(byRole(s, 'dialog')).includes('권한이 없습니다'), '창 안의 까닭');
  await s.click(inside(byRole(s, 'dialog'), '닫기'));
  await s.click(s.button('기기 등록하기'));
  assert.deepEqual([input(byRole(s, 'dialog'), 'input').value, input(byRole(s, 'dialog'), 'select').value], ['남문-01', 'p-2']);
  assert.equal(sent(s).length, 1);
});

test('SCR053_ 등록 코드는 그 기기에만 보이고, 옮겨 간 기기에는 앞 기기의 늦은 코드가 나오지 않는다', async (t) => {
  const slow = held(done(201, codeOf('BCDF-GHJK-LMNP')));
  const s = await openDevices(t, deviceServer({ [`POST ${DEVICES}/A/enrollment-code`]: slow }));
  await s.click(s.button('등록 코드 만들기'));
  await s.click(s.button('기기 B'));
  slow.release();
  await s.settle();
  assert.ok(detail(s).includes('기기 B') && !s.text().includes('BCDF-GHJK-LMNP'));
  await s.click(s.button('기기 A'));
  assert.ok(!s.text().includes('BCDF-GHJK-LMNP'), '기기를 고르면 코드를 지운다');
});

test('SCR053_ 새 코드를 만들면 앞 코드를 바꾸고, 복사하지 못하면 코드를 글로 알리며, 만들지 못하면 앞 코드를 둔다', async (t) => {
  const codes = ['BCDF-GHJK-LMNP', 'QRST-VWXZ-BCDF'];
  const s = await openDevices(t, deviceServer({ [`POST ${DEVICES}/A/enrollment-code`]: () => done(201, codeOf(codes.shift()))() }));
  await s.click(s.button('등록 코드 만들기'));
  await s.click(s.button('새 코드 만들기'));
  assert.ok(detail(s).includes('QRST-VWXZ-BCDF') && !detail(s).includes('BCDF-GHJK-LMNP'));
  await s.click(s.button('코드 복사'));
  assert.equal(toast(s), '등록 코드를 직접 입력해 주세요: QRST-VWXZ-BCDF');
  s.server.routes[`POST ${DEVICES}/A/enrollment-code`] = status(409, 'scanner-device-inactive');
  await s.click(s.button('새 코드 만들기'));
  assert.match(s.alerts(), /이미 폐기했거나 퇴역한 기기입니다/);
  assert.ok(detail(s).includes('QRST-VWXZ-BCDF'));
});

test('SCR053_ 폐기는 사유가 있어야 보내고, 거절되면 창과 사유가 남으며, 되면 창·코드를 지우고 목록을 다시 읽는다', async (t) => {
  const path = `${DEVICES}/A/revocation`;
  const s = await openDevices(t, deviceServer({ [`POST ${DEVICES}/A/enrollment-code`]: done(201, codeOf('BCDF-GHJK-LMNP')), [`POST ${path}`]: status(403, 'forbidden') }));
  await s.click(s.button('등록 코드 만들기'));
  await s.click(s.button('즉시 폐기'));
  const box = () => byRole(s, 'alertdialog');
  await s.change(input(box(), 'textarea'), '   ');
  assert.ok(isOff(inside(box(), '폐기합니다')));
  await s.change(input(box(), 'textarea'), ' 분실 ');
  await s.click(inside(box(), '폐기합니다'));
  assert.match(textOf(box()), /권한이 없습니다/);
  assert.equal(input(box(), 'textarea').value, ' 분실 ');
  s.server.routes[`POST ${path}`] = () => {
    s.server.routes[`GET ${DEVICES}`] = ok({ items: [device('A', { status: 'REVOKED' }), device('B')], nextCursor: null });
    return ok(device('A', { status: 'REVOKED' }))();
  };
  await s.click(inside(box(), '폐기합니다'));
  await s.until(() => detail(s).includes('폐기됨'), '다시 읽기');
  assert.equal(box(), undefined);
  assert.ok(!s.text().includes('BCDF-GHJK-LMNP') && s.buttons('즉시 폐기').length === 0 && s.buttons('등록 코드 만들기').length === 0);
  assert.ok(detail(s).includes('이 기기의 세션이 끝났습니다'));
  assert.deepEqual(sent(s).slice(1), Array(2).fill([path, { reason: '분실' }]));
});

test('O-T60 ③ SCR053_ 폐기한 기기는 되찾은 뒤 같은 기기로 다시 등록할 코드를 만든다', async (t) => {
  const recovering = await openDevices(t, deviceServer({
    [`GET ${DEVICES}`]: ok({ items: [device('A', { status: 'REVOKED' })], nextCursor: null }),
    [`POST ${DEVICES}/A/enrollment-code`]: done(201, codeOf('BCDF-GHJK-LMNP')),
  }));
  await recovering.click(recovering.button('되찾은 기기 다시 등록하기'));
  assert.ok(detail(recovering).includes('BCDF-GHJK-LMNP'));
});

test('O-T60 ③ SCR053_ 퇴역한 기기에는 등록 코드 단추가 없다', async (t) => {
  const retired = await openDevices(t, deviceServer({ [`GET ${DEVICES}`]: ok({ items: [device('A', { status: 'RETIRED' })], nextCursor: null }) }));
  assert.equal(retired.buttons('되찾은 기기 다시 등록하기').length, 0);
});

test('SCR053_ 폐기 창은 사유 칸에 초점을 두고, Esc로 닫으면 아무것도 보내지 않고 연 단추로 초점이 돌아간다', async (t) => {
  const s = await openDevices(t, deviceServer());
  await s.click(s.button('즉시 폐기'));
  assert.ok(byRole(s, 'alertdialog').contains(s.focused()));
  await s.key('Escape');
  assert.equal(byRole(s, 'alertdialog'), undefined);
  assert.equal(nameOf(s.focused()), '즉시 폐기');
  assert.deepEqual(sent(s), []);
});

test('SCR053_ viewer는 목록과 상세만 보고, 쓰기 단추 대신 누가 하는지를 본다', async (t) => {
  const s = await openDevices(t, deviceServer(), 'viewer');
  assert.ok(detail(s).includes('하늘기획'));
  for (const name of ['기기 등록하기', '등록 코드 만들기', '즉시 폐기']) assert.equal(s.buttons(name).length, 0, name);
  assert.ok(detail(s).includes('운영자 이상이 합니다'));
});

test('SCR053_ 파트너와 상태로 거르면 표와 대수가 함께 준다', async (t) => {
  const s = await openDevices(t, deviceServer());
  const names = () => s.all((n) => n.tag === 'tbody').flatMap((b) => b.children.map((tr) => textOf(tr.children[0])));
  await s.change(s.all((n) => n.id === 'f-pt')[0], 'p-2');
  assert.deepEqual(names(), ['기기 B']);
  await s.change(s.all((n) => n.id === 'f-st')[0], 'REVOKED');
  assert.deepEqual(names(), []);
  assert.ok(s.text().includes('기기 0대'));
});

test('SCR053_ 파트너 목록만 못 읽어도 기기는 보이고, 기기 목록을 못 읽으면 0대라고 하지 않고 다시 불러오게 한다', async (t) => {
  const s = await openDevices(t, deviceServer({ [`GET ${PROMOTERS}`]: status(403, 'forbidden'), [`GET ${DEVICES}`]: status(403, 'forbidden') }));
  assert.ok(s.text().includes('파트너 목록 없음') && !s.text().includes('0대'));
  assert.ok(s.alerts().includes('기기 목록을 불러오지 못했습니다'));
  s.server.routes[`GET ${DEVICES}`] = ok({ items: [device('A')], nextCursor: null });
  await s.click(s.button('다시 불러오기'));
  await s.until(() => detail(s).includes('파트너 p-1'), '다시 읽기');
});

test('SCR053_ 한 기기의 폐기 창에 쓴 사유가 다른 기기의 폐기 창에 남지 않는다', async (t) => {
  const s = await openDevices(t, deviceServer());
  await s.click(s.button('즉시 폐기'));
  await s.change(input(byRole(s, 'alertdialog'), 'textarea'), 'A 분실');
  await s.key('Escape');
  await s.click(s.button('기기 B'));
  await s.click(s.button('즉시 폐기'));
  assert.equal(input(byRole(s, 'alertdialog'), 'textarea').value, '');
});

test('SCR053_ 등록의 답을 기다리는 동안 창을 닫지 못해, 늦은 답이 새로 쓰던 등록을 지우지 않는다', async (t) => {
  const answer = held(done(201, device('C')));
  const s = await openDevices(t, deviceServer({ [`POST ${DEVICES}`]: answer }));
  await s.click(s.button('기기 등록하기'));
  await fillRegister(s, '남문-01', 'p-1');
  await s.click(inside(byRole(s, 'dialog'), '등록'));
  await s.key('Escape');
  assert.ok(byRole(s, 'dialog'));
  assert.ok(isOff(inside(byRole(s, 'dialog'), '닫기')));
  answer.release();
  await s.until(() => !byRole(s, 'dialog'), '등록');
});

test('SCR053_ 등록의 답을 듣지 못하면 하지 못했다고 적지 않고 목록을 다시 읽는다', async (t) => {
  const s = await openDevices(t, deviceServer({ [`POST ${DEVICES}`]: status(502) }));
  await s.click(s.button('기기 등록하기'));
  await fillRegister(s, '남문-01', 'p-1');
  await s.click(inside(byRole(s, 'dialog'), '등록'));
  await s.until(() => s.server.count('GET', DEVICES) === 2, '다시 읽기');
  await s.until(() => textOf(byRole(s, 'dialog')).includes('처리되었는지 알 수 없습니다'), '창 안의 안내');
});

test('SCR053_ 거르기에 맞는 기기가 없으면 등록된 기기가 없다고 적지 않는다', async (t) => {
  const s = await openDevices(t, deviceServer());
  await s.change(s.all((n) => n.id === 'f-st')[0], 'REVOKED');
  // 만들 길이 없는 상태는 거르기에 없다
  assert.deepEqual(s.all((n) => n.tag === 'option' && n.parent?.id === 'f-st').map(textOf).includes('퇴역'), false);
  assert.ok(s.text().includes('조건에 맞는 기기가 없습니다'));
  assert.ok(!s.text().includes('등록된 기기가 없습니다'));
});

test('SCR053_ 휴대폰은 조회와 즉시 폐기만 하고, 기기 등록과 등록 코드는 큰 화면으로 안내한다', async (t) => {
  const s = await openDevices(t, deviceServer(), 'operator', false);
  for (const name of ['기기 등록하기', '등록 코드 만들기']) assert.equal(s.buttons(name).length, 0, name);
  assert.ok(s.text().includes('이 작업은 태블릿이나 데스크톱에서 합니다'));
  assert.equal(isOff(s.button('즉시 폐기')), false);
});

test('SCR053_ 100대가 넘으면 이어 받고, 다 받기 전에는 불러온 기기 안에서만 거른다고 알린다', async (t) => {
  const s = await openDevices(t, deviceServer({ [`GET ${DEVICES}`]: (req) => ok(req.query.includes('cursor=c1') ? { items: [device('C')] } : { items: [device('A')], nextCursor: 'c1' })(req) }));
  assert.ok(s.text().includes('기기 1대 이상') && s.text().includes('불러온 1대 안에서만 거릅니다'));
  await s.click(s.button('기기 더 보기'));
  await s.until(() => s.buttons('기기 C').length === 1, '둘째 쪽');
  assert.equal(s.buttons('기기 더 보기').length, 0);
});

test('SCR053_ 등록 코드가 만료되면 코드와 QR을 치우고 새 코드를 만들게 한다', async (t) => {
  const s = await openDevices(t, deviceServer({ [`POST ${DEVICES}/A/enrollment-code`]: done(201, codeOf('BCDF-GHJK-LMNP')) }));
  await s.click(s.button('등록 코드 만들기'));
  assert.ok(detail(s).includes('기기 A에서 스캐너 앱의 기기 등록 화면을 열고'));
  t.mock.timers.tick(11 * 60_000);
  await s.settle();
  assert.ok(detail(s).includes('등록 코드가 만료되었습니다. 새 코드를 만드세요') && !detail(s).includes('BCDF-GHJK-LMNP'));
  assert.equal(isOff(s.button('새 코드 만들기')), false);
});
