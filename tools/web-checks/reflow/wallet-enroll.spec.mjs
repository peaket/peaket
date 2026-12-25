// 월렛을 열 때 이 브라우저가 계정 입장 기기로 자동 등록되는지 실제 브라우저에서 본다(docs/features/offline-gate.md §11 O-T32·O-T50, ADR-0493·ADR-0497).
// 2026-12-19 전에는 티켓마다 [이 휴대폰을 입장용으로 등록]을 눌렀고 데스크톱·iOS 탭은 안내를 먼저 보였다. 지금은 지원하는 브라우저면 묻지 않고 등록하고,
// 지원하지 않으면 키도 만들지 않고 까닭을 알린다. 운영 빌드의 티켓 펼침에서 등록 요청과 IndexedDB `peaket-admission-device`의 키를 센다.
// - 바깥 대역: 팬 API(api.peaket.example). 목록 `GET /v1/tickets`와 회차 요약은 여기서, 입장 기기 등록은 admission-devices.mjs가 답한다. 그 밖은 503
// - 사용자 에이전트만 바꾼다(엔진은 그대로). 판별 함수는 apps/web features/admission-device/support.test.mjs가 본다
// - 서비스 워커를 끈다: WebKit은 워커가 맡은 교차 출처 POST에 대역(context.route)을 적용하지 못한다
import { test, expect } from '@playwright/test';
import { APPS, HOST, portOf } from '../seed-css/apps.mjs';
import { FAN_API_ORIGIN } from '../csp/pages.mjs';
import { admissionDevices, keyIdOfJwk, storedDeviceKey } from './admission-devices.mjs';

const WEB = `http://${HOST}:${portOf(APPS.find((a) => a.name === 'web'), 'prod')}`;
const DAY = 24 * 3_600_000;
/** live 월렛이 목록에서 그리는 시험 티켓(UUIDv7: ticket-svc가 발권하는 꼴, offline-gate §3 페이로드 스키마) */
const TICKET_ID = '0193f2c0-0000-7000-8000-0000000fe301';
const EVENT_ID = '0193f2c0-0000-7000-8000-0000000fe201';
/** 실제 월렛 펼침 */
const TICKET = `/my/tickets/${TICKET_ID}`;
const IPHONE_SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.4 Mobile/15E148 Safari/604.1';
const OLD_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 15_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.6 Mobile/15E148 Safari/604.1';
const KAKAO_IN_APP = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 KAKAOTALK 11.3.0';
const WINDOWS_CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';

/** 팬 API 대역. 목록·회차 요약으로 월렛 카드를 그린다. 돌려준 값의 posts가 입장 기기 등록 요청이고, perTicket은 옛 티켓별 등록 요청이다 */
async function fanApi(context) {
  const perTicket = [];
  const cors = { 'access-control-allow-origin': WEB, 'access-control-allow-credentials': 'true', vary: 'Origin' };
  const startsAt = new Date(Date.now() + 7 * DAY).toISOString();
  const startsMs = Date.parse(startsAt);
  await context.route(`${FAN_API_ORIGIN}/**`, (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (req.method() === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: { ...cors, 'access-control-allow-methods': 'GET, POST, PUT, DELETE', 'access-control-allow-headers': req.headers()['access-control-request-headers'] ?? '' } });
    }
    if (req.method() === 'GET' && path === '/v1/tickets') {
      return route.fulfill({
        status: 200,
        headers: { ...cors, 'content-type': 'application/json', 'cache-control': 'private, no-store' },
        body: JSON.stringify({
          items: [{ ticketId: TICKET_ID, eventId: EVENT_ID, status: 'ISSUED', transferLocked: false, eventStartsAt: startsAt, cancelDeadline: startsAt, receivedFromNickname: null }],
          nextCursor: null,
        }),
      });
    }
    if (req.method() === 'GET' && path === `/v1/events/${EVENT_ID}`) {
      return route.fulfill({
        status: 200,
        headers: { ...cors, 'content-type': 'application/json', 'cache-control': 'public, max-age=60' },
        body: JSON.stringify({
          eventId: EVENT_ID,
          title: 'LUMEN 콘서트 2026 서울',
          startsAt,
          sellerName: '주식회사 피켓 시험',
          placeName: '피켓 아레나',
          entryOpensAt: new Date(startsMs - 3_600_000).toISOString(),
          endsAt: new Date(startsMs + 3 * 3_600_000).toISOString(),
        }),
      });
    }
    if (/\/v1\/tickets\/[^/]+\/device-keys$/.test(path)) perTicket.push(req.method());
    return route.fulfill({ status: 503, headers: { ...cors, 'content-type': 'application/problem+json', 'cache-control': 'no-store' }, body: JSON.stringify({ type: 'about:blank', title: 'Service Unavailable', status: 503 }) });
  });
  return Object.assign(await admissionDevices(context, WEB), { perTicket });
}

