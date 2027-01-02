// 팬 웹과 대기실 흐름이 함께 쓰는 것: 시험 회차, 결제창 대역, 좌석 고르기.
// 결제창 대역: 토스 시험 결제창은 실제 휴대폰 인증을 묻는다. 그래서 회차의 결제사를 흉내(pg-simulator)로 두고, 브라우저가 받는 토스 SDK 파일만
// 아래의 작은 결제창으로 바꾼다. 주문·접수·승인·발권은 모두 진짜 서버가 한다.
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fanActor } from './actors.mjs';
import { SCREEN } from './recorder.mjs';
import { loginAdmin, signOutAdmin } from '../../flows/lib/admin.mjs';
import { createSellableEvent, publishedSeats, waitForOpen } from '../../flows/lib/event.mjs';
import { createFan, loginFan } from '../../flows/lib/fan.mjs';
import { payForHold, startPurchase, waitForTickets } from '../../flows/lib/purchase.mjs';
import { simulatorOf, useSimulator } from '../../flows/lib/payment.mjs';
import { lit, URLS } from '../../flows/lib/stage.mjs';

export const web = (path) => `${URLS.web}${path}`;
/** 여러 흐름이 나눠 쓰는 대표 회차 */
export const MAIN_EVENT = Object.freeze({ title: '겨울밤 콘서트' });
/** 화면에 보이는 그 이름의 단추나 링크를 누른다 */
export const press = (scope, name) => scope.getByRole('button', { name, exact: true }).or(scope.getByRole('link', { name, exact: true })).filter({ visible: true }).first().click();
/** 입력 칸이 감춰진 고르기(라디오, 체크)는 글자를 눌러 고른다 */
export const clickText = (scope, text) => scope.getByText(text, { exact: true }).filter({ visible: true }).first().click();
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const WINDOW_PATH = '/__walkthrough/pay-window';
/** Results를 받는 함수에 넘기는 빈 기록. 영상 도구는 고친 자료를 회차 이름으로 알아본다 */
export const noResults = Object.freeze({ adjusted() {} });

/** 로컬 로그인 제공자가 내는 시드 팬. 이 둘만 화면에서 다시 로그인할 수 있다. 탈퇴하거나 합치지 않는다 */
export const SEED_FANS = Object.freeze({
  jimin: { key: 'jimin', provider: 'KAKAO', providerUserId: 'demo-kakao-jimin', email: 'jimin@example.test', nickname: '지민', phone: '01012345678' },
  haneul: { key: 'haneul', provider: 'GOOGLE', providerUserId: 'demo-google-haneul', email: 'haneul@example.test', nickname: '하늘12', phone: '01012345678' },
});
export const seedFan = (stage, name) => loginFan(stage, { ...SEED_FANS[name], deviceId: randomBytes(16).toString('base64url') });

/** 이 브라우저가 로그인 제공자에서 그 사람으로 로그인되게 한다(mock-oidc.mjs의 쿠키) */
export const providerCookie = ({ provider, providerUserId, email }) => ({
  name: `mock-oidc-${provider.toLowerCase()}`, value: encodeURIComponent(JSON.stringify({ sub: providerUserId, email })), domain: '127.0.0.1', path: '/',
});

/** 자동 브라우저의 이름(HeadlessChrome)은 입장 기기를 등록할 수 없는 브라우저로 본다. 사람이 쓰는 이름으로 바꾼다 */
const DESKTOP_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36';
const PHONE_AGENT = 'Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Mobile Safari/537.36';
const PERMISSIONS = ['clipboard-read', 'clipboard-write'];
/** 개발 서버는 처음 여는 화면을 그때 만들어 15초를 넘길 수 있다 */
const PAGE_TIMEOUT_MS = 40_000;
export const DESKTOP = Object.freeze({ size: SCREEN.desktop, context: { userAgent: DESKTOP_AGENT, permissions: PERMISSIONS } });
export const PHONE = Object.freeze({ size: SCREEN.phone, context: { userAgent: PHONE_AGENT, isMobile: true, hasTouch: true, permissions: PERMISSIONS } });

/** 로그인한 팬. 주지 않으면 새 팬을 만든다. 결제창은 시험 창으로 바꿔 둔다 */
export async function webFan(ctx, name, { device = DESKTOP, fan } = {}) {
  const actor = await fanActor(ctx, name, { ...device, fan });
  actor.page.setDefaultTimeout(PAGE_TIMEOUT_MS);
  await actor.context.addCookies([providerCookie(actor.fan.person)]);
  await usePaymentWindow(actor, ctx.stage);
  return actor;
}
/** 로그인하지 않은 사람 */
export async function guest({ recorder }, name, device = DESKTOP) {
  const actor = await recorder.actor(name, device);
  actor.page.setDefaultTimeout(PAGE_TIMEOUT_MS);
  return actor;
}

