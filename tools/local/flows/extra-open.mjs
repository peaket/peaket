#!/usr/bin/env node
// 유보석과 추가 오픈을 끝까지 본다(로컬 서버 전용). 새 회차에서 다섯 자리를 빼 두고, 그 자리를 못 사는지, 남은 좌석과 판매율이 유보석을 뺀 값인지,
// 추가 오픈을 정했다 취소하면 되돌아오는지, 정한 시각까지 입장이 멈췄다가 그 시각에 풀린 자리를 살 수 있는지 본다.
// 추가 오픈은 24시간 앞부터만 정할 수 있어, 시각을 당기는 것만 DB에서 고친다. 만든 회차는 지우지 않는다.
// 쓰는 법: node tools/local/flows/extra-open.mjs [--server-root <서버를 켠 폴더>]
import { loginAdmin, signOutAdmin } from './lib/admin.mjs';
import { createSellableEvent, publishedSeats, waitForOpen } from './lib/event.mjs';
import { createFan } from './lib/fan.mjs';
import { runFlow } from './lib/flow.mjs';
import { simulatorOf, useSimulator } from './lib/payment.mjs';
import { payForHold, PurchaseSession, startPurchase, waitForAdmission, waitForTickets } from './lib/purchase.mjs';
import { Waiter } from './lib/queue-spread.mjs';
import { cancelExtraOpen, listExtraOpens, longSaleSchedule, postExtraOpen, pullForward, queueExtraOpen, reservedBoard, reserveSeats, salesWithoutReserved, scheduleExtraOpen, scheduleRelease } from './lib/reserved-seats.mjs';
import { opsSales, partnerSales } from './lib/sales.mjs';
import { lit } from './lib/stage.mjs';
import { waitFor, waitUntilTime } from './lib/wait.mjs';
import { waitForReference } from './lib/warehouse.mjs';

const TIERS = [
  { tierId: 'R', name: 'R석', price: 66_000, rows: 2, seatsPerRow: 4, gateZone: '동문' },
  { tierId: 'S', name: 'S석', price: 44_000, rows: 1, seatsPerRow: 4, gateZone: '서문' },
];
const TOTAL_SEATS = TIERS.reduce((sum, t) => sum + t.rows * t.seatsPerRow, 0);
const RESERVED = 5;
const RELEASED = 3;
/** 당긴 추가 오픈까지 남기는 시간. 줄을 서고 멈춘 것을 확인할 만큼이다 */
const HOLD_WATCH_MS = 60_000;
/** 실행기가 5초마다 풀 좌석을 찾는다 */
const RELEASE_SLACK_MS = 20_000;

const problemOf = (answer) => [answer.status, answer.body?.type?.split('/').pop()];
const tryHold = (session, seatId) => session.call('좌석 홀드', `POST /v1/events/${session.eventId}/holds`, { body: { seatIds: [seatId] }, expected: [201, 409] });

/** R석 여덟 자리 가운데 앞의 다섯을 뺀다 */
async function reserve({ results, partner, fans, event }) {
  const seats = (await publishedSeats(fans[0].client, event.eventId)).filter((s) => s.tierId === 'R');
  const items = await reserveSeats(partner, event, seats.slice(0, RESERVED).map((s) => s.seatId));
  const { tiers } = await reservedBoard(partner, event);
  results.same('등급마다 일반 판매 비율이 유보석을 뺀 값이다', tiers.map((t) => [t.tierId, t.totalSeats, t.reservedSeats, t.salePercent]), [['R', 8, RESERVED, 37], ['S', 4, 0, 100]]);
  return { items, freeSeats: seats.slice(RESERVED) };
}

/** 유보석은 잡지 못하고, 빼지 않은 자리는 산다 */
async function buyFree({ results, simulator, fan, event, items, seat }) {
  const session = await startPurchase(fan, event.eventId);
  results.same('추가 오픈 전에는 유보석을 잡지 못한다', problemOf(await tryHold(session, items[0].seatId)), [409, 'seat-already-held']);
  const hold = await session.hold([seat.seatId]);
  const paid = await payForHold({ session, simulator, holdId: hold.holdId });
  await waitForTickets(fan, event.eventId, 1);
  await session.leave();
  results.same('빼지 않은 자리는 산다', paid.status, 'CONFIRMED');
}

/**
 * 파트너 판매 현황, 관제 판매 위젯, 파트너 공연 화면의 판매율이 같은 셈인가. 셋 다 1분쯤 늦어 맞을 때까지 기다렸다 마지막 값을 견준다
 */
