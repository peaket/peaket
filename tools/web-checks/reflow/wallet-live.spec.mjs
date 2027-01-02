// 실제 월렛 화면(목록·펼침)의 상태를 운영 빌드에서 본다(FIX-wallet-tickets, docs/features/offline-gate.md §11 O-T52 ②③④⑤⑥⑦⑨,
// docs/frontend.md §4.2.4 '월렛 목록 세부', docs/design/d5-screen-blueprint.md §5.13 상태 표, 계획 docs/review/plans/FIX-wallet-tickets.md §8.4).
// 시험 담당(fwal-test-2e9a)이 구현 전에 썼다(ADR-0372). 실행은 ci-web reflow 잡(이 설정의 ' 기본 폭: ' 프로젝트)이다.
// - 팬 API(https://api.peaket.example, 검사 빌드의 기본 출처)는 브라우저 문맥(context.route)에서 답한다. 화면 상태(빈 목록·오류·상태 섞인 목록·없는 표)를
//   만드는 덧붙인 시험이다. 같은 흐름의 실제 서버 연결 시험은 데모 S1(`node tools/local/demo.mjs play --scenarios S1`의 wallet-list·ticket-qr)이다
//   (정본 §8.6 4의 4 '가짜 API로 끝내지 않는다', 스킬 mock-policy 3절).
// - 월렛을 열면 이 브라우저가 계정 입장 기기로 자동 등록되고 활성 기기에서만 QR이 나온다(ADR-0493, 2026-12-19). 등록 API는 mocks/admission-devices.mjs 대역이다.
// - 기다림은 조건 단언(expect(locator)·expect.poll)뿐이고 고정 대기가 없다.
import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { http, HttpResponse } from 'msw';
import { admissionDevices, keyIdOfJwk, otherDevice } from '../mocks/admission-devices.mjs';
import { eventSummary, FAN_API_ORIGIN, mockFanApi, walletTicket } from '../mocks/fan-api.mjs';
import { APPS, HOST, portOf } from '../seed-css/apps.mjs';
import { storedDeviceKey } from './stored-device-key.mjs';

const WEB = `http://${HOST}:${portOf(APPS.find((a) => a.name === 'web'), 'prod')}`;
const LIVE = '0193f2c0-0000-7000-8000-0000000fe201';
const MISSING = '0193f2c0-0000-7000-8000-0000000fe202';

/**
 * 시험 티켓 ID(UUIDv7 꼴: 앞 48비트 유닉스 ms, 판 7, 변형 10). ticket-svc가 발권하는 티켓 ID이고 QR v1은 이 꼴만 싣는다
 * (docs/features/offline-gate.md §3 페이로드 스키마 '티켓 ID(UUIDv7, 16바이트)', 시험 이의 TO-2)
 */