/** 파트너와 관제로 잠깐 로그인해 준비하고 끝낸다. 관리 계정은 세션이 둘까지다 */
export async function withAdmins(stage, keys, act) {
  const admins = {};
  try {
    for (const key of keys) admins[key] = await loginAdmin(stage, key);
    return await act(admins);
  } finally {
    for (const admin of Object.values(admins)) await signOutAdmin(admin).catch(() => {});
  }
}

const EVENTS_FILE = fileURLToPath(new URL('../../../../.cache/walkthrough-events.json', import.meta.url));
const readEvents = () => { try { return JSON.parse(readFileSync(EVENTS_FILE, 'utf8')); } catch { return {}; } };
/** 구역 둘에 180석씩. 여러 흐름이 나눠 써도 자리가 남는다 */
const BIG_TIERS = Object.freeze([
  { tierId: 'R', name: 'R석', price: 66_000, rows: 6, seatsPerRow: 30, gateZone: '동문' },
  { tierId: 'S', name: 'S석', price: 44_000, rows: 6, seatsPerRow: 30, gateZone: '서문' },
]);

/**
 * 여러 흐름이 나눠 쓰는 회차. 판매가 끝나 가면 새로 만든다. 오픈을 기다려 돌려준다
 * @param {string} key 이름이 같으면 같은 회차다
 */
export async function sharedEvent(stage, key, { title, minLeftMs = 30 * MINUTE, schedule = {}, ...options }) {
  const known = readEvents()[key];
  if (known && Date.parse(known.startsAt) - 24 * HOUR - Date.now() > minLeftMs) return known;
  const event = await openEvent(stage, { title, schedule: { saleMs: 11 * 24 * HOUR, ...schedule }, ...options });
  mkdirSync(dirname(EVENTS_FILE), { recursive: true });
  writeFileSync(EVENTS_FILE, JSON.stringify({ ...readEvents(), [key]: event }, null, 1));
  return event;
}

/** 새 회차를 만들어 결제사를 흉내로 둔다. open이 참이면 판매가 열릴 때까지 기다린다 */
export async function openEvent(stage, { open = true, ...options }) {
  const event = await withAdmins(stage, ['stella-admin', 'minho'], (a) => createSellableEvent({ stage, partner: a['stella-admin'], ops: a.minho, perPersonLimit: 4, tiers: BIG_TIERS, ...options }));
  useSimulator(stage, noResults, event.eventId);
  if (open) await waitForOpen((await createFan(stage, 'watch')).client, event);
  return event;
}

const windowHtml = (q) => `<!doctype html><html lang="ko"><meta charset="utf-8"><title>결제창(시험)</title><style>
body{margin:0;font-family:system-ui,sans-serif;background:#e8ebf0;display:grid;place-items:center;min-height:100vh}main{background:#fff;border-radius:16px;padding:28px;width:320px;box-shadow:0 8px 30px #0002}
h1{font-size:20px;margin:0 0 4px}p{color:#555;margin:0 0 16px;font-size:14px}strong{font-size:24px;display:block;margin:8px 0 20px}button{display:block;width:100%;padding:13px;margin-top:8px;border:1px solid #cfd5de;border-radius:10px;background:#fff;font-size:16px}button.go{background:#2f6df6;color:#fff;border:0}</style>
<main><h1>결제창(시험)</h1><p>결제사 창 대신 뜨는 로컬 시험 창입니다. 요금은 청구되지 않습니다.</p><div>${q.get('name')}</div><strong>${Number(q.get('amount')).toLocaleString('ko-KR')}원</strong>
<button class="go" onclick="go('approve')">결제하기</button><button onclick="go('decline')">카드사가 거절하는 카드로 결제</button><button onclick="go('slow')">결제사가 늦게 답하게 하고 결제</button><button onclick="go('cancel')">결제 취소</button></main>
<script>function go(r){const u=new URL(location.href);u.pathname+='/'+r;location.replace(u)}</script></html>`;
const sdk = `(() => { const open = (p, amount) => new Promise(() => { const q = new URLSearchParams({ order: p.orderId, name: p.orderName, amount: amount.value, ok: p.successUrl, fail: p.failUrl }); location.assign('${WINDOW_PATH}?' + q); });
window.TossPayments = () => ({ payment: () => ({ requestPayment: (p) => open(p, p.amount) }) }); })();`;
const html = (body) => ({ status: 200, contentType: 'text/html; charset=utf-8', body });
const moveTo = (url) => html(`<!doctype html><script>location.replace(${JSON.stringify(url)})</script>`);

