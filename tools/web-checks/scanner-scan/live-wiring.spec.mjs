// O-T54 스캐너 웹의 끊긴 연결 화면 시험(계획 docs/review/plans/FIX-scanner-web-2026-12-23.md §3 SW-01~08·11~17·19~23).
// 정본: docs/features/offline-gate.md §6.2~§6.5·§7.3·§9.1, docs/design/d5-screen-blueprint.md §8, docs/adr/0521-scanner-app-live-wiring.md. 화면 문구는 계획 §3 '화면 문구'.
// 순수 모듈의 경계 값은 apps/scanner/test가 보고, 여기서는 운영 빌드의 화면·카메라·요청이 실제로 이어졌는지만 본다. 무대와 대역은 live-stage.mjs.
import { expect, test } from '@playwright/test';
import { staticAppHeaders } from '../../../packages/config/headers/security-headers.mjs';
import {
  advance,
  CANCELLED,
  DEVICE,
  DEVICE_2,
  DEVICE_3,
  deviceStage,
  ENTERED,
  EVENT,
  flagOf,
  goInApp,
  holdText,
  HOUR,
  kst,
  LEAD,
  nextScan,
  OTHER_EVENT,
  packageStoreStage,
  putOldRecord,
  queued,
  scannerServer,
  SEAT,
  SESSION,
  setOffline,
  showText,
  showTicket,
  signIn,
  startButton,
  startShift,
  staffOf,
  storedSessions,
  storeRows,
  T1,
  T2,
  T3,
  ticketQr,
  tokenFor,
  verdict,
  viewfinderText,
  wakeLockStage,
} from './live-stage.mjs';
import { walletKey } from '../mocks/scanner-qr.mjs';

// 진짜 서비스 워커의 캐시·업로드가 page.route 대역을 비켜 가지 않게 막는다(서비스 워커 쪽은 background-sync.test.ts와 scan.spec.mjs가 본다)
test.use({ serviceWorkers: 'block' });

/** 무대를 차리고 로그인까지 마친다. 가짜 시계는 처음부터 켠다(시간은 저절로 흐르고, advance로 민다) */
async function stage(page, { staff, state, camera, eventId } = {}) {
  const wallet = await walletKey();
  await page.clock.install();
  await deviceStage(page, { camera });
  const s = await scannerServer(page, wallet, { staff, state });
  await signIn(page, s, eventId);
  return { s, wallet };
}
const camera = (page) => page.evaluate(() => ({ calls: window.__camera.calls, live: window.__camera.tracks.filter((t) => t.readyState === 'live').length }));
const wake = (page) => page.evaluate(() => window.__wake.requests);
const strip = (page) => page.getByRole('banner');
const scanBodies = (s) => s.sent('scans').flatMap((r) => r.body);
/** 현장 책임자에게만 있는 것 셋 */
const leadTools = (page) => [
  page.getByRole('button', { name: '예외 통과', exact: true }),
  page.getByRole('button', { name: '확인 스캔', exact: true }),
  page.getByRole('link', { name: '현장 관리' }),
];
const SIZES = [['휴대폰 세로', { width: 390, height: 844 }], ['휴대폰 가로', { width: 780, height: 360 }], ['태블릿', { width: 768, height: 1024 }]];
const overrideDialog = (page) => page.getByRole('dialog', { name: '예외 통과' });

// ---- SW-01 업로드 ----
test('O-T54 SW-01 ⑬ 지난 회차 기록이 남은 기기로 새 회차에서 스캔하면 지난 회차는 토큰 없이, 새 회차는 토큰과 함께 따로 올라가고, 지난 회차가 403이어도 새 회차는 올라간다', async ({ page }) => {
  const { s, wallet } = await stage(page);
  s.fail.scans = (r) => (r.body.some((b) => b.eventId === OTHER_EVENT) ? { status: 403, type: 'scanner-override-forbidden' } : undefined);
  await startShift(page);
  const old = { id: '0190f3a1-7c2e-7f00-8000-000000000001', eventId: OTHER_EVENT, ticketId: T1, scannerSessionId: 'old', direction: 'IN', method: 'QR', result: 'PASS', scannedAtDevice: new Date().toISOString(), knownSeq: 1, deviceSeq: 1 };
  await putOldRecord(page, old);
  await showTicket(page, wallet, T1);
  await expect(verdict(page)).toContainText('통과');
  await expect.poll(async () => (await queued(page)).length).toBe(2);
  await goInApp(page, '/sync?live=1');
  await page.getByRole('button', { name: '지금 동기화' }).click();
  await expect.poll(async () => (await queued(page)).map((b) => b.eventId)).toEqual([OTHER_EVENT]);
  for (const r of s.sent('scans')) expect(new Set(r.body.map((b) => b.eventId)).size, '한 묶음에 한 회차').toBe(1);
  const auth = (eventId) => new Set(s.sent('scans').filter((r) => r.body[0].eventId === eventId).map((r) => r.authorization));
  expect(auth(OTHER_EVENT)).toEqual(new Set([null]));
  expect([...auth(EVENT)].every((a) => a?.startsWith('DPoP '))).toBe(true);
});

// ---- SW-02 서버가 거절한 답 ----
for (const c of [
  { name: '409 배치 없음', at: 'shift', fail: { status: 409, type: 'no-placement' }, text: '현장 책임자에게 기기 배치를 요청하세요', retry: '배치 다시 확인하기' },
  { name: '403 목록 거부', at: 'package', fail: { status: 403, type: 'scanner-event-mismatch' }, text: '이 회차 목록을 받을 수 없습니다' },
  { name: '403 폐기 기기', at: 'shift', fail: { status: 403, type: 'device-revoked' }, text: '운영자에게 기기 등록을 요청하세요', badge: '폐기된 기기' },
  { name: '403 미등록 기기', at: 'shift', fail: { status: 403, type: 'device-unregistered' }, text: '운영자에게 기기 등록을 요청하세요', badge: '등록되지 않은 기기' },
]) {
  test(`O-T54 SW-02 ⑤ ${c.name}: 저장한 목록이 있어도 까닭을 보이고 판정을 열지 않는다`, async ({ page }) => {
    const { s } = await stage(page);
    await startShift(page);
    s.fail[c.at] = c.fail;
    await page.goto('/setup?live=1');
    await expect(page.getByRole('main').getByText(c.text)).toBeVisible();
    if (c.badge) await expect(page.getByRole('main').getByText(c.badge, { exact: true })).toBeVisible();
    await expect(startButton(page).and(page.locator(':enabled:not([aria-disabled="true"])'))).toHaveCount(0);
    await page.goto('/scan?live=1');
    await expect(page.getByText('준비 안 됨')).toBeVisible();
    await expect(viewfinderText(page)).toHaveCount(0);
    expect((await camera(page)).calls).toBe(0);
    if (!c.retry) return;
    await page.goto('/setup?live=1');
    const retry = page.getByRole('button', { name: c.retry });
    await expect(retry).toBeEnabled();
    delete s.fail[c.at];
    await retry.click();
    await expect(startButton(page)).toBeEnabled();
  });
}

test('O-T54 SW-02 ⑥ 429면 목록 받기 제한을 보이고, Retry-After초가 지나야 [목록 다시 받기]가 열려 다시 받는다', async ({ page }) => {
  const { s } = await stage(page);
  s.fail.package = { status: 429, type: 'scanner-package-rate-limited', headers: { 'retry-after': '37' } };
  await page.goto('/setup?live=1');
  await expect(page.getByText('잠시 뒤 다시 받으세요')).toBeVisible();
  const retry = page.getByRole('button', { name: '목록 다시 받기' });
  await expect(retry).toBeDisabled();
  await expect(page.getByText(/^3[4-7]초 뒤에 누를 수 있습니다$/)).toBeVisible();
  await advance(page, s, 38_000);
  await expect(retry).toBeEnabled();
  delete s.fail.package;
  const before = s.count('package');
  await retry.click();
  await expect(startButton(page)).toBeEnabled();
  expect(s.count('package')).toBe(before + 1);
});

// ---- SW-03 연결 끊김 ----
const unreachable = { '연결 끊김': (s) => (s.offline = true), 503: (s) => (s.fail.shift = { status: 503, type: 'scanner-auth-unavailable' }) };
for (const c of [
  { why: '연결 끊김', who: '책임자', staff: LEAD, lead: true },
  { why: '503', who: '일반 스태프', staff: {}, lead: false },
  { why: '연결 끊김', who: '대리 승인', staff: { proxy: true }, lead: false },
  // 서버는 책임자라고 알지만 기기가 역할을 모른다(ScannerTokenStaff가 없던 때의 세션). 모르면 일반 스태프다
  { why: '연결 끊김', who: '역할을 모르는 세션', staff: LEAD, lead: false, withStaff: false },
]) {
  test(`O-T54 SW-03 ③ ${c.why}으로 앱을 새로 켜도 저장한 목록이 같은 회차면 [스캔 시작]이 열려 판정하고, 역할은 저장한 세션을 따른다(${c.who})`, async ({ page }) => {
    const { s, wallet } = await stage(page, { staff: c.staff });
    if (c.withStaff === false) await signIn(page, s, EVENT, { withStaff: false });
    await startShift(page);
    unreachable[c.why](s);
    await page.goto('/setup?live=1');
    await expect(startButton(page)).toBeEnabled();
    await startButton(page).click();
    await expect(viewfinderText(page)).toBeVisible();
    for (const tool of leadTools(page)) {
      if (c.lead) await expect(tool).toBeVisible();
      else await expect(tool).toHaveCount(0);
    }
    await showTicket(page, wallet, T1);
    await expect(verdict(page)).toContainText('통과');
  });
}

test('O-T54 SW-03 ④ 저장한 목록이 다른 회차면 연결 안내와 [다시 시도]만 보이고, 연결된 뒤 누르면 준비가 끝난다', async ({ page }) => {
  const { s } = await stage(page);
  await startShift(page);
  // 다음 근무: 다른 회차로 로그인했는데 서버에 닿지 않는다
  s.offline = true;
  await signIn(page, s, OTHER_EVENT);
  await page.goto('/scan?live=1');
  await expect(page.getByText('준비 안 됨')).toBeVisible();
  await expect(viewfinderText(page)).toHaveCount(0);
  expect((await camera(page)).calls, '옛 회차 목록으로 판정을 열지 않는다').toBe(0);
  await page.goto('/setup?live=1');
  await expect(page.getByText('스캐너 서버에 닿지 못했습니다')).toBeVisible();
  const retry = page.getByRole('button', { name: '다시 시도' });
  await expect(startButton(page)).toBeDisabled();
  s.offline = false;
  s.eventId = OTHER_EVENT;
  await retry.click();
  await expect(startButton(page)).toBeEnabled();
});

// ---- SW-04·05 카메라 ----
for (const [name, size] of SIZES) {
  test(`O-T54 SW-04 ① 카메라 영상이 네모 뒤에 실제 크기로 보인다(${name})`, async ({ page }) => {
    await page.setViewportSize(size);
    await stage(page);
    await startShift(page);
    const video = page.locator('video');
    await expect(video).toBeVisible();
    // 가짜 카메라의 첫 프레임은 PC가 바쁘면 5초를 넘긴다(앱은 이미 play()를 불렀다)
    await expect.poll(() => video.evaluate((v) => v.videoWidth > 0 && !v.paused), { timeout: 20_000 }).toBe(true);
    const box = await video.boundingBox();
    const frame = await page.locator('.vf-frame').boundingBox();
    expect(box.x).toBeLessThanOrEqual(frame.x);
    expect(box.y).toBeLessThanOrEqual(frame.y);
    expect(box.x + box.width).toBeGreaterThanOrEqual(frame.x + frame.width);
    expect(box.y + box.height).toBeGreaterThanOrEqual(frame.y + frame.height);
    // 조상까지 곱한 불투명도가 1이고, 안내 글은 영상에 가리지 않는다
    expect(
      await video.evaluate((v) => {
        let o = 1;
        for (let e = v; e; e = e.parentElement) o *= Number(getComputedStyle(e).opacity);
        return o;
      }),
    ).toBe(1);
    expect(
      await viewfinderText(page).evaluate((el) => {
        const r = el.getBoundingClientRect();
        const stack = document.elementsFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        const video = stack.findIndex((x) => x.tagName === 'VIDEO');
        return video === -1 || stack.indexOf(el) < video;
      }),
    ).toBe(true);
  });
}

