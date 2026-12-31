#!/usr/bin/env node
// 팬 알림을 끝까지 본다(로컬 서버 전용). 오픈 알림을 신청한 팬 셋이 예매하고, 한 장을 취소하고, 회차가 연기될 때
// 알림함에 한 번씩 오는지, 문자·알림톡이 Solapi 흉내로만 나가고 결과가 발송 기록에 적히는지, 신청을 끄면 오지 않는지 본다.
// 서버를 `dev-stack.mjs up --solapi-sim`으로 켜야 한다. 알림이 이 PC 밖으로 나갈 수 있는 설정이면 아무것도 만들지 않고 멈춘다.
// 쓰는 법: node tools/local/flows/fan-notifications.mjs [--server-root <서버를 켠 폴더>]
import { randomInt } from 'node:crypto';
import { FALLBACK_LAST_DIGITS } from '../local-solapi.mjs';
import { loginAdmin, signOutAdmin } from './lib/admin.mjs';
import { createSellableEvent, publishedSeats, waitForOpen } from './lib/event.mjs';
import { createFan } from './lib/fan.mjs';
import { runFlow } from './lib/flow.mjs';
import { connectSolapiSim, countKinds, inboxOf, mailsTo, pickPhone, readNotification, subscribe, unreadCountOf, unsubscribe, waitForNotice, waitForTexts } from './lib/notifications.mjs';
import { simulatorOf, useSimulator } from './lib/payment.mjs';
import { postponeEvent } from './lib/postponement.mjs';
import { cancelTicket, payForHold, quoteCancellation, startPurchase, waitForRefund, waitForTickets } from './lib/purchase.mjs';
import { lit } from './lib/stage.mjs';
import { waitFor } from './lib/wait.mjs';

/** 오픈 알림 이메일은 오픈 5분 전까지만 나간다. 승인(1분쯤)과 발송 바퀴(30초마다)까지 넉넉히 둔다 */
const OPEN_IN_MS = 10 * 60_000;
const DAY_MS = 24 * 60 * 60_000;
/** 이 회차에서 올 수 있는 알림. OPEN_LOBBY가 관심 공연의 오픈 알림이다 */
const KINDS = ['OPEN_LOBBY', 'BOOKING_CONFIRMED', 'REFUNDED', 'EVENT_POSTPONED'];
const inboxCounts = async (fan) => countKinds(await inboxOf(fan), KINDS);
const mailCount = (stage, fan, keyPrefix) => mailsTo(stage, fan).filter((mail) => mail.messageKey.startsWith(keyPrefix)).length;

/**
 * 알림톡을 받는 팬, 알림톡이 닿지 않아 문자로 받는 팬, 흉내의 목록에 없는 번호의 팬(무엇도 나가면 안 된다)
 */
const createFans = (stage) =>
  Promise.all([
    createFan(stage, 'talk', { phone: pickPhone('3456789') }),
    createFan(stage, 'text', { phone: pickPhone(FALLBACK_LAST_DIGITS) }),
    createFan(stage, 'outside', { phone: `0100000${String(randomInt(9_000)).padStart(4, '0')}` }),
  ]);

/** 첫 팬은 알림함으로 받고, 둘째는 신청했다 끄고, 셋째는 알림함을 고르지 않는다 */
async function openAlerts({ stage, results, fans, event }) {
  const [receiver, quitter, mailOnly] = fans;
  await subscribe(receiver, event.eventId, { kind: 'OPEN', channels: ['INBOX'] });
  await subscribe(quitter, event.eventId, { kind: 'OPEN', channels: ['INBOX'] });
  await unsubscribe(quitter, event.eventId, 'OPEN');
  await subscribe(mailOnly, event.eventId, { kind: 'OPEN', channels: ['WEB_PUSH'] });
  await waitForNotice(receiver, 'OPEN_LOBBY', { timeoutMs: 180_000 });
  await waitFor('셋째 팬의 오픈 알림 이메일', async () => mailCount(stage, mailOnly, `OPEN_EMAIL:${event.eventId}`) > 0, { timeoutMs: 60_000, everyMs: 2_000 }).catch(() => undefined);
  results.same('오픈 알림이 알림함에 오는 사람은 알림함을 고르고 신청을 켜 둔 팬뿐이다', await Promise.all(fans.map(async (fan) => (await inboxCounts(fan)).OPEN_LOBBY)), [1, 0, 0]);
  results.same('오픈 알림 이메일은 신청을 켜 둔 둘에게 한 통씩이고, 끈 팬에게는 없다', fans.map((fan) => mailCount(stage, fan, `OPEN_EMAIL:${event.eventId}`)), [1, 0, 1]);
}