/** 이 사람의 브라우저에서 결제사 창을 시험 창으로 바꾼다 */
export async function usePaymentWindow(actor, stage) {
  const simulator = simulatorOf(stage);
  const { context } = actor;
  await context.route('https://js.tosspayments.com/**', (route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: sdk }));
  await context.route(/\/v1\/(shop\/)?orders\/[^/]+\/payments$/, async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    const response = await route.fetch();
    if (!response.ok()) return route.fulfill({ response });
    const attempt = await response.json();
    // 굿즈의 결제사는 회차로 정할 수 없어 시도에 바로 적는다(flows/lib/merch.mjs의 payMerch와 같다)
    if (attempt.pg !== 'SIMULATOR' && /\/shop\//.test(route.request().url())) stage.write('core', `update merch_payment_attempt set pg = 'SIMULATOR' where id = ${lit(attempt.attemptId)} and status = 'READY';`);
    const viaSimulator = (url) => url?.replace(/pg=(TOSS|PORTONE)/, 'pg=SIMULATOR');
    const { checkout } = attempt;
    const json = { ...attempt, pg: 'TOSS', checkout: { ...checkout, clientKey: 'test_ck_walkthrough', customerKey: checkout.customerKey ?? 'walkthrough', successUrl: viaSimulator(checkout.successUrl), failUrl: viaSimulator(checkout.failUrl) } };
    return route.fulfill({ response, json });
  });
  await context.route(`**${WINDOW_PATH}**`, async (route) => {
    const url = new URL(route.request().url());
    const q = url.searchParams;
    const choice = url.pathname.slice(WINDOW_PATH.length + 1);
    if (choice === '') return route.fulfill(html(windowHtml(q)));
    const back = new URL(choice === 'cancel' ? q.get('fail') : q.get('ok'));
    if (choice === 'cancel') back.searchParams.set('code', 'PAY_PROCESS_CANCELED');
    else {
      const orderId = back.searchParams.get('order');
      const amount = Number(q.get('amount'));
      if (choice === 'decline') await simulator.fault({ op: 'confirm', orderId: q.get('order'), kind: 'decline', code: 'REJECT_CARD_COMPANY', times: 1 });
      // 결제사는 승인했는데 답이 오지 않은 때. 서버가 뒤에 물어 결과를 정한다
      if (choice === 'slow') await simulator.fault({ op: 'confirm', orderId: q.get('order'), kind: 'drop', applied: true, times: 1 });
      const { paymentKey } = await simulator.authenticate(q.get('order') ?? orderId, amount);
      for (const [k, v] of Object.entries({ paymentKey, amount, orderId: q.get('order') })) back.searchParams.set(k, String(v));
    }
    return route.fulfill(moveTo(back.toString()));
  });
  return simulator;
}

/** 좌석 사이 간격보다 조금 넓게 훑어, 걸린 자리마다 다른 좌석이 되게 한다 */
const SCAN_STEP_PX = 25;

/** 이미 고른 좌석을 다시 누르면 놓아 버린다. 고른 곳에서 이만큼 안은 같은 좌석으로 본다 */
const SAME_SEAT_PX = 48;

/**
 * 좌석맵 위를 훑어 고를 수 있는 좌석(손 모양 커서)을 찾아 누른다.
 * skip은 먼저 지나칠 좌석 수, from은 훑기 시작할 높이(0~1), taken은 이미 고른 자리들이다
 */
export async function clickFreeSeat(page, { skip = 0, from = 0, taken = [] } = {}) {
  const canvas = page.locator('canvas').first();
  await canvas.waitFor();
  await canvas.scrollIntoViewIfNeeded();
  const found = await canvas.evaluate(async (e, { step, skip: toSkip, from: start, taken: picked, near }) => {
    const box = e.getBoundingClientRect();
    const isPickable = async (x, y) => {
      e.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y, pointerType: 'mouse', pointerId: 1, isPrimary: true, bubbles: true }));
      await new Promise((done) => setTimeout(done, 24));
      return e.style.cursor === 'pointer';
    };
    let passed = 0;
    for (let y = box.top + 20 + box.height * start; y < box.bottom - 10; y += step) {
      for (let x = box.left + 12; x < box.right - 12; x += step) {
        if (picked.some((t) => Math.abs(t.x - x) < near && Math.abs(t.y - y) < near) || !(await isPickable(x, y))) continue;
        if (passed === toSkip) return { x, y };
        passed += 1;
      }
    }
    return undefined;
  }, { step: SCAN_STEP_PX, skip, from, taken, near: SAME_SEAT_PX });
  if (found === undefined) throw new Error('좌석맵에서 고를 수 있는 좌석을 찾지 못했습니다');
  await page.mouse.move(found.x - 30, found.y + 20, { steps: 8 });
  await page.mouse.move(found.x, found.y, { steps: 4 });
  await page.mouse.click(found.x, found.y);
  return found;
}