test('O-T54 SW-04 ② 판정을 세 번 해도 카메라 요청은 한 번이고, 화면을 떠나면 카메라가 꺼진다', async ({ page }) => {
  const { s, wallet } = await stage(page);
  await startShift(page);
  await expect.poll(() => camera(page)).toEqual({ calls: 1, live: 1 });
  for (const t of [T1, T2, T3]) {
    await showTicket(page, wallet, t);
    await expect(verdict(page)).toContainText(SEAT[t]);
    await nextScan(page, s);
    await expect(verdict(page)).toHaveCount(0);
  }
  expect(await camera(page)).toEqual({ calls: 1, live: 1 });
  await goInApp(page, '/sync?live=1');
  await expect.poll(async () => (await camera(page)).live).toBe(0);
});

test('O-T54 SW-04 ③ 판정이 보이는 동안 새 프레임을 읽지 않고, 사라지면 다시 읽는다', async ({ page }) => {
  const { wallet } = await stage(page);
  await startShift(page);
  const decodes = () => page.evaluate(() => window.__decodes);
  await expect.poll(decodes).toBeGreaterThan(0);
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1_000); // 이 뒤로는 시계를 민 만큼만 타이머가 돈다
  await showTicket(page, wallet, T1);
  await page.clock.runFor(400);
  await expect(verdict(page)).toContainText('통과');
  const during = await decodes();
  await page.clock.runFor(1_200);
  await expect(verdict(page)).toBeVisible();
  expect(await decodes()).toBe(during);
  await page.clock.runFor(1_000);
  await expect(verdict(page)).toHaveCount(0);
  await expect
    .poll(async () => {
      await page.clock.runFor(150);
      return decodes();
    })
    .toBeGreaterThan(during);
});

test('O-T54 SW-05 ② 권한을 기다리면 허용 안내를, 허용하면 뷰파인더를 보인다', async ({ page }) => {
  await stage(page, { camera: 'pending' });
  await startShift(page);
  await expect(page.getByRole('heading', { name: '카메라 권한을 허용해 주세요' })).toBeVisible();
  await expect.poll(async () => (await camera(page)).calls).toBe(1);
  await page.evaluate(() => window.__camera.allow());
  await expect(viewfinderText(page)).toBeVisible();
  await expect(page.getByRole('heading', { name: '카메라 권한을 허용해 주세요' })).toHaveCount(0);
});

for (const [who, staff] of [['일반 스태프', {}], ['책임자', LEAD]]) {
  test(`O-T54 SW-05 ③ ${who}가 권한을 거부하면 권한 안내와 [카메라 다시 켜기]가 보이고, 허용한 뒤 누르면 뷰파인더로 돌아온다`, async ({ page }) => {
    await stage(page, { camera: 'denied', staff });
    await startShift(page);
    await expect(page.getByRole('heading', { name: '카메라 권한을 허용해 주세요' })).toBeVisible();
    await page.evaluate(() => void (window.__camera.mode = 'ok'));
    await page.getByRole('button', { name: '카메라 다시 켜기' }).click();
    await expect(viewfinderText(page)).toBeVisible();
    await expect.poll(async () => (await camera(page)).live).toBe(1);
  });
}

test('O-T54 SW-05 ④ 장치 오류면 일반 스태프는 예비 기기 안내와 [카메라 다시 켜기]를 보고 예외 통과는 보지 못한다', async ({ page }) => {
  await stage(page, { camera: 'broken' });
  await startShift(page);
  await expect(page.getByRole('heading', { name: '예비 기기로 바꾸거나 현장 책임자를 부르세요' })).toBeVisible();
  await expect(page.getByText('예외 통과')).toHaveCount(0);
  await page.evaluate(() => void (window.__camera.mode = 'ok'));
  await page.getByRole('button', { name: '카메라 다시 켜기' }).click();
  await expect(viewfinderText(page)).toBeVisible();
});

test('O-T54 SW-05 ⑤ 장치 오류면 책임자는 예외 통과 입력을 보고 카메라 없이 기록한다', async ({ page }) => {
  const { s } = await stage(page, { camera: 'broken', staff: LEAD });
  await startShift(page);
  await expect(page.getByRole('heading', { name: '예외 통과' })).toBeVisible();
  await page.getByRole('searchbox', { name: '좌석 표시 검색' }).fill('3열 6');
  await page.getByRole('radio', { name: new RegExp(SEAT[T2]) }).check();
  await page.getByRole('combobox', { name: '사유' }).selectOption({ label: '카메라 고장' });
  await page.getByRole('button', { name: '예외 통과 기록' }).click();
  await expect(verdict(page)).toContainText('통과');
  await advance(page, s, 5_000);
  await expect.poll(() => scanBodies(s).map((b) => [b.method, b.ticketId, b.reason])).toEqual([['OVERRIDE', T2, 'OVERRIDE_CAMERA']]);
});

test('O-T54 SW-05 ⑥ 쓰던 중에 카메라가 끊기면 장치 오류로 알린다', async ({ page }) => {
  await stage(page);
  await startShift(page);
  await expect.poll(async () => (await camera(page)).live).toBe(1);
  await page.evaluate(() => {
    for (const t of window.__camera.tracks) {
      t.stop();
      t.dispatchEvent(new Event('ended'));
    }
  });
  await expect(page.getByRole('heading', { name: '예비 기기로 바꾸거나 현장 책임자를 부르세요' })).toBeVisible();
});

// ---- SW-06 화면 꺼짐 방지 ----
test('O-T54 SW-06 ⑥ 근무 준비에서 화면 꺼짐 방지를 걸고 실제 상태를 적으며, 풀렸다가 화면이 다시 보이면 다시 건다', async ({ page }) => {
  await wakeLockStage(page);
  await stage(page);
  await page.goto('/setup?live=1');
  await expect(page.getByText('화면 꺼짐 방지 켜짐')).toBeVisible();
  const first = await wake(page);
  expect(new Set(first)).toEqual(new Set(['screen']));
  await page.evaluate(() => Promise.all(window.__wake.sentinels.map((x) => x.release())));
  await expect(page.getByText('화면 꺼짐 방지 꺼짐')).toBeVisible();
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByText('화면 꺼짐 방지 켜짐')).toBeVisible();
  expect((await wake(page)).length).toBeGreaterThan(first.length);
  // 판정 화면에서도 걸려 있다
  await startButton(page).click();
  await expect(viewfinderText(page)).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__wake.sentinels.some((x) => !x.released))).toBe(true);
});

test("O-T54 SW-06 ⑦ 지원하지 않는 브라우저는 '지원 안 함'으로 적고 스캔은 막지 않는다", async ({ page }) => {
  await wakeLockStage(page, { supported: false });
  await stage(page);
  await page.goto('/setup?live=1');
  await expect(page.getByText('화면 꺼짐 방지 지원 안 함')).toBeVisible();
  await expect(startButton(page)).toBeEnabled();
});

// ---- SW-07 예외 통과 ----
test('O-T54 SW-07 ⑩ 책임자는 오프라인에서도 좌석과 사유를 골라야 예외 통과를 기록하고, 통과 화면과 소리가 나며 연결되면 계약 모양으로 따로 올라간다', async ({ page }) => {
  const { s, wallet } = await stage(page, { staff: LEAD });
  await startShift(page);
  await setOffline(page, s, true);
  await showTicket(page, wallet, T1);
  await expect(verdict(page)).toContainText('통과');
  await nextScan(page, s);
  const tones = await page.evaluate(() => window.__tones);
  await page.getByRole('button', { name: '예외 통과', exact: true }).click();
  const dialog = overrideDialog(page);
  const record = dialog.getByRole('button', { name: '예외 통과 기록' });
  await expect(record).toBeDisabled();
  await dialog.getByRole('searchbox', { name: '좌석 표시 검색' }).fill('k구역3열6');
  await dialog.getByRole('radio', { name: new RegExp(SEAT[T2]) }).check();
  await expect(record, '사유를 고르기 전').toBeDisabled();
  await dialog.getByRole('combobox', { name: '사유' }).selectOption({ label: '휴대폰 방전' });
  await dialog.getByRole('textbox', { name: /메모/ }).fill('배터리 0%');
  await record.click();
  await expect(dialog).toHaveCount(0);
  await expect(verdict(page)).toContainText('통과');
  await expect(verdict(page)).toContainText(SEAT[T2]);
  await expect.poll(() => page.evaluate(() => window.__tones)).toBeGreaterThan(tones);
  await expect.poll(async () => (await queued(page)).length).toBe(2);
  expect(s.count('scans')).toBe(0);

  await setOffline(page, s, false);
  await expect.poll(async () => (await queued(page)).length).toBe(0);
  expect(s.sent('scans').map((r) => r.body.map((b) => b.method)).sort()).toEqual([['OVERRIDE'], ['QR']]);
  expect(scanBodies(s).find((b) => b.method === 'OVERRIDE')).toMatchObject({
    eventId: EVENT,
    ticketId: T2,
    direction: 'IN',
    result: 'PASS',
    reason: 'OVERRIDE_PHONE_DEAD',
    overrideNote: '배터리 0%',
    gateZone: '북문',
  });
});

test('O-T54 SW-07 ⑪ 취소 티켓은 고를 수 없고, 이미 입장한 티켓은 알린 뒤 고를 수 있다', async ({ page }) => {
  await stage(page, { staff: LEAD });
  await startShift(page);
  await page.getByRole('button', { name: '예외 통과', exact: true }).click();
  const dialog = overrideDialog(page);
  await dialog.getByRole('searchbox', { name: '좌석 표시 검색' }).fill('K구역 4열');
  await expect(dialog.getByRole('radio', { name: new RegExp(SEAT[CANCELLED]) })).toBeDisabled();
  await dialog.getByRole('radio', { name: new RegExp(SEAT[ENTERED]) }).check();
  await expect(dialog).toContainText('이미 입장한 티켓입니다');
  await dialog.getByRole('combobox', { name: '사유' }).selectOption({ label: '기타' });
  const record = dialog.getByRole('button', { name: '예외 통과 기록' });
  await expect(record).toBeEnabled();
  // 검색어를 바꿔 고른 티켓이 목록에서 사라지면 보이지 않는 티켓을 기록할 수 없다
  await dialog.getByRole('searchbox', { name: '좌석 표시 검색' }).fill('K구역 3열 5');
  await expect(record).toBeDisabled();
  await dialog.getByRole('searchbox', { name: '좌석 표시 검색' }).fill('K구역 4열');
  await dialog.getByRole('radio', { name: new RegExp(SEAT[ENTERED]) }).check();
  await record.click();
  await expect(verdict(page)).toContainText(SEAT[ENTERED]);
});

for (const [who, staff] of [['일반 스태프', {}], ['대리 승인 세션', { proxy: true }]]) {
  test(`O-T54 SW-07 ⑫ ${who}에게는 [예외 통과]·[확인 스캔]·[현장 관리]가 없다`, async ({ page }) => {
    await stage(page, { staff });
    await startShift(page);
    await expect(viewfinderText(page)).toBeVisible();
    for (const tool of leadTools(page)) await expect(tool).toHaveCount(0);
  });
}