async function buyTickets({ fans, simulator, event }) {
  const seats = (await publishedSeats(fans[0].client, event.eventId)).filter((s) => s.tierId === 'S');
  const buy = async (fan, chosen) => {
    const session = await startPurchase(fan, event.eventId);
    const hold = await session.hold(chosen.map((s) => s.seatId));
    const paid = await payForHold({ session, simulator, holdId: hold.holdId });
    const tickets = await waitForTickets(fan, event.eventId, chosen.length);
    await session.leave();
    return { fan, paid, tickets };
  };
  return Promise.all([buy(fans[0], seats.slice(0, 2)), buy(fans[1], seats.slice(2, 3)), buy(fans[2], seats.slice(3, 4))]);
}

/** 예매 확정: 알림함과 이메일이 한 번씩이고, 문자·알림톡은 흉내가 받은 것과 발송 기록이 같다 */
async function bookingNotices({ stage, results, solapi, fans, startedAt }) {
  for (const fan of fans) await waitForNotice(fan, 'BOOKING_CONFIRMED');
  results.same('예매 확정 알림이 알림함에 한 번씩 온다', await Promise.all(fans.map(async (fan) => (await inboxCounts(fan)).BOOKING_CONFIRMED)), [1, 1, 1]);

  const [talk, text, outside] = fans;
  // 관제 장부에서 '사용 중'인 템플릿이 없으면 서버는 알림톡을 보내지 않고 문자로 보낸다(ADR-0660)
  const [{ active }] = stage.rows('ops', "select count(*)::int as active from notification_template where kind = 'BOOKING_CONFIRMED' and status = 'ACTIVE'");
  if (active === 0) results.skip('알림톡으로 간다', '관제 장부에 사용 중인 예매 확정 템플릿이 없어 문자로 감(정한 동작)');
  const first = active === 0 ? ['템플릿이 없어 문자', talk, 'LMS'] : ['알림톡', talk, 'ALIMTALK'];
  for (const [name, fan, channel] of [first, ['알림톡이 닿지 않아 문자', text, 'LMS']]) {
    const isReported = (rows) => rows.some((row) => row.channel === channel && row.providerStatus !== null);
    const sent = (await waitForTexts(stage, fan, 'BOOKING_CONFIRMED', isReported)).filter((row) => row.status === 'SENT');
    // 번호는 앞서 돌린 흐름과 겹칠 수 있어 이번에 받은 것만 센다
    const arrived = (await solapi.messages()).filter((m) => m.to === fan.person.phone && Date.parse(m.receivedAt) >= startedAt);
    results.check(`흉내가 메시지 하나를 받고 발송 기록과 번호가 같다: ${name}`, arrived.length === 1 && arrived[0].messageId === sent[0]?.messageId, `흉내 ${arrived.length}건, 기록 ${sent.length}건`);
    results.same(`결과 웹훅이 발송 기록에 적힌다: ${name}`, sent.map((row) => [row.channel, row.providerStatus, row.resultCode]), [[channel, 'DELIVERED', '4000']]);
    await replayReport({ stage, results, solapi, name, messageId: sent[0]?.messageId });
  }

  const blocked = await waitForTexts(stage, outside, 'BOOKING_CONFIRMED', (rows) => rows.length > 0);
  results.check('목록에 없는 번호의 발송은 보내지 못한 것으로 끝난다', blocked.length > 0 && blocked.every((row) => row.status !== 'SENT' && row.messageId === null), JSON.stringify(blocked.map((row) => [row.channel, row.status])));
  results.same('목록에 없는 번호로는 흉내에도 나가지 않는다', (await solapi.messages()).filter((m) => m.to === outside.person.phone && Date.parse(m.receivedAt) >= startedAt).length, 0);
}

/** 대행사가 같은 결과를 두 번 알려도 사건은 하나다 */
async function replayReport({ stage, results, solapi, name, messageId }) {
  if (messageId === undefined) return results.skip(`같은 결과를 다시 받아도 한 번만 적는다: ${name}`, '발송 기록에 메시지 번호가 없음');
  const { coreStatus } = await solapi.resendReport(messageId);
  const [{ count }] = stage.rows('core', `select count(*)::int as count from notification_provider_event where provider_message_id = ${lit(messageId)}`);
  results.same(`같은 결과를 다시 받아도 한 번만 적는다: ${name}`, [coreStatus, count], [200, 1]);
}

async function cancelOne({ stage, results, order }) {
  const { ticketId } = order.tickets[1];
  const { refundAmount } = await quoteCancellation(order.fan, ticketId);
  const { body } = await cancelTicket(stage, order.fan, ticketId, { expectedRefundAmount: refundAmount });
  await waitForRefund(order.fan, body.cancellationId);
  const items = await waitForNotice(order.fan, 'REFUNDED');
  const notices = items.filter((i) => i.kind === 'REFUNDED');
  results.same('환급 완료 알림이 한 번 온다', notices.length, 1);
  results.check('알림의 금액이 돌려준 금액과 같다', notices[0]?.body.includes(`₩${refundAmount.toLocaleString('ko-KR')}`), notices[0]?.body ?? '알림 없음');
}

