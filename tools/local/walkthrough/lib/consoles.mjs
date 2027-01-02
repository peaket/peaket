// 파트너와 관제 흐름이 함께 쓰는 준비. 영상이 보이려는 기능은 여기서 하지 않는다(화면에서 누른다).
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { loginAdmin, signOutAdmin } from '../../flows/lib/admin.mjs';
import { createSellableEvent, publishedSeats, scheduleOf, waitForOpen } from '../../flows/lib/event.mjs';
import { createFan } from '../../flows/lib/fan.mjs';
import { orderDelivery, payMerch, publishProduct } from '../../flows/lib/merch.mjs';
import { buySeats } from '../../flows/lib/orders.mjs';
import { simulatorOf, useSimulator } from '../../flows/lib/payment.mjs';
import { lit } from '../../flows/lib/stage.mjs';
import { adminActor } from './actors.mjs';

/** 영상용 계정(new-admin.mjs의 CAST)과, 지정이 있는 시드 계정 */
export const WHO = Object.freeze({
  partnerAdmin: 'v-partner-admin',
  partnerMember: 'v-partner-member',
  operator: 'v-operator',
  lead: 'v-commander-a',
  otherLead: 'v-commander-b',
  csLead: 'v-cs-lead',
  csAgent: 'v-cs-agent',
  viewer: 'v-viewer',
});

/** 서버 폴더의 로컬 도구(tools/local/dev-*.mjs). 일부러 상황을 만든다(ADR-0728) */
export const localTool = ({ stage }, script, ...args) => execFileSync(process.execPath, [join(stage.serverRoot, 'tools', 'local', script), ...args], { cwd: stage.serverRoot, stdio: 'ignore' });

export const tag = () => Date.now().toString(36).slice(-5);
/** 화면의 시각 칸(datetime-local)에 넣는 한국 시각 */
export const kstInput = (ms) => new Date(ms + 9 * 3_600_000).toISOString().slice(0, 16);

/** 로그인한 관리 사용자. 끝나면 로그아웃한다 */
export async function consoleActor(ctx, name, key, options) {
  const actor = await adminActor(ctx, name, key, options);
  ctx.cleanup(() => signOutAdmin(actor.admin));
  return actor;
}

/** 준비에만 쓰는 로그인. 일을 마치면 바로 로그아웃한다 */
export async function asAdmin(ctx, key, run) {
  const admin = await loginAdmin(ctx.stage, key);
  try {
    return await run(admin);
  } finally {
    await signOutAdmin(admin);
  }
}

/** 이 흐름만 쓰는, 판매 승인된 공연 */
export const ownShow = (ctx, title, options = {}) =>
  asAdmin(ctx, WHO.partnerAdmin, (partner) => asAdmin(ctx, WHO.operator, (ops) => createSellableEvent({ stage: ctx.stage, partner, ops, title, ...options })));

/** 표가 팔린 공연. 결제는 이 PC의 결제사 흉내로 한다(돈이 움직이지 않는다) */
export async function soldShow(ctx, title, { buyers = 1, seatsEach = 2, ...options } = {}) {
  const show = await ownShow(ctx, title, options);
  const simulator = simulatorOf(ctx.stage);
  useSimulator(ctx.stage, ctx.recorder, show.eventId);
  const fans = [];
  for (let i = 0; i < buyers; i += 1) fans.push(await createFan(ctx.stage, 'video'));
  await waitForOpen(fans[0].client, show);
  const seats = await publishedSeats(fans[0].client, show.eventId);
  const orders = [];
  for (const [i, fan] of fans.entries()) orders.push(await buySeats({ simulator, fan, event: show, seats: seats.slice(i * seatsEach, (i + 1) * seatsEach) }));
  return { show, simulator, fans, orders };
}

/** 승인받은 적 없는 초안 공연 */
export const draftShow = (ctx, title) =>
  asAdmin(ctx, WHO.partnerAdmin, async (partner) => {
    const [place] = ctx.stage.rows('core', `select id from place where name = '피켓 소극장' limit 1`);
    const { body } = await partner.client.call('초안 공연 등록', 'POST /v1/partner/productions', {
      headers: { 'idempotency-key': randomUUID() },
      body: {
        title, genre: '연극', ageRating: '전체 관람가', runningMinutes: 90, placeId: place.id, artists: [], kopisFields: { producer: '(주)스텔라엔터테인먼트' },
        events: [{ ...scheduleOf(Date.now() + 9 * 86_400_000 + (Date.now() % 600) * 60_000), perPersonLimit: 4, seatAssignment: 'PICK', lobbyShuffle: true, openBatch: false }],
      },
    });
    return body;
  });

/** 팬이 사서 결제까지 마친 택배 굿즈 주문들 */
export async function paidGoods(ctx, { name, orders = 1 }) {
  const simulator = simulatorOf(ctx.stage);
  const product = await asAdmin(ctx, WHO.partnerAdmin, (partner) => publishProduct(partner, { name, price: 12_000, fulfillments: ['DELIVERY'], shippingFee: 3_000, returnShippingFee: 3_000, returnAddress: '서울특별시 예시구 시험로 1', attributes: { descriptionText: '영상 촬영용 상품입니다' } }));
  const paid = [];
  for (let i = 0; i < orders; i += 1) {
    const fan = await createFan(ctx.stage, 'video');
    const order = await orderDelivery(ctx.stage, fan, [{ productId: product.productId, quantity: 1 }]);
    await payMerch({ stage: ctx.stage, results: ctx.recorder, simulator, fan, orderId: order.orderId });
    paid.push({ fan, order });
  }
  return { product, paid };
}

/**
 * 모든 공연에 걸리는 명령은 흐름이 중간에 실패하면 로컬 서버에 걸린 채 남는다. 사유에 marker를 적어 두고, 끝날 때 남은 것을 되돌린다.
 * 판매 일시정지·장애 대응 전환·자동화 정지는 다시 인증이나 둘째 승인이 있어야 풀려 여기서 풀지 않고 이름을 알린다
 */
export function revertLeftovers(ctx, key, marker) {
  ctx.cleanup(async () => {
    const left = ctx.stage.rows('ops', `select id, type from ops_command where state in ('ACKED', 'REVERT_PENDING') and (expires_at is null or expires_at > now()) and position(${lit(marker)} in reason) > 0`);
    if (left.length === 0) return;
    await asAdmin(ctx, key, async (admin) => {
      for (const { id, type } of left) {
        const { status } = await admin.client.call('남은 명령 되돌리기', `POST /v1/ops/commands/${id}/reversions`, { body: { reason: `${marker} 촬영이 끝나 되돌림` }, expected: [200, 202, 403, 409, 422, 502] });
        if (status !== 200) console.warn(`  되돌리지 못한 명령이 남았습니다: ${type} ${id} (${status}). 운영 명령 화면에서 풀어 주세요`);
      }
    });
  });
}