for (const [name, size] of SIZES) {
  test(`O-T54 SW-07 ⑬ 책임자는 [예외 통과]·[확인 스캔]·[현장 관리]를 보고 누를 수 있다(${name})`, async ({ page }) => {
    await page.setViewportSize(size);
    await stage(page, { staff: LEAD });
    await startShift(page);
    const [override, verify, manage] = leadTools(page);
    await expect(manage).toBeVisible();
    await verify.click();
    await expect(page.getByRole('button', { name: '확인 스캔 대기(한 번)' })).toBeVisible();
    await override.click();
    await expect(overrideDialog(page)).toBeVisible();
  });
}

// ---- SW-08 확인 스캔 ----
test('O-T54 SW-08 ⑧ 확인 스캔은 이미 입장한 티켓도 통과와 입장 기록 안 함으로 보이고 다음 한 번만 적용되며 VERIFY로 올라간다', async ({ page }) => {
  const { s, wallet } = await stage(page, { staff: LEAD });
  await startShift(page);
  await page.getByRole('button', { name: '확인 스캔', exact: true }).click();
  await expect(page.getByRole('button', { name: '확인 스캔 대기(한 번)' })).toHaveAttribute('aria-pressed', 'true');
  await showTicket(page, wallet, ENTERED);
  await expect(verdict(page)).toContainText('통과');
  await expect(verdict(page)).toContainText('입장 기록 안 함');
  await expect(page.getByRole('button', { name: '확인 스캔', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await nextScan(page, s);
  await showTicket(page, wallet, ENTERED);
  await expect(verdict(page)).toContainText('이미 입장한 티켓입니다');
  await advance(page, s, 5_000);
  await expect.poll(() => scanBodies(s).map((b) => [b.method, b.result]).sort()).toEqual([['QR', 'REJECT'], ['VERIFY', 'PASS']]);
});

test('O-T54 SW-08 ⑪ 3초 안에 다시 읽혀 버린 같은 QR은 확인 스캔의 한 번을 쓰지 않는다', async ({ page }) => {
  const { wallet } = await stage(page, { staff: LEAD });
  await startShift(page);
  await expect.poll(() => page.evaluate(() => window.__decodes)).toBeGreaterThan(0); // 카메라가 켜져 읽기 시작한 뒤에 멈춘다
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1_000); // 이 뒤로는 시계를 민 만큼만 타이머가 돈다
  const raw = await ticketQr(page, wallet, ENTERED);
  await showText(page, raw);
  await page.clock.runFor(400);
  await expect(verdict(page)).toContainText('이미 입장한 티켓입니다');
  await page.getByRole('button', { name: '확인 스캔', exact: true }).click();
  await page.clock.runFor(2_000);
  await expect(verdict(page)).toHaveCount(0);
  // 첫 읽기 뒤 많아야 2.7초: 버린다
  await showText(page, raw);
  await page.clock.runFor(300);
  await expect.poll(() => page.evaluate(() => window.__qr)).toBeUndefined();
  await expect(verdict(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: '확인 스캔 대기(한 번)' })).toHaveAttribute('aria-pressed', 'true');
  // 3초가 지난 다음 읽기가 그 한 번이다
  await page.clock.runFor(700);
  await showText(page, raw);
  await page.clock.runFor(300);
  await expect(verdict(page)).toContainText('입장 기록 안 함');
});

test('O-T54 SW-08 ⑨ 확인 스캔을 켜고 60초 동안 찍지 않으면 저절로 풀려 입장 판정을 한다', async ({ page }) => {
  const { s, wallet } = await stage(page, { staff: LEAD });
  await startShift(page);
  await page.getByRole('button', { name: '확인 스캔', exact: true }).click();
  await expect(page.getByRole('button', { name: '확인 스캔 대기(한 번)' })).toBeVisible();
  await advance(page, s, 60_000);
  await expect(page.getByRole('button', { name: '확인 스캔', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await showTicket(page, wallet, T1);
  await expect(verdict(page)).toContainText('통과');
  await expect(verdict(page)).not.toContainText('입장 기록 안 함');
});

test('O-T54 SW-08 ⑩ 현장 관리의 [확인 스캔하기]는 확인 스캔을 켠 판정 화면으로 간다', async ({ page }) => {
  const { wallet } = await stage(page, { staff: LEAD, state: { flags: [flagOf(1)] } });
  await startShift(page);
  await goInApp(page, '/manage?live=1&tab=flags');
  await page.getByRole('button', { name: 'K구역 9열 1번 확인 스캔하기' }).click();
  await expect(page).toHaveURL(/\/scan\?.*live=1/);
  await expect(page.getByRole('button', { name: '확인 스캔 대기(한 번)' })).toHaveAttribute('aria-pressed', 'true');
  await showTicket(page, wallet, ENTERED);
  await expect(verdict(page)).toContainText('입장 기록 안 함');
});

// ---- SW-11 배치 바꾸기 ----
async function openDevices(page) {
  await startShift(page);
  await goInApp(page, '/manage?live=1&tab=devices');
  await expect(page.getByRole('cell', { name: '북문-08' })).toBeVisible();
}
async function choose(page, { device, zone, mode = '입장' }) {
  await page.getByRole('combobox', { name: '기기' }).selectOption({ label: device });
  await page.getByRole('combobox', { name: '구역' }).selectOption({ label: zone });
  await page.getByRole('combobox', { name: '모드' }).selectOption({ label: mode });
}
const placeButton = (page) => page.getByRole('button', { name: /배치합니다$/ });
const deviceRow = (page, name) => page.getByRole('row', { name: new RegExp(name) });

test('O-T54 SW-11 ② 기기·구역을 골라 배치를 바꾸면 그 기기의 판을 If-Match로 보내고 표가 새로 고쳐진다. 배치 없던 기기는 "0"이다', async ({ page }) => {
  const { s } = await stage(page, { staff: LEAD });
  await openDevices(page);
  await expect(deviceRow(page, '예비-09')).toContainText('배치 없음');
  await choose(page, { device: '북문-08', zone: '남문' });
  await placeButton(page).click();
  await expect(deviceRow(page, '북문-08')).toContainText('남문');
  await choose(page, { device: '예비-09', zone: '북문' });
  await placeButton(page).click();
  await expect(deviceRow(page, '예비-09')).toContainText('북문');
  expect(s.sent('placement').map((r) => [r.path.split('/').at(-1), r.ifMatch, r.body])).toEqual([
    [DEVICE_2, '"4"', { gateZone: '남문', mode: 'IN' }],
    [DEVICE_3, '"0"', { gateZone: '북문', mode: 'IN' }],
  ]);
});

test('O-T54 SW-11 ③ 412면 새 목록을 받아 다시 고르게 하고, 다음에는 새 판을 보낸다', async ({ page }) => {
  const { s } = await stage(page, { staff: LEAD });
  await openDevices(page);
  // 다른 책임자가 먼저 바꿨다
  s.fail.placement = (r) => (r.ifMatch === '"4"' ? { status: 412, type: 'precondition-failed' } : undefined);
  s.devices = s.devices.map((d) => (d.deviceId === DEVICE_2 ? { ...d, placement: { gateZone: '남문', mode: 'IN', version: 5 } } : d));
  await choose(page, { device: '북문-08', zone: '북문' });
  await placeButton(page).click();
  await expect(page.getByText('다른 책임자가 먼저 바꿨습니다. 새 목록에서 다시 고르세요')).toBeVisible();
  await expect(deviceRow(page, '북문-08')).toContainText('남문');
  await choose(page, { device: '북문-08', zone: '북문' });
  await placeButton(page).click();
  await expect(deviceRow(page, '북문-08')).toContainText('북문 ·');
  expect(s.sent('placement').map((r) => r.ifMatch)).toEqual(['"4"', '"5"']);
});

test('O-T54 SW-11 ④ 422·503이면 까닭을 보이고 표는 그대로다', async ({ page }) => {
  const { s } = await stage(page, { staff: LEAD, state: { reentryAllowed: true } });
  await openDevices(page);
  for (const [fail, text] of [
    [{ status: 422, type: 'placement-out-not-allowed' }, '재입장 불허 회차에서는 퇴장 모드를 쓸 수 없습니다'],
    [{ status: 503, type: 'scanner-auth-unavailable' }, '배치를 바꾸지 못했습니다'],
  ]) {
    s.fail.placement = fail;
    await choose(page, { device: '북문-08', zone: '북문', mode: '퇴장' });
    await placeButton(page).click();
    await expect(page.getByRole('alert').filter({ hasText: text })).toBeVisible();
    await expect(deviceRow(page, '북문-08')).toContainText('입장');
  }
});

for (const [allowed, label] of [[false, '불허 회차에서는 고를 수 없다'], [true, '허용 회차에서는 고를 수 있다']]) {
  test(`O-T54 SW-11 ⑤ 퇴장 모드는 재입장 ${label}`, async ({ page }) => {
    await stage(page, { staff: LEAD, state: { reentryAllowed: allowed } });
    await openDevices(page);
    const out = page.getByRole('combobox', { name: '모드' }).getByRole('option', { name: '퇴장' });
    if (allowed) await expect(out).toBeEnabled();
    else await expect(out).toBeDisabled();
  });
}

test('O-T54 SW-11 ⑥ 오프라인이면 마지막 목록을 남기고 배치 바꾸기를 막으며 까닭을 보인다', async ({ page }) => {
  const { s } = await stage(page, { staff: LEAD });
  await openDevices(page);
  await choose(page, { device: '북문-08', zone: '남문' });
  await expect(placeButton(page), '전제: 온라인이면 누를 수 있다').toBeEnabled();
  await setOffline(page, s, true);
  await expect(page.getByText('오프라인: 배치 변경·부스 허용은 연결된 뒤에 됩니다')).toBeVisible();
  await expect(page.getByRole('cell', { name: '북문-08' })).toBeVisible();
  await expect(placeButton(page)).toBeDisabled();
  expect(s.count('placement')).toBe(0);
});

// ---- SW-12 이상 표시 ----
test('O-T54 SW-12 ③ 이상 표시는 60초 변경분마다 다시 받고 100건이 넘어도 모두 보이며 종류를 우리말로 적는다', async ({ page }) => {
  const { s } = await stage(page, { staff: LEAD, state: { flags: [flagOf(1)] } });
  await startShift(page);
  await goInApp(page, '/sync?live=1');
  await expect(page.getByRole('row', { name: /K구역 9열 1번/ })).toContainText('취소 뒤 입장');
  s.flags = Array.from({ length: 101 }, (_, i) => flagOf(i + 1));
  await advance(page, s, 60_000);
  await expect(page.getByRole('row', { name: /K구역 9열 101번/ })).toBeVisible();
  await expect(page.getByText('AFTER_CANCEL')).toHaveCount(0);
});

test('O-T54 SW-12 ④ [지금 동기화]로 받은 변경분에 FLAG가 있으면 60초를 기다리지 않고 이상 표시를 다시 받는다', async ({ page }) => {
  const { s } = await stage(page, { staff: LEAD });
  await startShift(page);
  await goInApp(page, '/sync?live=1');
  s.flags = [flagOf(2, { kind: 'NO_EXIT' })];
  s.changes = [{ seq: 11, kind: 'FLAG', payload: { v: 1, flagId: 'flag-2', ticketId: T1, kind: 'NO_EXIT', status: 'OPEN' } }];
  await page.getByRole('button', { name: '지금 동기화' }).click();
  await expect(page.getByRole('row', { name: /K구역 9열 2번/ })).toContainText('퇴장 기록 없음');
});

test('O-T54 SW-12 ⑤ 현장 관리에서 처리한 결과가 근무 화면의 표에도 보인다', async ({ page }) => {
  const { s } = await stage(page, { staff: LEAD, state: { flags: [flagOf(1)] } });
  await startShift(page);
  await goInApp(page, '/manage?live=1&tab=flags');
  await page.getByRole('button', { name: 'K구역 9열 1번 정상 확인' }).click();
  await expect.poll(() => s.sent('resolution').map((r) => r.body.status)).toEqual(['OK']);
  await goInApp(page, '/sync?live=1');
  await expect(page.getByRole('row', { name: /K구역 9열 1번/ })).toContainText('정상');
});

test('O-T54 SW-12 ⑥ 현장 관리를 오프라인에서 열었다가 연결되면 누르지 않아도 저절로 받는다', async ({ page }) => {
  const { s } = await stage(page, { staff: LEAD });
  await startShift(page);
  await setOffline(page, s, true);
  await goInApp(page, '/manage?live=1&tab=devices');
  await expect(page.getByText('오프라인: 배치 변경·부스 허용은 연결된 뒤에 됩니다')).toBeVisible();
  await setOffline(page, s, false);
  await expect(page.getByRole('cell', { name: '북문-08' })).toBeVisible();
});

// ---- SW-13 퍼블리싱 값 없음 ----
/** fixtures/scanner.ts·manage-demo.ts·LoginScreen·SetupScreen·SystemScreen에 박힌 값. 무대의 값(바람·북문·K구역)과 겹치지 않는다 */
const PUBLISHED = ['하늘', '도윤', '동문', '스텔라', '피켓엔터', 'LUMEN', 'WDJB', 'KTNB', '82%', '48213', '48291', '+0.4초', '마지막 업로드 18:42', '18:41에', '18:41 수신', '18:44 수신', '18:44 허용', '대기 12', '12건', 'R구역', 'S구역', 'A구역', '40초 뒤', '12분 40초', '10/25', '13:30~22:00', '18초 뒤 자동으로'];
async function expectNoPublished(page, where) {
  const text = await page.locator('body').innerText();
  expect(PUBLISHED.filter((v) => text.includes(v)), where).toEqual([]);
}

for (const [name, size] of [['휴대폰', { width: 390, height: 844 }], ['태블릿', { width: 768, height: 1024 }]]) {
  test(`O-T54 SW-13 ⑤ 실제 연결의 모든 화면(${name})에 퍼블리싱 값이 없다`, async ({ page }) => {
    await page.setViewportSize(size);
    const { s, wallet } = await stage(page, { staff: LEAD, state: { flags: [flagOf(1)] } });
    await page.goto('/setup?live=1');
    await expect(startButton(page)).toBeEnabled();
    await expectNoPublished(page, '근무 준비 완료');
    await startButton(page).click();
    await expect(viewfinderText(page)).toBeVisible();
    await expectNoPublished(page, '판정');
    await showTicket(page, wallet, T1);
    await expect(verdict(page)).toBeVisible();
    await expectNoPublished(page, '판정 결과');
    await nextScan(page, s);
    await page.getByRole('button', { name: '예외 통과', exact: true }).click();
    await expect(overrideDialog(page)).toBeVisible();
    await expect(overrideDialog(page).getByRole('searchbox')).toHaveValue('');
    await expectNoPublished(page, '예외 통과');
    for (const [href, anchor] of [
      ['/sync?live=1', page.getByRole('heading', { name: '동기화 상태' })],
      ['/manage?live=1&tab=devices', page.getByRole('cell', { name: '북문-08' })],
      ['/manage?live=1&tab=flags', page.getByRole('button', { name: 'K구역 9열 1번 확인 스캔하기' })],
      ['/manage?live=1&tab=booth', page.getByRole('heading', { name: '부스 코드 찍기' })],
      ['/manage?live=1&tab=mine', page.getByRole('heading', { name: '내가 한 예외 통과' })],
      ['/error?live=1', page.getByRole('heading', { level: 1 })],
      ['/no-such-page?live=1', page.getByRole('heading', { name: '주소를 찾을 수 없습니다' })],
    ]) {
      await page.goto(href);
      await expect(anchor, href).toBeVisible();
      await expectNoPublished(page, href);
    }
    // 목록을 받는 중과 배치 없음
    let open;
    s.packageGate = new Promise((r) => (open = r));
    await page.goto('/setup?live=1');
    await expect.poll(() => s.log.at(-1).name).toBe('package');
    await expectNoPublished(page, '목록 받는 중');
    open();
    await expect(startButton(page)).toBeEnabled();
    s.fail.shift = { status: 409, type: 'no-placement' };
    await page.goto('/setup?live=1');
    // 책임자는 스스로 배치할 수 있다(ADR-0687)
    await expect(page.getByText('현장 관리에서 이 기기를 배치하세요')).toBeVisible();
    await expectNoPublished(page, '배치 없음');
  });
}

test('O-T54 SW-13 ⑥ 상태 띠는 로그인한 사람·역할·이 기기의 구역과 모드·실제 연결·실제 대기 수를 보인다', async ({ page }) => {
  const { s, wallet } = await stage(page, { staff: LEAD });
  await startShift(page);
  for (const text of ['바람', '현장 책임자', /^북문/, '입장', '온라인', '대기 0']) await expect(strip(page).getByText(text, { exact: typeof text === 'string' })).toBeVisible();
  await setOffline(page, s, true);
  await expect(strip(page).getByText(/^오프라인/)).toBeVisible();
  await showTicket(page, wallet, T1);
  await expect(strip(page).getByText('대기 1', { exact: true })).toBeVisible();
});

test('O-T54 SW-13 ⑦ 대리 승인 세션의 띠는 대리 권한을 보인다', async ({ page }) => {
  await stage(page, { staff: { proxy: true } });
  await startShift(page);
  await expect(strip(page).getByText('현장 스태프 권한(대리)')).toBeVisible();
});

/** 기다리는 새 판이 있는 서비스 워커 등록 대역(ServiceWorkerContainer의 쓰는 부분만) */
async function waitingUpdate(page) {
  await page.addInitScript(() => {
    const registration = Object.assign(new EventTarget(), { waiting: { postMessage() {} }, installing: null, active: {}, update: async () => undefined });
    const container = Object.assign(new EventTarget(), { ready: Promise.resolve(registration), controller: { postMessage() {} }, register: async () => registration, getRegistration: async () => registration });
    Object.defineProperty(Navigator.prototype, 'serviceWorker', { get: () => container, configurable: true });
  });
}
test('O-T54 SW-13 ⑧ 새 버전 안내는 기다리는 새 판이 있을 때만 나온다', async ({ page, context }) => {
  await stage(page);
  await page.goto('/setup?live=1');
  await expect(startButton(page)).toBeEnabled();
  await expect(page.getByText('새 앱 버전이 있습니다')).toHaveCount(0);

  const other = await context.newPage();
  await waitingUpdate(other);
  await stage(other);
  await other.goto('/setup?live=1');
  await expect(startButton(other)).toBeEnabled();
  await expect(other.getByText('새 앱 버전이 있습니다')).toBeVisible();
});

// ---- SW-14·15 로그인 화면 ----
async function loginStage(page, staff) {
  const wallet = await walletKey();
  await page.clock.install();
  await deviceStage(page);
  const s = await scannerServer(page, wallet, { staff, state: { login: { approve: false } } });
  await page.goto('/login?live=1');
  await expect.poll(() => s.count('authorize')).toBe(1);
  await expect(page.getByText('BCDF-GHJ1')).toBeVisible();
  return s;
}
async function approve(page, s) {
  s.login.approve = true;
  await advance(page, s, 5_000);
  await expect(page.getByRole('heading', { name: '로그인했습니다' })).toBeVisible();
}

test('O-T54 SW-14 ③ 승인되면 닉네임·역할·유효 끝을 보이고, 그 값이 근무 준비의 상태 띠까지 이어진다(새로고침 뒤에도)', async ({ page }) => {
  const s = await loginStage(page, LEAD);
  await expectNoPublished(page, '승인 대기');
  await approve(page, s);
  const main = page.getByRole('main');
  await expect(main).toContainText('바람');
  await expect(main).toContainText('현장 책임자');
  await expect(main).toContainText(`${kst(s.staff.validUntil)}까지`);
  await expectNoPublished(page, '승인 완료');
  await page.getByRole('link', { name: '근무 준비로 가기' }).click();
  await expect(startButton(page)).toBeEnabled();
  await expect(strip(page).getByText('바람', { exact: true })).toBeVisible();
  await page.reload();
  await expect(strip(page).getByText('바람', { exact: true })).toBeVisible();
});

test('O-T54 SW-14 ④ 대리 승인이면 책임자의 대리 승인과 일반 스태프 권한임을 보인다', async ({ page }) => {
  const s = await loginStage(page, { proxy: true });
  await approve(page, s);
  await expect(page.getByRole('main')).toContainText('바람(현장 책임자)의 대리 승인');
  await expect(page.getByRole('main')).toContainText('일반 스태프 권한');
});

test('O-T54 SW-15 ① 승인 화면의 [안전하게 로그아웃]은 세션을 지우고 새 확인 코드를 띄운다 [ASVS v5.0.0-7.4.4]', async ({ page }) => {
  const s = await loginStage(page);
  await approve(page, s);
  expect(await storedSessions(page)).toBe(1);
  s.login.approve = false;
  await page.getByRole('button', { name: '안전하게 로그아웃' }).click();
  await expect(page.getByText('BCDF-GHJ2')).toBeVisible();
  await expect(page.getByRole('heading', { name: '로그인했습니다' })).toHaveCount(0);
  expect(await storedSessions(page)).toBe(0);
  // 서버의 세션도 끝낸다. 토큰을 지운 뒤라 기기 증명만 싣는다(ADR-0524)
  await expect.poll(() => s.sent('signOut').map((r) => [r.method, r.path, r.authorization])).toEqual([['DELETE', `/v1/scanner/sessions/${s.sid}`, null]]);
  await page.goto('/setup?live=1');
  await expect(page).toHaveURL(/\/login/);
});

const INVALID = { status: 401, type: 'unauthorized', headers: { 'www-authenticate': 'DPoP error="invalid_token"' } };
for (const c of [
  { name: '역할 유효 끝이 지난 401로', until: 30 * 60_000, wait: 31 * 60_000, set: (s) => (s.fail.changes = INVALID), text: '근무 시간이 끝나 로그아웃되었습니다' },
  { name: '기기 폐기 변경분으로', until: HOUR, wait: 60_000, set: (s) => (s.changes = [{ seq: 11, kind: 'SESSION_TERMINATED', payload: { v: 1, deviceId: DEVICE, reason: 'DEVICE_REVOKED' } }]), text: '이 기기가 폐기되었습니다' },
  { name: '기기 폐기 403(확인 코드 요청도 403)으로', until: HOUR, wait: 60_000, set: (s) => (s.fail.changes = s.fail.authorize = { status: 403, type: 'device-revoked' }), text: '이 기기가 폐기되었습니다' },
  { name: 'IR-21 폐기가 아닌 까닭의 종료 변경분으로', until: HOUR, wait: 60_000, set: (s) => (s.changes = [{ seq: 11, kind: 'SESSION_TERMINATED', payload: { v: 1, deviceId: DEVICE, reason: 'SESSION_ENDED' } }]), text: '세션이 끝나 로그아웃되었습니다' },
  { name: '까닭을 모르는 401로', until: HOUR, wait: 60_000, set: (s) => (s.fail.changes = INVALID), text: '세션이 끝나 로그아웃되었습니다' },
]) {
  test(`O-T54 SW-15 ② ${c.name} 세션이 끝나면 로그인 화면이 그 까닭만 알린다`, async ({ page }) => {
    const { s } = await stage(page, { staff: { validUntil: new Date(Date.now() + c.until).toISOString() } });
    await startShift(page);
    c.set(s);
    await advance(page, s, c.wait);
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByText(c.text)).toBeVisible();
    for (const other of ['근무 시간이 끝나 로그아웃되었습니다', '이 기기가 폐기되었습니다', '세션이 끝나 로그아웃되었습니다'].filter((t) => t !== c.text)) {
      await expect(page.getByText(other).filter({ visible: true })).toHaveCount(0);
    }
  });
}

test('O-T54 SW-15 ③ SW-16 ④ 오프라인 로그아웃은 못 올린 건수를 적고, 로그인 화면에 있어도 연결되면 기기 인증만으로 올라간다', async ({ page }) => {
  const { s, wallet } = await stage(page);
  await startShift(page);
  await setOffline(page, s, true);
  await showTicket(page, wallet, T1);
  await expect(strip(page).getByText('대기 1', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '로그아웃' }).click();
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByText('올리지 못한 기록 1건')).toBeVisible();
  expect(s.count('scans')).toBe(0);
  expect(s.count('signOut')).toBe(0);
  await setOffline(page, s, false);
  await advance(page, s, 60_000);
  await expect.poll(async () => (await queued(page)).length).toBe(0);
  expect(s.sent('scans').map((r) => [r.authorization, r.body.map((b) => b.ticketId)])).toEqual([[null, [T1]]]);
  await expect.poll(() => s.sent('signOut').map((r) => r.path)).toEqual([`/v1/scanner/sessions/${s.sid}`]);
  await expect(page.getByText('올리지 못한 기록 1건')).toHaveCount(0);
});

// ---- SW-17 마감 보고 ----
const closing = (s) => s.sent('queueReport').filter((r) => r.authorization === null).map((r) => [r.path, r.body]);
const closed = (eventId) => [`/v1/scanner/queue-reports/${eventId}`, { pendingUploads: 0 }];
const minutes = async (page, s, n) => {
  for (let i = 0; i < n; i++) await advance(page, s, 60_000);
};
const inTenMinutes = () => Date.now() + 10 * 60_000;

for (const c of [
  // 배정 끝(validUntil, 1시간 뒤)보다 공연 종료 + 2시간이 먼저다
  { name: '공연 종료 2시간 뒤', make: () => ({ state: { endsAt: new Date(inTenMinutes() - 2 * HOUR).toISOString() } }), reload: false },
  { name: '공연 종료 시각을 모르면 배정의 끝, 새로고침 뒤에도', make: () => ({ staff: { validUntil: new Date(inTenMinutes()).toISOString() } }), reload: true },
]) {
  test(`O-T54 SW-17 ⑩ 로그아웃한 뒤 역할 유효 끝(${c.name})이 되면 기기 인증만으로 큐 비움 보고를 한 번 한다`, async ({ page }) => {
    const { s } = await stage(page, c.make());
    await startShift(page);
    await expect.poll(() => s.count('readiness')).toBe(1);
    await page.getByRole('button', { name: '로그아웃' }).click();
    await expect(page).toHaveURL(/\/login/);
    if (c.reload) await page.goto('/login?live=1');
    await minutes(page, s, 9);
    expect(closing(s)).toEqual([]);
    await minutes(page, s, 3);
    await expect.poll(() => closing(s)).toEqual([closed(EVENT)]);
    await minutes(page, s, 3);
    expect(closing(s)).toEqual([closed(EVENT)]);
  });
}

test('O-T54 SW-17 ⑪ 다음 회차로 로그인해 판정 화면에 있어도 지난 회차의 끝에 보고하며, 근무 준비를 두 번 한 회차도 한 번만 보고한다', async ({ page }) => {
  const { s } = await stage(page, { state: { endsAt: new Date(inTenMinutes() - 2 * HOUR).toISOString() } });
  await startShift(page);
  await expect.poll(() => s.count('readiness')).toBe(1);
  await startShift(page);
  await expect.poll(() => s.count('readiness')).toBe(2);
  s.eventId = OTHER_EVENT;
  s.endsAt = new Date(Date.now()).toISOString(); // 다음 회차의 역할 유효 끝은 2시간 뒤다
  await signIn(page, s);
  await startShift(page);
  await expect.poll(() => s.count('readiness')).toBe(3);
  await minutes(page, s, 9);
  expect(closing(s)).toEqual([]);
  await minutes(page, s, 3);
  await expect.poll(() => closing(s)).toEqual([closed(EVENT)]);
  await minutes(page, s, 3);
  expect(closing(s)).toEqual([closed(EVENT)]);
  await expect(page).toHaveURL(/\/scan/);
});

// ---- SW-19 QR로 읽기 ----
test('O-T54 SW-19 ④ 부스 탭은 틀린 QR을 알리고 계속 읽으며, 부스 QR을 읽으면 바로 확인한다. 손으로 넣는 길도 있다', async ({ page }) => {
  const { s, wallet } = await stage(page, { staff: LEAD });
  await startShift(page);
  await goInApp(page, '/manage?live=1&tab=booth');
  await expect.poll(async () => (await camera(page)).live).toBe(1);
  await showTicket(page, wallet, T1);
  await expect(page.getByText('부스 코드 QR이 아닙니다')).toBeVisible();
  expect(s.count('booth')).toBe(0);
  await showText(page, 'K7QD2M9X');
  await expect(page.getByText(/부스 허용 완료/)).toBeVisible();
  expect(s.sent('booth').map((r) => r.body)).toEqual([{ boothCode: 'K7QD2M9X' }]);
  await page.getByLabel('관객 화면의 부스 코드 8자').fill('ABCD2345');
  await page.getByRole('button', { name: '부스 코드 확인' }).click();
  await expect.poll(() => s.sent('booth').map((r) => r.body.boothCode)).toEqual(['K7QD2M9X', 'ABCD2345']);
});

test('O-T54 SW-19 ⑤ 등록 화면은 등록 QR을 읽어 입력 칸을 채우고(보내지는 않음), 틀린 QR은 알리고 계속 읽는다', async ({ page }) => {
  await page.clock.install();
  await deviceStage(page);
  const s = await scannerServer(page, await walletKey());
  await page.goto('/enroll?live=1');
  await expect.poll(async () => (await camera(page)).live).toBe(1);
  await showText(page, 'K7QD2M9X');
  await expect(page.getByText('기기 등록 QR이 아닙니다')).toBeVisible();
  await showText(page, 'https://scanner.peaket.example/enroll#code=KDTW-BMQX-HLRP');
  await expect(page.getByLabel('등록 코드')).toHaveValue('KDTW-BMQX-HLRP');
  expect(s.log.filter((r) => r.path === '/v1/scanner/device-enrollments')).toEqual([]);
});

test('O-T54 SW-19 ⑥ 부스 QR을 계속 대고 있어도 같은 코드는 한 번만 요청하고 허용 완료가 남으며, 다음 관객의 코드는 읽는다', async ({ page }) => {
  const { s } = await stage(page, { staff: LEAD });
  await startShift(page);
  const seen = new Set();
  let answer;
  const first = new Promise((r) => (answer = r));
  // 부스 코드는 한 번만 쓸 수 있다: 같은 코드의 두 번째 요청은 410이다
  s.fail.booth = async (r) => {
    if (seen.has(r.body.boothCode)) return { status: 410, type: 'booth-code-expired' };
    seen.add(r.body.boothCode);
    if (seen.size === 1) await first;
    return undefined;
  };
  await goInApp(page, '/manage?live=1&tab=booth');
  await expect.poll(async () => (await camera(page)).live).toBe(1);
  await holdText(page, 'K7QD2M9X');
  await expect.poll(() => s.count('booth')).toBe(1);
  await page.clock.runFor(1_000);
  expect(s.count('booth'), '답을 기다리는 동안').toBe(1);
  answer();
  await expect(page.getByText(/부스 허용 완료/)).toBeVisible();
  await page.clock.runFor(4_000);
  expect(s.count('booth'), '허용한 뒤').toBe(1);
  await expect(page.getByText(/부스 허용 완료/)).toBeVisible();
  await expect(page.getByText(/부스 코드가 만료되었습니다/)).toHaveCount(0);
  await holdText(page, 'ABCD2345');
  await expect.poll(() => s.sent('booth').map((r) => r.body.boothCode)).toEqual(['K7QD2M9X', 'ABCD2345']);
});

// ---- SW-20 판정 화면의 상태와 점검 ----
test('O-T54 SW-20 ② 오프라인이면 판정 화면에 마지막 변경분 뒤 지난 시간을 보이고 판정은 계속된다', async ({ page }) => {
  const { s, wallet } = await stage(page);
  await startShift(page);
  await setOffline(page, s, true);
  await advance(page, s, 3 * 60_000);
  await expect(page.getByRole('main').getByRole('status').filter({ hasText: /오프라인 · 마지막 변경분 3분 전/ })).toBeVisible();
  await showTicket(page, wallet, T1);
  await expect(verdict(page)).toContainText('통과');
});

test('O-T54 SW-20 ③ 연결은 되어도 변경분을 2분 넘게 못 받으면 판정 화면에 지연을 보이고, 받으면 사라진다', async ({ page }) => {
  const { s } = await stage(page);
  await startShift(page);
  const late = page.getByRole('main').getByText(/변경분 2분 넘게 못 받음/);
  s.fail.changes = { status: 503, type: 'scanner-auth-unavailable' };
  await advance(page, s, 60_000);
  await expect.poll(() => s.count('changes')).toBeGreaterThan(0);
  await expect(late).toHaveCount(0);
  await advance(page, s, 60_000);
  await advance(page, s, 60_000);
  await expect(late).toBeVisible();
  delete s.fail.changes;
  await advance(page, s, 60_000);
  await expect(late).toHaveCount(0);
});

test('O-T54 SW-20 ④ 태블릿 판정 화면은 이 기기의 최근 판정 10건을 새 것부터 보이고, 새로고침하면 남지 않는다', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 768, height: 1024 });
  const { s, wallet } = await stage(page);
  await startShift(page);
  const table = page.getByRole('table', { name: /최근 판정/ });
  const rows = table.locator('tbody tr');
  // 첫 판정만 통과이고 같은 티켓의 다음 열 번은 이미 입장이라 거부다
  for (let i = 0; i < 11; i++) {
    await showTicket(page, wallet, T1);
    await expect(verdict(page)).toContainText(i === 0 ? '통과' : '거부');
    if (i === 1) {
      await expect(rows).toHaveCount(2);
      await expect(rows.first()).toContainText('이미 입장한 티켓입니다');
      await expect(rows.first()).toContainText(SEAT[T1]);
      await expect(rows.last()).toContainText('통과');
    }
    await nextScan(page, s);
    await expect(verdict(page)).toHaveCount(0);
  }
  await expect(rows).toHaveCount(10);
  await expect(table).not.toContainText('통과');
  await page.goto('/scan?live=1');
  await expect(viewfinderText(page)).toBeVisible();
  await expect(page.getByRole('main').getByText(SEAT[T1])).toHaveCount(0);
});