async function compareSales({ stage, results, partner, commander, event }, when, { sold, reserved }) {
  const { remaining, soldPercent } = salesWithoutReserved({ total: TOTAL_SEATS, sold, reserved });
  const seen = {};
  const read = async () => {
    const live = await partnerSales(partner, event.eventId);
    seen.partner = [live.sold, live.remaining, live.reserved];
    const ops = await opsSales(commander, event.eventId);
    seen.ops = [ops.sold, ops.remaining];
    const { body } = await partner.client.call('파트너 공연', `GET /v1/partner/productions/${event.productionId}`);
    seen.percent = body.events.find((e) => e.eventId === event.eventId).soldPercent;
    return JSON.stringify(seen) === JSON.stringify({ partner: [sold, remaining, reserved], ops: [sold, remaining], percent: soldPercent });
  };
  await waitFor('판매 숫자', read, { timeoutMs: 180_000, everyMs: 5_000 }).catch(() => undefined);
  results.same(`${when}: 파트너 현황의 판매·남은 좌석·유보석`, seen.partner, [sold, remaining, reserved]);
  results.same(`${when}: 관제 위젯의 판매·남은 좌석`, seen.ops, [sold, remaining]);
  results.same(`${when}: 파트너 공연 화면의 판매율(%)`, seen.percent, soldPercent);
  const [{ held }] = stage.rows('purchase', `select count(*)::int as held from seat_reservation where event_id = ${lit(event.eventId)} and status = 'HELD'`);
  results.same(`${when}: 판매 DB의 유보석`, held, reserved);
}

const publicEvent = async (fan, event) => (await fan.client.call('공연 상세', `GET /v1/events/${event.eventId}`)).body;

/** 정하면 팬 화면과 대기열에 실리고, 취소하면 사라진다. 유보석은 그대로 남는다 */
async function scheduleAndCancel({ results, stage, partner, fans, event, items }) {
  const scheduled = await scheduleExtraOpen(partner, event);
  const opensAtMs = Date.parse(scheduled.opensAt);
  await scheduleRelease(partner, event, items.slice(0, RELEASED).map((i) => i.reservationId), scheduled.opensAt);
  results.same('정하면 공연 상세와 대기열에 같은 시각이 실린다', [Date.parse((await publicEvent(fans[0], event)).extraOpenAt), queueExtraOpen(stage, event).opensAtMs], [opensAtMs, opensAtMs]);
  results.same('입장을 멈추기 시작하는 때도 대기열과 파트너 화면이 같다', queueExtraOpen(stage, event).holdFromMs, Date.parse(scheduled.admissionHoldFrom));
  const another = new Date(opensAtMs + 60 * 60_000).toISOString();
  results.same('예정이 있으면 다른 시각을 더 정하지 못한다', problemOf(await postExtraOpen(partner, event, another, { expected: [200, 409] })), [409, 'extra-open-exists']);

  const { body: cancelled } = await cancelExtraOpen(partner, event);
  results.same('취소하면 취소됨이 되고 대기열에서 사라진다', [cancelled.status, cancelled.cancelledBy, queueExtraOpen(stage, event)], ['CANCELLED', 'PARTNER', { opensAtMs: 0, holdFromMs: 0 }]);
  results.same('공연 상세에서도 사라진다', (await publicEvent(fans[0], event)).extraOpenAt ?? null, null);
  const board = await reservedBoard(partner, event);
  results.same('취소해도 좌석은 유보석으로 남고, 풀 시각은 파트너가 따로 지운다', [board.items.length, board.items.filter((i) => i.releaseAt).length], [RESERVED, RELEASED]);
  await scheduleRelease(partner, event, items.slice(0, RELEASED).map((i) => i.reservationId), null);
  results.same('풀 시각을 지우면 자동으로 풀리지 않는다', (await reservedBoard(partner, event)).items.filter((i) => i.releaseAt).length, 0);
}

/** 정각까지 멈춘 줄에 서서, 정각에 풀린 자리를 산다 */
async function openAgain({ stage, results, simulator, partner, fans, event, items }) {
  const [, fan] = fans;
  await scheduleExtraOpen(partner, event);
  const opensAtMs = Date.now() + HOLD_WATCH_MS;
  const opensAt = new Date(opensAtMs).toISOString();
  await pullForward({ stage, results, partner, event, opensAt });
  await scheduleRelease(partner, event, items.slice(0, RELEASED).map((i) => i.reservationId), opensAt);

  const waiter = new Waiter(fan, event.eventId);
  await waiter.enter();
  await watchHold({ results, waiter, opensAtMs });
  await waitUntilTime(opensAtMs);

  await waiter.waitForTurn();
  const admission = await waitForAdmission(fan, event.eventId, waiter.entry.queueTicket);
  results.check('정각이 지나서야 들어간다', Date.now() >= opensAtMs, `정각 ${((Date.now() - opensAtMs) / 1_000).toFixed(1)}초 뒤`);
  await waitFor('유보석 풀기', async () => (await reservedBoard(partner, event)).items.length === RESERVED - RELEASED, { timeoutMs: 40_000 });
  const released = stage.rows('purchase', `select release_cause as cause, (extract(epoch from released_at) * 1000)::bigint as at from seat_reservation where event_id = ${lit(event.eventId)} and status = 'RELEASED'`);
  const delays = released.map((r) => Number(r.at) - opensAtMs);
  results.check('풀기로 한 셋만 정한 시각에 풀린다', released.length === RELEASED && released.every((r) => r.cause === 'SCHEDULED') && delays.every((ms) => ms >= 0 && ms <= RELEASE_SLACK_MS), `${released.length}석, 정각 ${delays.map((ms) => (ms / 1_000).toFixed(1)).join('·')}초 뒤`);

  const session = new PurchaseSession(fan, event.eventId, admission);
  await session.open();
  results.same('풀지 않은 유보석은 여전히 잡지 못한다', problemOf(await tryHold(session, items.at(-1).seatId)), [409, 'seat-already-held']);
  const hold = await session.hold([items[0].seatId]);
  const paid = await payForHold({ session, simulator, holdId: hold.holdId });
  await waitForTickets(fan, event.eventId, 1);
  await session.leave();
  results.same('추가 오픈 뒤에는 풀린 자리를 산다', paid.status, 'CONFIRMED');
  results.same('이미 열린 추가 오픈은 취소하지 못한다', problemOf(await cancelExtraOpen(partner, event, { expected: [200, 409] })), [409, 'extra-open-closed']);
  results.same('목록에 취소한 예정과 연 예정이 함께 남는다', (await listExtraOpens(partner, event)).map((x) => x.status), ['SCHEDULED', 'CANCELLED']);
}