const SEATS_TIMEOUT_MS = 55_000;

/** 공연 상세에서 줄을 서 좌석 화면까지 간다 */
export async function enterSeats(page, event) {
  await page.goto(web(`/events/${event.eventId}`));
  await page.getByRole('button', { name: /예매하기/ }).filter({ visible: true }).first().click();
  await page.waitForURL(/\/seats/, { timeout: SEATS_TIMEOUT_MS });
  await page.locator('canvas').first().waitFor();
  await page.getByText('좌석을 골라 주세요').filter({ visible: true }).first().waitFor();
}

/** 좌석 count개를 골라 잡는다. 몇 번째 좌석부터 볼지는 사람마다 달라야 같은 자리를 다투지 않는다 */
export async function holdSeats(page, count = 1, { skip = Math.floor(Math.random() * 60), from = 0 } = {}) {
  const taken = [];
  for (let i = 0; i < count; i += 1) {
    taken.push(await clickFreeSeat(page, { skip, from, taken }));
    await page.getByText(new RegExp(`${i + 1}매 홀드`)).filter({ visible: true }).first().waitFor();
  }
}

/** 좌석 화면에서 주문·결제로 */
export async function goCheckout(page) {
  await page.getByRole('link', { name: '결제하기' }).filter({ visible: true }).first().click();
  await page.waitForURL(/\/checkout/);
  await page.locator('#co-name').waitFor();
}

/** 예매자와 동의를 채우고 카드로 결제창을 연다 */
export async function openPayWindow(page, { name = '김피켓', method = '신용·체크카드' } = {}) {
  await page.locator('#co-name').fill(name);
  for (const id of ['#co-agree1', '#co-agree2']) await page.locator(id).check({ force: true });
  await page.getByRole('radiogroup', { name: '결제수단' }).getByText(method, { exact: true }).click();
  await page.getByRole('button', { name: /결제하기$/ }).filter({ visible: true }).first().click();
  await page.waitForURL(/pay-window/);
}

/** 시험 결제창에서 고른다 @param {'결제하기' | '카드사가 거절하는 카드로 결제' | '결제사가 늦게 답하게 하고 결제' | '결제 취소'} choice */
export const choosePay = (page, choice = '결제하기') => page.getByRole('button', { name: choice, exact: true }).click();

/** 이 사람이 표를 사서 가진 상태로 시작한다. 예매 과정을 보이지 않는 흐름의 준비다 */
export async function buyFor(stage, fan, event, count = 1) {
  const seats = await publishedSeats(fan.client, event.eventId);
  const session = await startPurchase(fan, event.eventId);
  const hold = await holdAnyOf(session, seats, count);
  const paid = await payForHold({ session, simulator: simulatorOf(stage), holdId: hold.holdId });
  const tickets = await waitForTickets(fan, event.eventId, count);
  await session.leave();
  return { fan, paid, tickets };
}

/** 이미 팔린 좌석을 만나면 다른 자리를 잡는다 */
async function holdAnyOf(session, seats, count) {
  for (let tries = 1; ; tries += 1) {
    const at = Math.floor(Math.random() * (seats.length - count));
    try { return await session.hold(seats.slice(at, at + count).map((s) => s.seatId)); } catch (e) { if (tries === 5) throw e; }
  }
}

/** 모의 본인확인기관 창을 채운다. 같은 이름표는 같은 사람이다 @param {'본인확인 완료' | '취소' | '실패' | '기관 장애'} result */
export async function answerAgency(page, { person, phone }, result = '본인확인 완료') {
  await page.locator('#person').fill(person);
  if (phone !== undefined) await page.locator('#phone').fill(phone);
  await page.getByRole('button', { name: result, exact: true }).click();
}

/** 화면이 보이지 않는 파트너. 팬의 흐름에서 송장을 넣거나 상품을 내놓는 준비만 한다. 끝나면 done을 부른다 */
export async function loadStella(stage) {
  const partner = await loginAdmin(stage, 'stella-admin');
  return { partner, done: () => signOutAdmin(partner) };
}

/** 늦게 오는 것을 새로 고치며 기다린다. prepare는 새로 고친 뒤마다 할 일이다 */
export async function reloadUntil(page, locator, { times = 12, prepare } = {}) {
  for (let i = 0; i < times; i += 1) {
    if (await locator.waitFor({ timeout: 3_000 }).then(() => true, () => false)) return;
    await page.reload();
    await prepare?.();
  }
  await locator.waitFor();
}