test('O-T54 SW-20 ⑤ 기기 탭의 준비 점검 셋 가운데 모든 기기 준비는 서버 값이고, 나머지 둘은 책임자가 고른다', async ({ page }) => {
  const placed = (over) => ({ placement: { gateZone: '북문', mode: 'IN', version: 1 }, ready: true, pendingUploads: 0, ...over });
  const devices = [placed({ deviceId: DEVICE, name: '북문-07' }), placed({ deviceId: DEVICE_2, name: '북문-08', ready: false }), { deviceId: DEVICE_3, name: '예비-09', ready: false, pendingUploads: 0 }];
  const { s } = await stage(page, { staff: LEAD, state: { devices } });
  await openDevices(page);
  const all = page.getByRole('checkbox', { name: '모든 기기 준비' });
  await expect(all).not.toBeChecked();
  for (const name of ['예비 기기', '부스 회선']) {
    const box = page.getByRole('checkbox', { name });
    await expect(box).not.toBeChecked();
    await box.check();
    await expect(box).toBeChecked();
  }
  // 배치된 기기만 센다: 배치 없는 예비 기기가 준비 전이어도 켜진다
  s.devices = devices.map((d) => ({ ...d, ready: d.placement !== undefined }));
  await page.goto('/manage?live=1&tab=devices');
  await expect(all).toBeChecked();
  // 배치된 기기가 하나도 없으면 꺼짐이다
  s.devices = devices.map(({ placement: _, ...d }) => ({ ...d, ready: true }));
  await page.goto('/manage?live=1&tab=devices');
  await expect(page.getByRole('cell', { name: '북문-08' })).toBeVisible();
  await expect(all).not.toBeChecked();
});