/** 멈춘 동안: 대기 화면이 까닭을 알고, 줄은 서지만 들어가지 못한다 */
async function watchHold({ results, waiter, opensAtMs }) {
  const { client } = waiter.fan;
  const path = `/v1/queues/${waiter.eventId}`;
  let state;
  const isPaused = async () => (state = (await client.call('대기 상태', `GET ${path}/segment-states/${waiter.entry.segment}.json`)).body).admissionPaused === true;
  await waitFor('입장 멈춤', isPaused, { timeoutMs: 20_000 }).catch(() => undefined);
  results.same('정각 전에는 입장이 멈추고 대기 화면이 추가 오픈 시각을 안다', [state.admissionPaused, state.extraOpenAtMs], [true, opensAtMs]);
  const { body } = await client.call('입장', `POST ${path}/admission`, { body: { queueTicket: waiter.entry.queueTicket } });
  results.check('줄은 설 수 있지만 정각 전에는 들어가지 못한다', body.status !== 'ADMITTED' && Date.now() < opensAtMs, `번호 ${waiter.entry.seq}, 입장 답 ${body.status}`);
}

/** 등록과 취소마다 관제 감사 기록으로 갔는가 */
async function checkAudit({ stage, results, event }) {
  let rows = [];
  const isSent = async () => (rows = stage.rows('core', `select change, audit_sent_at is not null as sent from event_extra_open_change where event_id = ${lit(event.eventId)} order by changed_at`)).every((r) => r.sent);
  await waitFor('감사 기록 보내기', isSent, { timeoutMs: 90_000, everyMs: 3_000 }).catch(() => undefined);
  results.same('등록과 취소가 모두 관제 감사 기록으로 간다', rows.map((r) => [r.change, r.sent]), [['SCHEDULED', true], ['CANCELLED', true], ['SCHEDULED', true]]);
}

async function flow({ stage, results, step, cleanup }) {
  const simulator = simulatorOf(stage);
  const [partner, operator, commander] = await step('관리 계정 로그인', () => Promise.all(['stella-admin', 'minho', 'sujin'].map((key) => loginAdmin(stage, key))));
  for (const admin of [partner, operator, commander]) cleanup(() => signOutAdmin(admin));
  const fans = await step('새 팬 둘', () => Promise.all([createFan(stage, 'before'), createFan(stage, 'after')]));
  const schedule = longSaleSchedule(Date.now());
  const created = await step('판매 승인된 새 회차', () => createSellableEvent({ stage, partner, ops: operator, title: `추가 오픈 ${new Date().toISOString().slice(0, 16)}`, tiers: TIERS, eventOptions: schedule }));
  const event = { ...created, ...schedule };
  console.log(`  회차 ${event.eventId}, 오픈 ${event.openAt}`);
  useSimulator(stage, results, event.eventId);
  const base = { stage, results, simulator, partner, commander, fans, event };

  await step('판매 시작까지 기다리기', () => waitForOpen(fans[0].client, event));
  const { items, freeSeats } = await step('좌석 유보', () => reserve(base));
  await step('추가 오픈 전의 구매', () => buyFree({ ...base, fan: fans[0], items, seat: freeSeats[0] }));
  await step('회차 기준 자료 기다리기(길면 10분)', () => waitForReference(stage, event.eventId));
  await step('판매 숫자', () => compareSales(base, '추가 오픈 전', { sold: 1, reserved: RESERVED }));
  await step('추가 오픈을 정했다 취소', () => scheduleAndCancel({ ...base, items }));
  await step('추가 오픈', () => openAgain({ ...base, items }));
  await step('풀린 뒤의 판매 숫자', () => compareSales(base, '추가 오픈 뒤', { sold: 2, reserved: RESERVED - RELEASED }));
  await step('감사 기록', () => checkAudit(base));
  results.skip('추가 오픈을 알리는 이메일과 웹 푸시', '하루 전과 20분 전에 나가고, 당긴 시각은 5분 안이라 보내지 않는 것이 맞음');
}

await runFlow(import.meta.url, { flow });