const qr = (page) => page.getByRole('img', { name: new RegExp(`^입장 QR, 티켓 ${TICKET_ID}, 15초마다 바뀝니다`) });
const openTicket = async (page) => expect((await page.goto(`${WEB}${TICKET}`))?.status()).toBe(200);
test.use({ serviceWorkers: 'block' });

for (const [id, name, userAgent, platform] of [
  ['O-T50 ①', 'iOS Safari 탭', IPHONE_SAFARI, 'mobile'],
  ['O-T32', '데스크톱', WINDOWS_CHROME, 'desktop'],
]) {
  test.describe(() => {
    test.use({ userAgent });
    test(`${id} 기본 폭: ${name}에서 월렛을 열면 누르지 않아도 한 번 등록되고 꺼낼 수 없는 키 하나와 QR이 생긴다`, async ({ page, context }) => {
      const api = await fanApi(context);
      await openTicket(page);
      await expect(qr(page)).toBeVisible();
      expect(api.posts.map((p) => p.platform)).toEqual([platform]);
      expect(await storedDeviceKey(page)).toEqual({ keyId: keyIdOfJwk(api.posts[0].publicKeyJwk), extractable: false, active: true });
      // 티켓마다 누르던 옛 버튼과 옛 등록 요청은 없다
      await expect(page.getByRole('button', { name: /입장용으로 등록/ })).toHaveCount(0);
      expect(api.perTicket).toEqual([]);
    });
  });
}

test('O-T50 ⑤ 기본 폭: 월렛을 다시 열면 같은 키와 같은 기기 식별자로 확인만 하고 기기가 늘지 않는다', async ({ page, context }) => {
  const api = await fanApi(context);
  await openTicket(page);
  await expect(qr(page)).toBeVisible();
  await page.reload();
  await expect(qr(page)).toBeVisible();
  await expect.poll(() => api.posts.length).toBe(2);
  expect(api.posts[1].publicKeyJwk).toEqual(api.posts[0].publicKeyJwk);
  expect(api.posts[1].clientDeviceId).toBe(api.posts[0].clientDeviceId);
  expect(api.devices).toHaveLength(1);
});

// Firefox의 persist()는 사용자가 답할 때까지 끝나지 않는다. 브라우저의 persist()를 끝나지 않는 약속으로 바꿔(바깥 경계 대역) 그 답 없이도 등록이 끝나는지 본다
test('O-T50 ③ 기본 폭: persist()를 부르고 그 답을 기다리지 않고 등록을 마친다', async ({ page, context }) => {
  await context.addInitScript(() => {
    window.__persistCalls = 0;
    const persist = () => ((window.__persistCalls += 1), new Promise(() => {}));
    if (typeof StorageManager !== 'undefined') Object.defineProperty(StorageManager.prototype, 'persist', { configurable: true, value: persist });
    if (!navigator.storage?.persist) Object.defineProperty(navigator, 'storage', { configurable: true, value: { ...(navigator.storage ?? {}), persist } });
  });
  await fanApi(context);
  await openTicket(page);
  await expect(qr(page)).toBeVisible();
  expect(await page.evaluate(() => window.__persistCalls), 'persist()를 부르지 않았다').toBeGreaterThanOrEqual(1);
});

for (const [id, name, userAgent, action] of [
  ['O-T50 ④', '인앱 브라우저', KAKAO_IN_APP, (d) => expect(d.getByRole('link', { name: '다른 브라우저로 열기' })).toHaveAttribute('href', new RegExp(`^/open-in-browser\\?.*${TICKET_ID}`))],
  ['O-T50 ②', '지원하지 않는 옛 iOS', OLD_IPHONE, (d) => expect(d.getByRole('button', { name: '주소 복사' })).toBeVisible()],
]) {
  test.describe(() => {
    test.use({ userAgent });
    test(`${id} 기본 폭: ${name}에서는 키를 만들지 않고 요청도 0건이며 까닭과 다음 길을 알린다(ADR-0497)`, async ({ page, context }) => {
      const api = await fanApi(context);
      await openTicket(page);
      const dialog = page.getByRole('dialog', { name: '이 브라우저에서는 입장 기기를 등록할 수 없습니다' });
      await expect(dialog).toBeVisible();
      await action(dialog);
      await dialog.getByRole('button', { name: '닫기' }).first().click();
      // 티켓은 그대로 보이고 QR 자리에만 까닭이 남는다
      await expect(page.getByText('이 브라우저에서는 입장 QR를 만들 수 없습니다')).toBeVisible();
      await expect(page.getByRole('heading', { name: 'LUMEN 콘서트 2026 서울' })).toBeVisible();
      await expect(qr(page)).toHaveCount(0);
      expect(api.posts).toEqual([]);
      expect(await storedDeviceKey(page)).toBeNull();
    });
  });
}