// ---- SW-21 판정 시간 지표 ----
test('O-T54 SW-21 ⑥ 판정 시간을 60초마다 /_t/rum으로 보내고, 본문에 티켓·기기·계정·회차·세션·좌석 값이 없으며 실패해도 판정은 된다', async ({ page }) => {
  const { s, wallet } = await stage(page);
  const rum = [];
  let broken = true;
  await page.route('**/_t/rum', async (route) => {
    const samples = JSON.parse(route.request().postData());
    rum.push({ text: route.request().postData(), samples: samples.filter((x) => x.marks?.scan_judge_ms !== undefined), broken });
    return broken ? route.abort('connectionrefused') : route.fulfill({ status: 204 });
  });
  await startShift(page);
  await showTicket(page, wallet, T1);
  await expect(verdict(page)).toContainText('통과');
  await advance(page, s, 60_000);
  await expect.poll(() => rum.filter((r) => r.samples.length).length).toBeGreaterThan(0);
  broken = false;
  await showTicket(page, wallet, T2);
  await expect(verdict(page)).toContainText('통과');
  await advance(page, s, 60_000);
  // 실패한 첫 표본도 남아 있다가 함께 간다
  const received = () => rum.filter((r) => !r.broken).flatMap((r) => r.samples);
  await expect.poll(() => received().length).toBe(2);
  for (const x of received()) {
    expect(x).toMatchObject({ schemaVersion: 2, app: 'scanner', route: '/scan' });
    expect(Object.keys(x.marks)).toEqual(['scan_judge_ms']);
    expect(x.marks.scan_judge_ms).toBeGreaterThanOrEqual(0);
  }
  const text = rum.map((r) => r.text).join('\n');
  for (const secret of [T1, T2, DEVICE, EVENT, SESSION, s.staff.nickname, 'acc-1', SEAT[T1], SEAT[T2], tokenFor(EVENT).split('.')[2], '북문', wallet.keyId]) expect(text.includes(secret), secret).toBe(false);
});