function ticketIdV7() {
  const b = randomBytes(16);
  b.writeUIntBE(Date.now(), 0, 6);
  b[6] = (b[6] & 0x0f) | 0x70;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const item = (ticketId, status = 'ISSUED', eventId = LIVE) => walletTicket({ ticketId, eventId, status });

// 대역이 낼 답. 같은 답을 여러 번 낼 수 있게 부를 때마다 만드는 함수로 둔다
const list = (items) => () => HttpResponse.json({ items, nextCursor: null });
const summary = (eventId, title) => () => HttpResponse.json(eventSummary({ eventId, title }));
const fail = (status) => () => HttpResponse.json({ type: 'about:blank', title: '오류', status }, { status, headers: { 'content-type': 'application/problem+json' } });
const noContent = () => new HttpResponse(null, { status: 204 });
const disconnected = () => HttpResponse.error();

/**
 * 팬 API 대역: 목록·회차 요약·토큰 갱신·입장 기기만 준 답을 내고 나머지는 일시 장애(503)다.
 * tickets는 차례대로 쓰고 마지막 답을 되풀이한다. 받은 요청을 센다
 */
async function fanApi(context, { tickets = [list([])], events = {}, refresh = fail(503), devices: registered = [] } = {}) {
  const devices = admissionDevices(registered);
  const calls = { tickets: 0, events: [], refresh: 0, devices: devices.state };
  await mockFanApi(context, [
    http.get('*/v1/tickets', () => {
      const answer = tickets[Math.min(calls.tickets, tickets.length - 1)];
      calls.tickets += 1;
      return answer();
    }),
    http.get('*/v1/events/:eventId', ({ params: { eventId } }) => {
      calls.events.push(eventId);
      return (events[eventId] ?? summary(eventId, `공연 ${eventId.slice(-3)}`))();
    }),
    http.post('*/v1/identity/access-tokens', () => {
      calls.refresh += 1;
      return refresh();
    }),
    ...devices.handlers,
  ]);
  return calls;
}

/** 회전 QR(role=img). 대체 글이 그 표의 티켓 ID로 시작한다 */
const qrOf = (page, ticketId) => page.getByRole('img', { name: new RegExp(`^입장 QR, 티켓 ${ticketId}, 15초마다 바뀝니다`) });
const anyQr = (page) => page.getByRole('img', { name: /^입장 QR, 티켓 / });

test('BAT-177 T6 ⑥ 기본 폭: 실제 월렛 /my/tickets 첫 HTML은 불러오는 중 글과 QR 뼈대 data URI를 싣는다(가짜 그림 티켓이 없다)', async ({ page }) => {
  const res = await page.request.get(`${WEB}/my/tickets`);
  expect(res.status()).toBe(200);
  const html = await res.text();
  expect(html).toContain('티켓을 불러오는 중입니다');
  expect(html).toMatch(/wallet-qr-skeleton/);
  expect(html).toMatch(/src="data:image\/png;base64,/);
  // 목업 티켓 ID(tkt-…)를 첫 HTML에 싣지 않는다(실제 화면은 저장소의 표로만 그린다)
  expect(html).not.toMatch(/tkt-lumen-/);
});

test('NFR-012 기본 폭: 로그인을 확인하는 동안 월렛 본문은 보이지 않지만 자리는 지켜, 확인한 뒤 바닥글이 밀리지 않는다', async ({ page, context }) => {
  await fanApi(context);
  let confirm;
  const held = new Promise((done) => (confirm = done));
  const hold = async (route) => {
    await held;
    await route.fallback();
  };
  await context.route((url) => url.origin === new URL(FAN_API_ORIGIN).origin && url.pathname === '/v1/identity/me', hold);
  // 표 목록도 붙잡아, 확인 앞뒤로 본문이 같은 '불러오는 중'이게 한다
  let listNow;
  const listHeld = new Promise((done) => (listNow = done));
  await context.route((url) => url.origin === new URL(FAN_API_ORIGIN).origin && url.pathname === '/v1/tickets', async (route) => {
    await listHeld;
    await route.fallback();
  });
  await page.goto(`${WEB}/my/tickets`);
  const loading = page.getByText('티켓을 불러오는 중입니다');
  const footerTop = () => page.locator('.wf-notice').first().evaluate((el) => Math.round(el.getBoundingClientRect().top + window.scrollY));
  await expect(page.locator('#main')).toHaveAttribute('aria-busy', 'true');
  await expect(loading).toBeHidden();
  const before = await footerTop();
  confirm();
  await expect(loading).toBeVisible();
  expect(await footerTop()).toBe(before);
  listNow();
  await expect(page.getByText('아직 티켓이 없습니다')).toBeVisible();
  // 카드가 없는 상태로 바뀌어도 바닥글이 위로 뛰지 않는다
  expect(await footerTop()).toBe(before);
});

test('NFR-012 기본 폭: 목록을 받지 못한 오류 상태로 바뀌어도 월렛 바닥글이 제자리다', async ({ page, context }) => {
  await fanApi(context, { tickets: [fail(503)] });
  await page.goto(`${WEB}/my/tickets`);
  const footerTop = () => page.locator('.wf-notice').first().evaluate((el) => Math.round(el.getBoundingClientRect().top + window.scrollY));
  const before = await footerTop();
  await expect(page.getByText('티켓을 불러오지 못했습니다')).toBeVisible();
  expect(await footerTop()).toBe(before);
});

test('O-T52 ② 기본 폭: 표가 0장이면 "아직 티켓이 없습니다"와 ( 공연 둘러보기 › )다', async ({ page, context }) => {
  const calls = await fanApi(context, { tickets: [list([])] });
  await page.goto(`${WEB}/my/tickets`);
  await expect(page.getByText('아직 티켓이 없습니다')).toBeVisible();
  await expect(page.getByRole('link', { name: /공연 둘러보기/ })).toBeVisible();
  expect(calls.tickets).toBeGreaterThanOrEqual(1);
  await expect(anyQr(page)).toHaveCount(0);
});

test('O-T52 ③ 기본 폭: 저장된 표가 없고 목록이 503이면 "티켓을 불러오지 못했습니다"와 [ 다시 시도 ]이고 누르면 다시 부른다', async ({ page, context }) => {
  const id = ticketIdV7();
  const calls = await fanApi(context, { tickets: [fail(503), list([item(id)])] });
  await page.goto(`${WEB}/my/tickets`);
  await expect(page.getByText('티켓을 불러오지 못했습니다')).toBeVisible();
  const before = calls.tickets;
  await page.getByRole('button', { name: '다시 시도' }).click();
  await expect.poll(() => calls.tickets, { message: '[다시 시도]가 목록을 다시 부르지 않았다' }).toBeGreaterThan(before);
  await expect(qrOf(page, id)).toBeVisible();
});

test('O-T52 ④ 기본 폭: 저장된 표가 있는데 목록 요청이 끊기면 저장된 표와 마지막 동기화 시각이 든 오프라인 배너를 보인다', async ({ page, context }) => {
  const id = ticketIdV7();
  const { devices } = await fanApi(context, { tickets: [list([item(id)]), disconnected] });
  await page.goto(`${WEB}/my/tickets`);
  await expect(qrOf(page, id)).toBeVisible();
  // 등록 확인도 끊긴다: 앞서 확인한 활성 기기의 키로 QR을 이어 간다(ADR-0493 결정 3)
  devices.down = true;
  await page.reload();
  await expect(page.getByRole('status').filter({ hasText: '오프라인입니다' })).toContainText('마지막 동기화');
  await expect(qrOf(page, id)).toBeVisible();
  await expect(page.getByText('티켓을 불러오지 못했습니다')).toHaveCount(0);
});

test.describe(() => {
  // WebKit은 서비스 워커가 맡은 요청에 context.route 대역을 적용하지 못해(실제 DNS로 나가 실패) 401 갱신 차례를 볼 수 없다.
  // 이 시험은 401 → 갱신 → 다시 401 → 로그인 화면 차례만 보므로 워커를 끄고 대역이 모든 요청을 받게 한다
  test.use({ serviceWorkers: 'block' });
  test('O-T52 ⑤ 기본 폭: 토큰을 갱신한 뒤에도 401이면 저장된 표를 그리지 않고 로그인 화면으로 간다', async ({ page, context }) => {
    const id = ticketIdV7();
    const unauthorized = fail(401);
    const calls = await fanApi(context, { tickets: [list([item(id)]), unauthorized], refresh: noContent });
    await page.goto(`${WEB}/my/tickets`);
    await expect(qrOf(page, id)).toBeVisible();
    await page.reload();
    await expect(page).toHaveURL(/\/login(?:[/?#]|$)/);
    expect(calls.refresh).toBeGreaterThanOrEqual(1);
    await expect(qrOf(page, id)).toHaveCount(0);
  });
});

test('O-T52 ⑥⑦ 기본 폭: 상태가 섞인 목록에서 ISSUED·ACTIVE 두 장만 QR이 있고 나머지는 배지·문장만이며 요약 실패 회차의 표도 보인다', async ({ page, context }) => {
  const t = Object.fromEntries(['ISSUED', 'ACTIVE', 'TRANSFER_PENDING', 'CANCEL_REQUESTED', 'REFUNDED', 'FLAGGED', 'VOIDED'].map((s) => [s, ticketIdV7()]));
  const orphan = ticketIdV7();
  const calls = await fanApi(context, {
    tickets: [list([...Object.entries(t).map(([s, id]) => item(id, s)), item(orphan, 'ISSUED', MISSING)])],
    events: { [LIVE]: summary(LIVE, 'LUMEN 콘서트 2026 서울'), [MISSING]: fail(404) },
  });
  await page.goto(`${WEB}/my/tickets`);
  await expect(qrOf(page, t.ISSUED)).toBeVisible();
  await expect(qrOf(page, t.ACTIVE)).toBeVisible();
  await expect(qrOf(page, orphan)).toBeVisible();
  // QR은 유효한 표 셋뿐이다
  await expect(anyQr(page)).toHaveCount(3);
  for (const s of ['TRANSFER_PENDING', 'CANCEL_REQUESTED', 'REFUNDED', 'FLAGGED', 'VOIDED']) await expect(qrOf(page, t[s]), s).toHaveCount(0);
  // 배지·문장은 정본 글 그대로
  for (const badge of ['양도 요청 중', '취소 접수됨', '환급됨', '확인 중', '무효']) await expect(page.getByText(badge, { exact: true }), badge).toBeVisible();
  for (const note of ['입장 기록 마감 뒤 환급됩니다', '현장에서 입장 기록을 확인하고 있습니다', '쓸 수 없는 티켓입니다. 예매 내역에서 확인해 주세요']) await expect(page.getByText(note), note).toBeVisible();
  // 요약 200 회차는 공연명, 404 회차의 표는 남고 공연명 자리에 안내 글
  await expect(page.getByText('LUMEN 콘서트 2026 서울')).not.toHaveCount(0);
  await expect(page.getByText('공연 정보를 불러오지 못했습니다')).toHaveCount(1);
  // 같은 회차는 한 번만 묻는다
  expect(calls.events.filter((e) => e === LIVE)).toHaveLength(1);
});

test('O-T52 ⑨ 기본 폭: 펼침 주소의 티켓 ID가 목록에 없으면 "티켓을 찾을 수 없습니다"와 ( 마이 티켓 › )다', async ({ page, context }) => {
  const mine = ticketIdV7();
  await fanApi(context, { tickets: [list([item(mine)])] });
  const res = await page.goto(`${WEB}/my/tickets/${ticketIdV7()}`);
  // 서버 셸은 티켓 ID로 아무것도 읽지 않으므로 없는 표도 404가 아니다(남의 표와 없는 표를 가르지 않는다)
  expect(res?.status()).toBe(200);
  await expect(page.getByText('티켓을 찾을 수 없습니다')).toBeVisible();
  // 셸 머리에도 '마이 티켓' 링크가 있어 본문(main) 안의 ( 마이 티켓 › )만 찾는다(시험 이의 TO-1)
  await expect(page.getByRole('main').getByRole('link', { name: /마이 티켓/ })).toBeVisible();
  await expect(qrOf(page, mine)).toHaveCount(0);
  // 대조: 목록에 있는 표의 펼침은 그 표를 그린다
  await page.goto(`${WEB}/my/tickets/${mine}`);
  await expect(qrOf(page, mine)).toBeVisible();
  await expect(page.getByText('티켓을 찾을 수 없습니다')).toHaveCount(0);
});

test.describe(() => {
  // WebKit은 서비스 워커가 맡은 교차 출처 POST에 context.route 대역을 적용하지 못한다(실제 DNS로 나가 실패).
  // 이 시험은 등록 201 → 회전 QR 차례를 보므로 워커를 끄고 대역이 등록 요청을 받게 한다(워커 자체는 reflow/wallet-sw.spec.mjs가 본다)
  test.use({ serviceWorkers: 'block' });
  test('O-T52 ⑥ 기본 폭: 월렛을 열면 누르지 않아도 이 기기가 등록되고 그 티켓 ID가 대체 글에 든 회전 QR이 보인다(TR-04, ADR-0493)', async ({ page, context }) => {
    const id = ticketIdV7();
    const { devices } = await fanApi(context, { tickets: [list([item(id, 'ISSUED')])] });
    const perTicket = [];
    page.on('request', (r) => /\/v1\/tickets\/[^/]+\/device-keys$/.test(new URL(r.url()).pathname) && perTicket.push(r.url()));
    await page.goto(`${WEB}/my/tickets`);
    await expect(qrOf(page, id)).toBeVisible();
    expect(devices.posts).toHaveLength(1);
    expect(devices.posts[0]).toMatchObject({ platform: 'desktop', publicKeyJwk: { kty: 'EC', crv: 'P-256' } });
    // 개인키는 보내지 않고, 이 기기에는 꺼낼 수 없는 키 하나가 서버가 셈한 keyId로 남는다
    expect(devices.posts[0].publicKeyJwk).not.toHaveProperty('d');
    expect(await storedDeviceKey(page)).toEqual({ keyId: keyIdOfJwk(devices.posts[0].publicKeyJwk), extractable: false, active: true });
    // 표마다 따로 등록하지 않는다(티켓별 등록은 부스 재발급에만 남았다)
    expect(perTicket).toEqual([]);
  });

  test('O-T52 ⑥ 기본 폭: 다른 기기가 활성이면 QR 대신 예비 안내가 보이고 [ 이 기기를 입장 기기로 변경 ]을 누르면 QR이 나온다(ADR-0493)', async ({ page, context }) => {
    const id = ticketIdV7();
    const { devices } = await fanApi(context, { tickets: [list([item(id)])], devices: [otherDevice('Safari · iPhone', true)] });
    await page.goto(`${WEB}/my/tickets`);
    await expect(page.getByText('이 기기는 예비 입장 기기입니다')).toBeVisible();
    await expect(anyQr(page)).toHaveCount(0);
    await page.getByRole('button', { name: '이 기기를 입장 기기로 변경' }).click();
    await expect(qrOf(page, id)).toBeVisible();
    expect(devices.activated).toHaveLength(1);
    expect(devices.devices.filter((d) => d.active).map((d) => d.deviceId)).toEqual(devices.activated);
  });

  test('O-T52 ⑥ 기본 폭: 등록 기기가 3대면 한도 창이 뜨고, 지울 기기를 고르면 그 기기 대신 등록해 QR이 나온다(ADR-0493)', async ({ page, context }) => {
    const id = ticketIdV7();
    const old = otherDevice('Chrome · 옛 태블릿', true, 'tablet');
    const { devices } = await fanApi(context, { tickets: [list([item(id)])], devices: [old, otherDevice('Safari · iPhone'), otherDevice('Edge · Windows', false, 'desktop')] });
    await page.goto(`${WEB}/my/tickets`);
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Chrome · 옛 태블릿');
    await expect(anyQr(page)).toHaveCount(0);
    await dialog.getByRole('radio', { name: /옛 태블릿/ }).check();
    await dialog.getByRole('button', { name: '선택한 기기 삭제하고 등록' }).click();
    await expect(qrOf(page, id)).toBeVisible();
    expect(devices.posts.at(-1).replaceDeviceId).toBe(old.deviceId);
    expect(devices.devices).toHaveLength(3);
    await expect(dialog).toHaveCount(0);
  });

  // 입장이 시작된 뒤에는 서버가 기기를 저절로 잇지 않는다. 표마다 이어진 키(admissionKeyId)가 QR을 그릴지를 정한다(ADR-0685)
  const OPEN = { [LIVE]: () => HttpResponse.json(eventSummary({ eventId: LIVE, title: 'LUMEN 콘서트 2026 서울', isEntryOpen: true })) };
  const ticketBoundTo = (id, keyIdOf) => () => HttpResponse.json({ items: [walletTicket({ ticketId: id, eventId: LIVE, admissionKeyId: keyIdOf() })], nextCursor: null });

  test('O-T52 ⑥ 기본 폭: 입장이 시작된 뒤 이 기기에 이어진 표는 예비 기기에서도 QR이 나온다(ADR-0685)', async ({ page, context }) => {
    const id = ticketIdV7();
    let devices;
    const mine = () => devices.devices.find((d) => d.name !== 'Safari · iPhone')?.keyId ?? null;
    ({ devices } = await fanApi(context, { tickets: [ticketBoundTo(id, () => mine())], events: OPEN, devices: [otherDevice('Safari · iPhone', true)] }));
    await page.goto(`${WEB}/my/tickets`);
    await expect.poll(() => devices.posts.length, { message: '이 기기가 등록되지 않았다' }).toBeGreaterThan(0);
    await page.reload();
    await expect(qrOf(page, id)).toBeVisible();
    expect(devices.devices.find((d) => d.keyId === mine()).active).toBe(false);
  });

  test('O-T52 ⑥ 기본 폭: 입장이 시작된 뒤 이어진 기기가 없는 표는 활성 기기에서도 QR 대신 다시 로그인하라고 한다(ADR-0685)', async ({ page, context }) => {
    const id = ticketIdV7();
    const { devices } = await fanApi(context, { tickets: [ticketBoundTo(id, () => null)], events: OPEN });
    await page.goto(`${WEB}/my/tickets`);
    await expect(page.getByText('다시 로그인하면 이 기기에서 입장 QR이 열립니다')).toBeVisible();
    await expect(page.getByRole('button', { name: '다시 로그인하고 QR 열기' })).toBeVisible();
    await expect(anyQr(page)).toHaveCount(0);
    expect(devices.devices.map((d) => d.active)).toEqual([true]);
  });

  test('O-T52 ⑥ 기본 폭: 입장이 시작된 뒤 다른 기기에 이어진 표는 QR 대신 현장 부스로 안내한다(ADR-0685)', async ({ page, context }) => {
    const id = ticketIdV7();
    await fanApi(context, { tickets: [ticketBoundTo(id, () => 'BBBBBBBBBBB')], events: OPEN });
    await page.goto(`${WEB}/my/tickets`);
    await expect(page.getByText('이 티켓의 입장 QR은 다른 기기에서 열립니다')).toBeVisible();
    await expect(page.getByRole('link', { name: '현장 부스에서 다시 받기' })).toHaveAttribute('href', `/my/tickets/${id}/reissue`);
    await expect(anyQr(page)).toHaveCount(0);
  });
});