async function postpone({ stage, results, partner, judge, approver, fans, event }) {
  const newStartsAt = new Date(Date.parse(event.startsAt) + 7 * DAY_MS).toISOString();
  const fanNoticeReason = '흐름 시험으로 일정을 옮깁니다';
  const request = await postponeEvent({ stage, partner, judge, approver, eventId: event.eventId, newStartsAt, fanNoticeReason });
  console.log(`  연기 요청 상태 ${request.status}`);
  const inboxes = [];
  for (const fan of fans) inboxes.push(await waitForNotice(fan, 'EVENT_POSTPONED', { timeoutMs: 180_000 }));
  results.same('연기 알림이 예매한 팬마다 한 번씩 온다', inboxes.map((items) => countKinds(items, KINDS).EVENT_POSTPONED), [1, 1, 1]);
  results.check('연기 알림에 사유가 실린다', inboxes.flat().filter((i) => i.kind === 'EVENT_POSTPONED').every((i) => i.body.includes(fanNoticeReason)), inboxes[0]?.find((i) => i.kind === 'EVENT_POSTPONED')?.body ?? '알림 없음');
}

/** 모든 일이 끝난 뒤의 모습. 뒤늦게 두 번째 알림이 오지 않았는지도 본다 */
async function finalInbox({ stage, results, fans, orders }) {
  results.same('끝까지 종류마다 한 번이다(첫 팬만 취소했다)', await Promise.all(fans.map(inboxCounts)), [
    { OPEN_LOBBY: 1, BOOKING_CONFIRMED: 1, REFUNDED: 1, EVENT_POSTPONED: 1 },
    { OPEN_LOBBY: 0, BOOKING_CONFIRMED: 1, REFUNDED: 0, EVENT_POSTPONED: 1 },
    { OPEN_LOBBY: 0, BOOKING_CONFIRMED: 1, REFUNDED: 0, EVENT_POSTPONED: 1 },
  ]);
  // 이메일은 알림함보다 몇 초 늦게 나간다
  const expected = [[1, 1, 1], [1, 0, 1], [1, 0, 1]];
  let mails = [];
  const countMails = () => orders.map(({ fan, paid }) => ['BOOKING_CONFIRMED', 'REFUNDED', 'EVENT_POSTPONED'].map((kind) => mailCount(stage, fan, `${kind}:${paid.orderId}`)));
  const areSent = async () => (mails = countMails()).flat().reduce((a, b) => a + b, 0) >= expected.flat().reduce((a, b) => a + b, 0);
  await waitFor('이메일 보내기', areSent, { timeoutMs: 60_000, everyMs: 2_000 }).catch(() => undefined);
  results.same('이메일(파일)도 종류마다 한 통이다', mails, expected);
  const [fan] = fans;
  const before = await unreadCountOf(fan);
  const [unread] = (await inboxOf(fan)).filter((i) => i.readAt === null);
  await readNotification(fan, unread.notificationId);
  results.same('하나를 읽으면 안 읽은 수가 하나 준다', await unreadCountOf(fan), before - 1);
}

async function flow({ stage, results, step, cleanup }) {
  const startedAt = Date.now();
  const solapi = await step('알림이 이 PC 밖으로 나가지 않는지 확인', () => connectSolapiSim(stage));
  const simulator = simulatorOf(stage);
  const [partner, operator, judge, approver] = await step('관리 계정 로그인', () => Promise.all(['stella-admin', 'minho', 'sujin', 'second-commander'].map((key) => loginAdmin(stage, key))));
  for (const admin of [partner, operator, judge, approver]) cleanup(() => signOutAdmin(admin));
  const fans = await step('새 팬 셋', () => createFans(stage));
  const event = await step('판매 승인된 새 회차', () => createSellableEvent({ stage, partner, ops: operator, title: `팬 알림 ${new Date().toISOString().slice(0, 16)}`, openInMs: OPEN_IN_MS }));
  console.log(`  회차 ${event.eventId}, 오픈 ${event.openAt}`);
  useSimulator(stage, results, event.eventId);
  const context = { stage, results, solapi, simulator, partner, judge, approver, fans, event, startedAt };

  await step('관심 공연의 오픈 알림', () => openAlerts(context));
  await step('판매 시작까지 기다리기(10분쯤)', () => waitForOpen(fans[0].client, event));
  const orders = await step('예매', () => buyTickets(context));
  await step('예매 확정 알림', () => bookingNotices(context));
  await step('한 장 취소', () => cancelOne({ ...context, order: orders[0] }));
  await step('회차 연기', () => postpone(context));
  await step('마지막 알림함', () => finalInbox({ ...context, orders }));
  results.skip('웹 푸시', '브라우저의 푸시 주소가 있어야 하고, 보내면 실제 푸시 서비스로 나가서 넣지 않음');
  results.skip('신청 알림의 문자', '문자로는 보내지 않기로 정해 꺼 둔 기능(ADR-0557)');
}

await runFlow(import.meta.url, { flow });