// ---- SW-23 변경분 이어 받기 ----
test('O-T54 SW-23 ① 변경분에 hasMore가 있으면 60초를 기다리지 않고 남은 쪽을 이어 받아 반영한다', async ({ page }) => {
  const entry = (seq, ticketId) => ({ seq, kind: 'SCAN_STATE', payload: { v: 1, ticketId, direction: 'IN', scannedAtDevice: new Date(Date.now() - 30_000).toISOString(), gateZone: '북문', deviceId: DEVICE_2 } });
  const { s, wallet } = await stage(page, { state: { changesPageSize: 1 } });
  await startShift(page);
  s.changes = [entry(11, T1), entry(12, T2), entry(13, T3)];
  await advance(page, s, 60_000);
  await expect.poll(() => s.sent('changes').map((r) => r.query.after)).toEqual(['10', '11', '12']);
  await showTicket(page, wallet, T3);
  await expect(verdict(page)).toContainText('이미 입장한 티켓입니다');
});

test('O-T54 SW-23 ② 변경분에 읽지 못한 키가 있으면 다음 동기화에 전체 목록을 다시 받는다', async ({ page }) => {
  const { s } = await stage(page);
  await startShift(page);
  s.changes = [{ seq: 11, kind: 'KEY_REGISTERED', payload: { v: 1, ticketId: T1, keyId: 'ldN7EyqkmYs' } }];
  const packages = s.count('package');
  await advance(page, s, 60_000);
  await expect.poll(() => s.count('changes')).toBe(1);
  await advance(page, s, 60_000);
  await expect.poll(() => s.count('package')).toBe(packages + 1);
  // 목록을 다시 받은 뒤에는 되풀이하지 않는다
  s.changes = [];
  s.lastSeq = 11;
  await advance(page, s, 60_000);
  await expect.poll(() => s.count('changes')).toBeGreaterThan(1);
  expect(s.count('package')).toBe(packages + 1);
});

// ---- SW-22 운영 응답 헤더 ----
test("O-T54 SW-22 ⑤ 운영 헤더(staticAppHeaders('scanner'))를 실어도 로그인·근무 준비·판정 화면이 뜨고 카메라와 Worker가 돌며 CSP 위반이 없다 [ASVS v5.0.0-3.4.3]", async ({ page, baseURL }) => {
  const headers = staticAppHeaders('scanner');
  const applied = [];
  await page.route(`${baseURL}/**`, async (route) => {
    const response = await route.fetch();
    applied.push(route.request().resourceType());
    await route.fulfill({ response, headers: { ...response.headers(), ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])) } });
  });
  // 화면의 위반 사건과, 화면 밖(Worker)의 위반까지 잡는 콘솔 글
  const violations = [];
  await page.exposeFunction('__cspViolation', (v) => void violations.push(v));
  await page.addInitScript(() => document.addEventListener('securitypolicyviolation', (e) => window.__cspViolation(`${e.effectiveDirective} ${e.blockedURI}`)));
  page.on('console', (m) => {
    if (/Content Security Policy|Permissions policy/i.test(m.text())) violations.push(m.text());
  });

  const wallet = await walletKey();
  await page.clock.install();
  await deviceStage(page, { realDecode: true });
  const s = await scannerServer(page, wallet);
  const response = await page.goto('/login?live=1');
  expect(response.headers()['content-security-policy']).toBe(headers['Content-Security-Policy']);
  await expect(page.getByText('BCDF-GHJ1')).toBeVisible();
  await signIn(page, s);
  await startShift(page);
  await expect.poll(async () => (await camera(page)).live).toBe(1);
  // 진짜 디코더가 가짜 카메라 영상을 읽고 'QR 없음'으로 답한다('wasm-unsafe-eval'이나 worker-src가 막히면 이 답이 오지 않는다)
  await expect.poll(() => page.evaluate(() => window.__decodeReplies)).toContain('EMPTY');
  await showTicket(page, wallet, T1);
  await expect(verdict(page)).toContainText('통과');
  expect(applied).toEqual(expect.arrayContaining(['document', 'script', 'stylesheet']));
  expect(violations).toEqual([]);
});

// ---- 앱 구현 리뷰 재현(계획 '### 구현 리뷰' 앱, 고칠 방향은 §2 '앱 구현 리뷰 뒤 정한 것') ----
const SESSION_B = '0190f3a1-7c2e-7a00-8000-000000054007';
/** 책임자가 로그인한 채 로그인 화면으로 돌아오고, 다른 스태프가 승인한다 */
async function takeOver(page) {
  const { s, wallet } = await stage(page, { staff: LEAD });
  await startShift(page);
  await goInApp(page, '/login?live=1');
  await expect(page.getByText('BCDF-GHJ1')).toBeVisible();
  s.staff = staffOf({ nickname: '구름' });
  s.sid = SESSION_B;
  await approve(page, s);
  return { s, wallet };
}

test('O-T54 SW-13 IR-10 ① 로그인한 채 다른 스태프가 승인하면 근무 화면·권한·기록의 세션이 모두 새 스태프 것이다', async ({ page }) => {
  const { wallet } = await takeOver(page);
  await page.getByRole('link', { name: '근무 준비로 가기' }).click();
  await expect(startButton(page)).toBeEnabled();
  await expect(strip(page).getByText('구름', { exact: true })).toBeVisible();
  await expect(strip(page).getByText('바람', { exact: true })).toHaveCount(0);
  await startButton(page).click();
  await expect(viewfinderText(page)).toBeVisible();
  for (const tool of leadTools(page)) await expect(tool).toHaveCount(0);
  await showTicket(page, wallet, T1);
  await expect(verdict(page)).toContainText('통과');
  await expect.poll(async () => (await queued(page)).map((b) => b.scannerSessionId)).toEqual([SESSION_B]);
});

test('O-T54 SW-15 IR-10 ② 로그인한 채 승인한 화면의 [안전하게 로그아웃]은 돌던 앞 세션도 끝낸다 [ASVS v5.0.0-7.4.4]', async ({ page }) => {
  const { s } = await takeOver(page);
  s.login.approve = false;
  await page.getByRole('button', { name: '안전하게 로그아웃' }).click();
  await expect(page.getByText('BCDF-GHJ2')).toBeVisible();
  expect(await storedSessions(page)).toBe(0);
  await goInApp(page, '/scan?live=1');
  await expect(page).toHaveURL(/\/login/);
  await expect(viewfinderText(page)).toHaveCount(0);
});

const entered = (seq, ticketId) => ({ seq, kind: 'SCAN_STATE', payload: { v: 1, ticketId, direction: 'IN', scannedAtDevice: new Date(Date.now() - 30_000).toISOString(), gateZone: '북문', deviceId: DEVICE_2 } });
const enteredIds = async (page) => (await storeRows(page, 'entryState')).map((r) => r.ticketId).sort();

test('O-T54 SW-20 IR-11 ① 통과 한 번이 티켓·키·폐기 목록에 쓰지 않는다(IndexedDB)', async ({ page }) => {
  await packageStoreStage(page);
  const { wallet } = await stage(page);
  await startShift(page);
  await page.evaluate(() => void (window.__idb.writes.length = 0));
  await showTicket(page, wallet, T1);
  await expect(verdict(page)).toContainText('통과');
  await expect.poll(() => enteredIds(page)).toEqual([T1, ENTERED].sort());
  expect(await page.evaluate(() => [...new Set(window.__idb.writes)].sort())).toEqual(['put entryState', 'put meta']);
});

const flagged = (seq, ticketId) => ({ seq, kind: 'TICKET_STATUS', payload: { v: 1, ticketId, status: 'FLAGGED', version: 1 } });

test('O-T54 SW-20 IR-11 ② 변경분 저장이 쓰는 줄은 바뀐 만큼이고 목록 크기에 비례하지 않는다', async ({ page }) => {
  await packageStoreStage(page);
  const { s } = await stage(page);
  for (let i = 0; i < 300; i++) s.tickets.push({ ticketId: `0190f3a1-7c2e-7a00-8b2a-1${String(i).padStart(11, '0')}`, seatLabel: `M구역 1열 ${i + 1}번` });
  await startShift(page);
  expect((await storeRows(page, 'tickets')).length, '전제: 큰 목록').toBe(305);
  await page.evaluate(() => void (window.__idb.writes.length = 0));
  s.changes = [entered(11, T2), flagged(12, T3)];
  await advance(page, s, 60_000);
  await expect.poll(async () => (await storeRows(page, 'cursor')).map((r) => r.lastSeq)).toEqual([12]);
  const writes = await page.evaluate(() => window.__idb.writes);
  const to = (store) => writes.filter((w) => w.endsWith(` ${store}`));
  expect({ tickets: to('tickets'), entryState: to('entryState'), revoked: to('revoked') }).toEqual({ tickets: ['put tickets'], entryState: ['put entryState'], revoked: [] });
  // 바뀐 티켓의 키는 하나다. 지우고 다시 써도 두 번이다
  expect(to('keys').length).toBeLessThanOrEqual(2);
  expect(to('keys')).not.toContain('clear keys');
});

test('O-T54 SW-20 IR-11 ⑥ 변경분 저장과 겹친 통과는 큐와 입장 상태에 남고 변경분도 모두 남는다', async ({ page }) => {
  await packageStoreStage(page);
  const { s, wallet } = await stage(page);
  await startShift(page);
  await page.evaluate(() => window.__idb.hold());
  await page.evaluate(() => void (window.__idb.scopes.length = 0));
  s.changes = [entered(11, T2), flagged(12, T3)];
  await advance(page, s, 60_000);
  // 앱의 목록 저장이 tickets를 기다리기 시작했다. Chromium은 한 DB의 쓰기를 하나씩만 돌리므로 통과의 쓰기도 그 뒤에 선다
  await expect.poll(() => page.evaluate(() => window.__idb.scopes.some((x) => x.includes('tickets')))).toBe(true);
  await showTicket(page, wallet, T1);
  await expect.poll(() => page.evaluate(() => window.__qr)).toBeUndefined();
  await page.evaluate(() => window.__idb.release());
  await expect(verdict(page)).toContainText('통과');
  await expect.poll(async () => (await queued(page)).map((b) => b.ticketId)).toEqual([T1]);
  await expect.poll(() => enteredIds(page)).toEqual([T1, T2, ENTERED].sort());
  await expect.poll(async () => (await storeRows(page, 'cursor')).map((r) => r.lastSeq)).toEqual([12]);
  expect((await storeRows(page, 'tickets')).find((t) => t.ticketId === T3).status).toBe('FLAGGED');
});

test('O-T54 SW-23 IR-11 ③ 여러 쪽의 변경분은 모아서 한 번 저장한다', async ({ page }) => {
  await packageStoreStage(page);
  const { s } = await stage(page, { state: { changesPageSize: 1 } });
  await startShift(page);
  await page.evaluate(() => void (window.__idb.writes.length = 0));
  s.changes = [entered(11, T1), entered(12, T2), entered(13, T3)];
  await advance(page, s, 60_000);
  await expect.poll(async () => (await storeRows(page, 'cursor')).map((r) => r.lastSeq)).toEqual([13]);
  expect(s.count('changes')).toBe(3);
  expect(await page.evaluate(() => window.__idb.writes.filter((w) => w === 'put cursor').length)).toBe(1);
});

test('O-T54 SW-23 IR-11 RV-30 ④ 쪽과 쪽 사이에 끝난 통과를 잃지 않는다', async ({ page }) => {
  const { s, wallet } = await stage(page, { state: { changesPageSize: 1 } });
  await startShift(page);
  let answer;
  const second = new Promise((r) => (answer = r));
  s.fail.changes = async (r) => (r.query.after === '11' ? (await second, undefined) : undefined);
  s.changes = [entered(11, T2), entered(12, T3)];
  await advance(page, s, 60_000);
  await expect.poll(() => s.sent('changes').map((r) => r.query.after)).toEqual(['10', '11']);
  await showTicket(page, wallet, T1);
  await expect(verdict(page)).toContainText('통과');
  answer();
  await expect.poll(async () => (await storeRows(page, 'cursor')).map((r) => r.lastSeq)).toEqual([12]);
  await expect.poll(() => enteredIds(page)).toEqual([T1, T2, T3, ENTERED].sort());
  await nextScan(page, s);
  await showTicket(page, wallet, T1);
  await expect(verdict(page)).toContainText('이미 입장한 티켓입니다');
});

test('O-T54 SW-20 IR-11 RV-29 ⑤ 목록을 저장하다 어느 표에서 앱이 닫혀도, 다시 켜면 이 기기가 통과시킨 티켓을 이미 입장으로 안다', async ({ page }) => {
  test.setTimeout(90_000);
  await packageStoreStage(page);
  const { s, wallet } = await stage(page);
  await startShift(page);
  await showTicket(page, wallet, T1);
  await expect(verdict(page)).toContainText('통과');
  await expect.poll(() => enteredIds(page)).toEqual([T1, ENTERED].sort());
  // 끊지 않은 저장 한 번으로, 변경분 저장이 실제로 쓰는 표를 알아낸다(표 구성은 구현이 정한다)
  await page.evaluate(() => void (window.__idb.writes.length = 0));
  // T2의 입장 시각을 바퀴마다 늦춰, 바뀐 줄만 쓰는 구현도 같은 표에 다시 쓰게 한다
  const changesAt = (round) => {
    const scan = entered(11, T2);
    scan.payload.scannedAtDevice = new Date(Date.now() + round * 1_000).toISOString();
    return [scan, flagged(12, T3)];
  };
  s.changes = changesAt(0);
  await advance(page, s, 60_000);
  await expect.poll(async () => (await storeRows(page, 'cursor')).map((r) => r.lastSeq)).toEqual([12]);
  await expect.poll(() => enteredIds(page)).toEqual([T1, T2, ENTERED].sort());
  const written = await page.evaluate(() => [...new Set(window.__idb.writes.map((w) => w.split(' ')[1]))]);
  expect(written).toContain('tickets');
  for (const [i, store] of written.entries()) {
    await test.step(`${store}에 쓰다 닫힘`, async () => {
      // 다시 켜면 서버의 목록(번호 10)부터 받으므로 같은 변경분이 다시 온다
      await page.goto('/setup?live=1');
      await expect(startButton(page)).toBeEnabled();
      await page.evaluate((name) => void (window.__idb.cutAt = name), store);
      s.changes = changesAt(i + 1);
      await advance(page, s, 60_000);
      await expect.poll(() => page.evaluate(() => window.__idb.cut)).toBe(true);
      // 서버의 목록에는 T1의 입장이 없다(다른 기기도 서버도 아직 모르는 통과)
      await page.goto('/setup?live=1');
      await expect(startButton(page)).toBeEnabled();
      await startButton(page).click();
      await showTicket(page, wallet, T1);
      await expect(verdict(page)).toContainText('이미 입장한 티켓입니다');
    });
  }
});

test('O-T54 SW-08 IR-13 RV-34 ⑤ 디코딩하는 사이 확인 스캔을 켜도 켜기 전에 뜬 프레임은 입장 기록으로 남고 대기는 그대로다', async ({ page }) => {
  const { wallet } = await stage(page, { staff: LEAD });
  await startShift(page);
  await expect.poll(() => page.evaluate(() => window.__decodes)).toBeGreaterThan(0); // 카메라가 켜져 읽기 시작한 뒤에 멈춘다
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1_000); // 이 뒤로는 시계를 민 만큼만 타이머가 돈다
  await page.evaluate(() => void (window.__holdDecode = true));
  await showTicket(page, wallet, T1);
  await expect
    .poll(async () => {
      await page.clock.runFor(150);
      return page.evaluate(() => typeof window.__releaseDecode);
    })
    .toBe('function');
  await page.clock.runFor(100);
  await page.getByRole('button', { name: '확인 스캔', exact: true }).click();
  await page.clock.runFor(100);
  await page.evaluate(() => window.__releaseDecode());
  await expect(verdict(page)).toContainText('통과');
  await expect(verdict(page)).not.toContainText('입장 기록 안 함');
  expect((await queued(page)).map((b) => b.method)).toEqual(['QR']);
  await expect(page.getByRole('button', { name: '확인 스캔 대기(한 번)' })).toHaveAttribute('aria-pressed', 'true');
});

test('O-T54 SW-08 IR-13 ④ 다시 찍기로 끝난 확인 스캔은 처음 켠 때부터 60초에 풀리고, 화면의 대기 표시와 실제 판정이 같다', async ({ page }) => {
  // 목록이 모르는 티켓 상태는 '다시 찍기'다(offline-gate §6.4 3)
  const { s, wallet } = await stage(page, { staff: LEAD, state: { tickets: [{ ticketId: T1 }, { ticketId: T3, status: 'SOMETHING_NEW' }] } });
  await startShift(page);
  await page.getByRole('button', { name: '확인 스캔', exact: true }).click();
  await advance(page, s, 40_000);
  await showTicket(page, wallet, T3);
  await expect(verdict(page)).toContainText('다시 찍어 주세요');
  await expect(page.getByRole('button', { name: '확인 스캔 대기(한 번)' })).toHaveAttribute('aria-pressed', 'true');
  await nextScan(page, s);
  await advance(page, s, 17_000); // 켠 지 60.1초
  await expect(page.getByRole('button', { name: '확인 스캔', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await showTicket(page, wallet, T1);
  await expect(verdict(page)).toContainText('통과');
  await expect(verdict(page)).not.toContainText('입장 기록 안 함');
  await expect.poll(async () => (await queued(page)).map((b) => b.method)).toEqual(['QR']);
});

test('O-T54 SW-03 IR-15 ① 근무 준비가 답하지 않으면 10초 뒤 저장한 목록으로 판정을 연다', async ({ page }) => {
  const { s, wallet } = await stage(page);
  await startShift(page);
  s.fail.shift = () => new Promise(() => undefined);
  const before = s.count('shift');
  await page.goto('/setup?live=1');
  await expect.poll(() => s.count('shift')).toBe(before + 1);
  await expect(startButton(page)).toBeDisabled();
  await advance(page, s, 10_000);
  await expect(startButton(page)).toBeEnabled();
  await startButton(page).click();
  await showTicket(page, wallet, T1);
  await expect(verdict(page)).toContainText('통과');
});

test('O-T54 SW-16 IR-15 ② 답하지 않는 업로드는 20초 뒤 잠금을 놓아, 로그아웃한 뒤 기기 인증으로 다시 올라간다', async ({ page }) => {
  const { s, wallet } = await stage(page);
  await startShift(page);
  s.fail.scans = (r) => (r.authorization ? new Promise(() => undefined) : undefined);
  await showTicket(page, wallet, T1);
  await expect(verdict(page)).toContainText('통과');
  await advance(page, s, 5_000);
  await expect.poll(() => s.count('scans')).toBe(1);
  await page.getByRole('button', { name: '로그아웃' }).click();
  await advance(page, s, 10_000); // 로그아웃이 기다리는 한도
  await expect(page).toHaveURL(/\/login/);
  await expect
    .poll(async () => {
      await advance(page, s, 10_000);
      return (await queued(page)).length;
    }, { timeout: 20_000, intervals: [100] })
    .toBe(0);
  expect(s.sent('scans').at(-1).authorization).toBeNull();
});

test('O-T54 SW-03 IR-17 근무 준비는 받았는데 목록만 5xx면 저장한 목록에 새 배치를 써서 판정한다', async ({ page }) => {
  const { s, wallet } = await stage(page);
  await startShift(page);
  s.placement = { gateZone: '남문', mode: 'IN', version: 5 };
  s.fail.package = { status: 503, type: 'scanner-auth-unavailable' };
  await page.goto('/setup?live=1');
  await expect(startButton(page)).toBeEnabled();
  await expect(strip(page).getByText(/^남문/)).toBeVisible();
  await startButton(page).click();
  await showTicket(page, wallet, T1);
  await expect(verdict(page)).toContainText('다른 게이트 티켓입니다(북문)');
});

test('O-T54 SW-12 IR-19 ① 가로 배치에서 보고 있던 이상 표시는 새 표시가 앞에 끼어도 그대로다', async ({ page }) => {
  await page.setViewportSize({ width: 780, height: 360 });
  const { s } = await stage(page, { staff: LEAD, state: { flags: [flagOf(1), flagOf(2)] } });
  await startShift(page);
  await goInApp(page, '/manage?live=1&tab=flags');
  const shown = (n) => page.getByRole('heading', { name: `K구역 9열 ${n}번`, exact: true });
  await expect(shown(1)).toBeVisible();
  s.flags = [flagOf(3), ...s.flags];
  await advance(page, s, 60_000);
  await expect(page.getByRole('button', { name: /K구역 9열 3번 취소 뒤 입장/ })).toBeVisible();
  await expect(shown(1)).toBeVisible();
  await expect(shown(3)).toHaveCount(0);
  await page.getByRole('button', { name: 'K구역 9열 1번 정상 확인' }).click();
  await expect.poll(() => s.sent('resolution').map((r) => r.path.split('/').at(-2))).toEqual(['flag-1']);
});

test('O-T54 SW-12 IR-19 ② 처리하기 직전에 시작한 다시 받기가 늦게 끝나도 처리 결과를 덮지 않는다(현장 관리와 근무 화면)', async ({ page }) => {
  const { s } = await stage(page, { staff: LEAD, state: { flags: [flagOf(1), flagOf(2)] } });
  await startShift(page);
  await goInApp(page, '/manage?live=1&tab=flags');
  const resolve = page.getByRole('button', { name: 'K구역 9열 1번 정상 확인' });
  await expect(resolve).toBeVisible();
  // 60초 갱신의 이상 표시 답을 붙든다. 답은 요청을 받은 때의 값(둘 다 처리 전)이다
  let holding = true;
  let held = 0;
  let answer;
  const late = new Promise((r) => (answer = r));
  s.fail.flags = async () => {
    if (!holding) return undefined;
    held += 1;
    await late;
    return undefined;
  };
  await advance(page, s, 60_000);
  await expect.poll(() => held).toBeGreaterThan(0);
  holding = false;
  await resolve.click();
  await expect.poll(() => s.sent('resolution').length).toBe(1);
  await expect(resolve).toHaveCount(0);
  let answered = 0;
  page.on('requestfinished', (r) => void (/\/flags(\?|$)/.test(r.url()) && r.method() === 'GET' && (answered += 1)));
  answer();
  await expect.poll(() => answered).toBeGreaterThanOrEqual(held);
  // 받은 답이 화면에 닿도록 두 번 그린 뒤에 본다
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await expect(resolve).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'K구역 9열 2번 정상 확인' })).toBeVisible();
  await goInApp(page, '/sync?live=1');
  await expect(page.getByRole('row', { name: /K구역 9열 1번/ })).toContainText('정상');
});

test('O-T54 SW-14 IR-20 승인 뒤 근무 준비로 가면 초점이 새 화면의 h1에 있다', async ({ page }) => {
  const s = await loginStage(page);
  await approve(page, s);
  await page.getByRole('link', { name: '근무 준비로 가기' }).click();
  await expect(startButton(page)).toBeEnabled();
  await expect(page.getByRole('heading', { level: 1, name: '근무 준비' })).toBeFocused();
  // 한 번만 옮긴다: 60초 갱신으로 다시 그려도 사람이 옮긴 초점을 빼앗지 않는다
  await startButton(page).focus();
  const before = s.count('changes');
  await advance(page, s, 60_000);
  await expect.poll(() => s.count('changes')).toBeGreaterThan(before);
  await expect(startButton(page)).toBeFocused();
});

test('O-T54 SW-05 IR-22 ① 판정 Worker 스크립트를 받지 못하면 일반 스태프는 카메라 고장 안내를 본다', async ({ page }) => {
  const asked = [];
  await page.route(/\/assets\/scan\.worker[^/]*\.js$/, (route) => {
    asked.push(route.request().url());
    return route.fulfill({ status: 404, body: '' });
  });
  await stage(page);
  await startShift(page);
  await expect.poll(() => asked.length, 'Worker 요청을 실제로 막았다').toBeGreaterThan(0);
  await expect(page.getByRole('heading', { name: '예비 기기로 바꾸거나 현장 책임자를 부르세요' })).toBeVisible();
});

test('O-T54 SW-05 IR-22 ② 쓰던 중에 판정 Worker가 죽으면 책임자는 예외 통과 입력을 본다', async ({ page }) => {
  await stage(page, { staff: LEAD });
  await startShift(page);
  await expect.poll(() => page.evaluate(() => window.__decodes)).toBeGreaterThan(0);
  await page.evaluate(() => window.__workers.at(-1).dispatchEvent(new Event('error')));
  await expect(page.getByRole('heading', { name: '예외 통과' })).toBeVisible();
});

// ---- IR-23 전체 목록을 다시 받을 때의 배치 ----
/** 책임자가 이 기기를 남문으로 옮겼고, 서버의 목록 번호가 그 변경분(11)보다 뒤다. 그 변경분은 다시 오지 않는다 */
function movedToSouth(s) {
  s.placement = { gateZone: '남문', mode: 'IN', version: 4 };
  s.changes = [{ seq: 11, kind: 'PLACEMENT', payload: { v: 1, deviceId: DEVICE, gateZone: '남문', mode: 'IN', version: 4 } }];
  s.lastSeq = 12;
}
/** 업로드 답이 전체 다시 받기를 알린 뒤, 다음 동기화 전에 배치가 바뀐다 */
async function resyncDue(page) {
  const { s, wallet } = await stage(page);
  await startShift(page);
  s.resyncRequired = true;
  await showTicket(page, wallet, T1);
  await expect(verdict(page)).toContainText('통과');
  await advance(page, s, 5_000);
  await expect.poll(async () => (await queued(page)).length).toBe(0);
  s.resyncRequired = false;
  movedToSouth(s);
  return { s, wallet, packages: s.count('package') };
}
/** 새 배치(남문)로 판정한다: 띠의 구역과 북문 티켓의 거부 */
async function expectSouth(page, wallet) {
  await expect(strip(page).getByText(/^남문/)).toBeVisible();
  await showTicket(page, wallet, T2);
  await expect(verdict(page)).toContainText('다른 게이트 티켓입니다(북문)');
}

test('O-T54 SW-23 IR-23 ① 업로드 답이 알린 전체 다시 받기는 목록 뒤에 근무 준비도 받아, 그 사이 바뀐 배치로 판정한다', async ({ page }) => {
  const { s, wallet, packages } = await resyncDue(page);
  const from = s.log.length;
  await advance(page, s, 60_000);
  await expect.poll(() => s.count('package')).toBe(packages + 1);
  await expectSouth(page, wallet);
  const order = s.log.slice(from).map((r) => r.name);
  expect(order.slice(order.indexOf('package') + 1), '목록 뒤에 받은 근무 준비').toContain('shift');
});

test('O-T54 SW-03 IR-23 ② 오프라인으로 뜬 기기는 연결된 뒤 첫 목록이 5xx였어도, 목록을 받으면 새 배치로 판정한다', async ({ page }) => {
  const { s, wallet } = await stage(page);
  await startShift(page);
  s.offline = true;
  await page.goto('/setup?live=1');
  await expect(startButton(page)).toBeEnabled();
  await startButton(page).click();
  await expect(viewfinderText(page)).toBeVisible();
  movedToSouth(s);
  s.fail.package = { status: 503, type: 'scanner-auth-unavailable' };
  s.offline = false;
  const packages = s.count('package');
  await advance(page, s, 60_000);
  await expect.poll(() => s.count('package')).toBeGreaterThan(packages);
  delete s.fail.package;
  await advance(page, s, 60_000);
  await expectSouth(page, wallet);
});

test('O-T54 SW-23 IR-23 ③ 목록 뒤의 근무 준비가 5xx면 새 목록은 쓰고, 다음 동기화가 이어 배치까지 받으며, 끝난 뒤에는 되풀이하지 않는다', async ({ page }) => {
  const { s, wallet, packages } = await resyncDue(page);
  s.tickets = s.tickets.map((t) => (t.ticketId === T3 ? { ...t, status: 'REFUNDED' } : t));
  s.fail.shift = { status: 503, type: 'scanner-auth-unavailable' };
  const shifts = s.count('shift');
  await advance(page, s, 60_000);
  await expect.poll(() => s.count('package')).toBe(packages + 1);
  await expect.poll(() => s.count('shift')).toBeGreaterThan(shifts);
  await showTicket(page, wallet, T3);
  await expect(verdict(page)).toContainText('취소되었거나 무효가 된 티켓입니다');
  delete s.fail.shift;
  await advance(page, s, 60_000);
  await expectSouth(page, wallet);
  const done = s.count('package');
  const changes = s.count('changes');
  await advance(page, s, 60_000);
  await expect.poll(() => s.count('changes')).toBeGreaterThan(changes);
  expect(s.count('package')).toBe(done);
});

for (const c of [
  { name: '409 no-placement', fail: { status: 409, type: 'no-placement' }, text: '현장 책임자에게 기기 배치를 요청하세요' },
  { name: '403', fail: { status: 403, type: 'scanner-event-mismatch' }, text: '이 회차 목록을 받을 수 없습니다' },
]) {
  test(`O-T54 SW-02 IR-23 ④ 목록 뒤의 근무 준비가 ${c.name}이면 판정을 닫고 근무 준비 화면이 까닭을 보인다`, async ({ page }) => {
    const { s } = await resyncDue(page);
    s.fail.shift = c.fail;
    await advance(page, s, 60_000);
    await expect(page.getByText('준비 안 됨')).toBeVisible();
    await expect(viewfinderText(page)).toHaveCount(0);
    await expect.poll(async () => (await camera(page)).live).toBe(0);
    await goInApp(page, '/setup?live=1');
    await expect(page.getByRole('main').getByText(c.text)).toBeVisible();
    await expect(startButton(page).and(page.locator(':enabled:not([aria-disabled="true"])'))).toHaveCount(0);
  });
}

// ---- IR-24 배치의 판을 무엇과 견주는가 ----
/** 앞 세션이 북문·판 5를 저장한 기기를 폐기하고 다시 등록해, 같은 회차의 배치가 남문·판 1부터 다시 시작했다 */
async function reEnrolled(page) {
  const { s, wallet } = await stage(page, { state: { placement: { gateZone: '북문', mode: 'IN', version: 5 } } });
  await startShift(page);
  const placeAgain = () => void (s.placement = { gateZone: '남문', mode: 'IN', version: 1 });
  return { s, wallet, placeAgain };
}
const UNAVAILABLE = { status: 503, type: 'scanner-auth-unavailable' };

for (const [name, fail] of [['목록까지 받음', undefined], ['목록은 5xx', UNAVAILABLE]]) {
  test(`O-T54 SW-03 IR-24 ① 저장한 배치의 판이 더 커도 새로 받은 근무 준비의 배치로 판정한다(${name})`, async ({ page }) => {
    const { s, wallet, placeAgain } = await reEnrolled(page);
    placeAgain();
    s.fail.package = fail;
    await page.goto('/setup?live=1');
    await expect(startButton(page)).toBeEnabled();
    await startButton(page).click();
    await expectSouth(page, wallet);
  });
}

for (const [name, fail] of [['첫 목록을 받음', undefined], ['첫 목록은 5xx', UNAVAILABLE]]) {
  test(`O-T54 SW-03 IR-24 ② 오프라인으로 저장한 목록을 읽고 뜬 뒤 연결되면, 저장한 배치의 판이 더 커도 받은 배치로 판정한다(${name})`, async ({ page }) => {
    const { s, wallet, placeAgain } = await reEnrolled(page);
    s.offline = true;
    await page.goto('/setup?live=1');
    await expect(startButton(page)).toBeEnabled();
    await startButton(page).click();
    await expect(strip(page).getByText(/^북문/)).toBeVisible();
    placeAgain();
    s.fail.package = fail;
    s.offline = false;
    const packages = s.count('package');
    await advance(page, s, 60_000);
    await expect.poll(() => s.count('package')).toBeGreaterThan(packages);
    delete s.fail.package;
    if (fail) await advance(page, s, 60_000);
    await expectSouth(page, wallet);
  });
}

test('O-T54 SW-23 IR-24 ③ 같은 세션에서 변경분으로 안 배치(판 7)보다 앞선 판의 근무 준비(판 6)가 늦게 와도 되돌리지 않는다', async ({ page }) => {
  const { s, wallet } = await stage(page);
  await startShift(page);
  s.changes = [{ seq: 11, kind: 'PLACEMENT', payload: { v: 1, deviceId: DEVICE, gateZone: '남문', mode: 'IN', version: 7 } }];
  await advance(page, s, 60_000);
  await expect(strip(page).getByText(/^남문/)).toBeVisible();
  // 전체 목록을 다시 받게 해 근무 준비를 한 번 더 부른다. 그 답은 아직 판 6이다
  s.resyncRequired = true;
  await showTicket(page, wallet, T1);
  await expect(verdict(page)).toContainText('다른 게이트 티켓입니다(북문)');
  await advance(page, s, 5_000);
  await expect.poll(async () => (await queued(page)).length).toBe(0);
  s.resyncRequired = false;
  s.placement = { gateZone: '북문', mode: 'IN', version: 6 };
  s.lastSeq = 12;
  const [packages, shifts] = [s.count('package'), s.count('shift')];
  await advance(page, s, 60_000);
  await expect.poll(() => s.count('package')).toBe(packages + 1);
  await expect.poll(() => s.count('shift')).toBeGreaterThan(shifts);
  await expectSouth(page, wallet);
});
