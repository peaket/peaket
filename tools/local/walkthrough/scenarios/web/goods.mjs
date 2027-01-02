// 팬 웹: 굿즈 스토어와 티켓 부가 상품
import { confirmArrival, handOver, hideProduct, newTrackingNo, partnerItems, publishProduct, shipOrder, shopOrder } from '../../../flows/lib/merch.mjs';
import { TITLE_PREFIX } from '../../../flows/lib/event.mjs';
import { expectGone, expectText } from '../../lib/expect.mjs';
import { buyFor, choosePay, clickText, loadStella, MAIN_EVENT, PHONE, press, reloadUntil, sharedEvent, web, webFan } from '../../lib/fan-web.mjs';

const HOODIE = 'LUMEN 응원 후드';
const HOUR = 60 * 60_000;

/** 우편번호 창에서 주소를 찾아 고른다. 카카오가 내주는 무료 검색 창이다 */
async function pickAddress(page) {
  const frame = page.frameLocator('iframe').first();
  const box = frame.locator('#region_name');
  await box.fill('세종대로 110');
  await box.press('Enter');
  await frame.getByRole('button', { name: /세종대로 110/ }).or(frame.locator('.link_post')).first().click();
}

/** 주문서의 배송지와 동의를 채우고 결제창을 연다 */
async function payDelivery(recorder, actor, step, covers) {
  const popup = await recorder.popup(actor, '주소 찾기', () => recorder.step(actor, '주문서에서 주소 찾기를 누르면 우편번호 창이 뜬다', async (p) => p.getByRole('button', { name: '주소 찾기' }).first().click(), { covers: ['web.goods.address'] }));
  await recorder.step(popup, '우편번호 창에서 주소를 찾아 고른다', async (p) => pickAddress(p));
  await recorder.step(actor, step, async (p) => {
    await p.getByLabel(/상세 주소/).fill('101호');
    await p.getByText('위 내용에 동의합니다 (필수)').first().click();
    await p.getByRole('radiogroup', { name: '결제수단' }).getByText('신용·체크카드').click();
    await p.getByRole('button', { name: /결제하기$/ }).first().click();
    await p.waitForURL(/pay-window/);
  }, { covers });
}

export default [
  {
    id: 'W30-goods-cancel',
    app: 'web',
    title: '굿즈를 골라 담아 택배로 사고, 보내기 전에 취소한다',
    async run({ recorder, stage }) {
      const a = await webFan({ recorder, stage }, '팬');
      await recorder.step(a, '굿즈 스토어에서 상품 종류를 바꿔 보고 구매 안내를 읽는다', async (p) => {
        await p.goto(web('/shop'));
        await p.getByRole('group', { name: '상품 종류' }).getByRole('button', { name: '주차권' }).click();
        await p.getByRole('group', { name: '상품 종류' }).getByRole('button', { name: '굿즈' }).click();
        await p.getByRole('button', { name: '굿즈 구매 안내' }).hover();
        await p.getByRole('tooltip').waitFor();
      }, { covers: ['web.goods.filter', 'web.goods.guide'] });
      await recorder.step(a, '응원 후드의 사이즈와 수량을 골라 장바구니에 담는다', async (p) => {
        await p.getByRole('button', { name: `${HOODIE} 장바구니에 담기` }).click();
        const sheet = p.getByRole('dialog', { name: '옵션 고르기' });
        await sheet.getByRole('combobox', { name: /사이즈/ }).click();
        await p.getByRole('option').nth(1).click();
        await sheet.getByRole('button', { name: '수량 늘리기' }).click();
        await sheet.getByRole('button', { name: '장바구니에 담기' }).click();
        await expectText(p, '장바구니에 담았습니다');
      }, { covers: ['web.goods.option', 'web.goods.add'] });
      await recorder.step(a, '장바구니 서랍을 열어 수량을 줄인다', async (p) => {
        await p.getByRole('button', { name: /^장바구니 \d/ }).click();
        const drawer = p.getByRole('dialog', { name: '장바구니' });
        await drawer.getByRole('button', { name: '수량 줄이기' }).first().click();
        await drawer.getByRole('button', { name: '장바구니 닫기' }).click();
      }, { covers: ['web.goods.drawer'] });
      await recorder.step(a, '상품 상세에서 다른 상품도 담는다', async (p) => {
        await p.getByRole('link', { name: 'LUMEN 투어 포토북', exact: true }).first().click();
        await p.getByRole('heading', { level: 1, name: 'LUMEN 투어 포토북' }).waitFor();
        await p.getByRole('button', { name: '장바구니 담기' }).filter({ visible: true }).first().click();
        await expectText(p, '장바구니에 담았습니다');
      }, { covers: ['web.goods.detail'] });
      await recorder.step(a, '장바구니에서 포토북을 빼고 후드만 주문서로 가져간다', async (p) => {
        await p.goto(web('/shop/cart'));
        await p.getByRole('checkbox', { name: /포토북 선택/ }).uncheck({ force: true });
        await p.getByRole('button', { name: /포토북 장바구니에서 빼기/ }).click();
        await press(p, '주문서로 가기');
        await p.waitForURL(/\/shop\/checkout/);
      }, { covers: ['web.goods.cart'] });
      await payDelivery(recorder, a, '상세 주소와 동의, 카드를 고르고 결제창을 연다', ['web.goods.checkout']);
      await recorder.step(a, '카드사가 거절하면 그 까닭과 요금이 청구되지 않았다는 것을 알려 준다', async (p) => {
        await choosePay(p, '카드사가 거절하는 카드로 결제');
        await expectText(p, '결제하지 못했습니다', { timeoutMs: 50_000 });
      }, { covers: ['web.goods.declined'] });
      await recorder.step(a, '장바구니로 가면 담은 것이 그대로라 다시 주문서로 간다', async (p) => {
        await p.getByRole('main').getByRole('link', { name: '장바구니로 가기' }).click();
        await expectText(p, HOODIE);
        await press(p, '주문서로 가기');
        await p.waitForURL(/\/shop\/checkout/);
      });
      await payDelivery(recorder, a, '이번에는 결제가 되는 카드로 연다', []);
      await recorder.step(a, '결제가 끝나 주문번호가 나온다', async (p) => {
        await choosePay(p);
        await p.getByRole('link', { name: '주문 상세 보기' }).first().waitFor({ timeout: 45_000 });
      }, { covers: ['web.goods.paid'] });
      await recorder.step(a, '주문 상세에서 아직 보내지 않은 주문을 취소한다', async (p) => {
        await p.getByRole('link', { name: '주문 상세 보기' }).first().click();
        await p.getByRole('button', { name: '주문 취소' }).click();
        const dialog = p.getByRole('alertdialog', { name: '주문 취소' });
        await dialog.getByRole('button', { name: '취소하지 않고 닫기' }).click();
        await p.getByRole('button', { name: '주문 취소' }).click();
        await dialog.getByRole('button', { name: /주문을 취소하고 .* 환급받습니다/ }).click();
        await expectText(p, '취소·환불 이력');
      }, { covers: ['web.goods.order', 'web.goods.cancel'] });
      await recorder.step(a, '배송비까지 모두 환급된다', async (p) => reloadUntil(p, p.getByText('환급 완료').filter({ visible: true }).first(), { times: 16 }), { covers: ['web.goods.refund'] });
    },
  },
  {
    id: 'W31-goods-return',
    app: 'web',
    title: '받은 굿즈가 마음에 들지 않아 반품한다',
    async run({ recorder, stage, cleanup }) {
      const { partner, done } = await loadStella(stage);
      cleanup(done);
      const product = await publishProduct(partner, { name: `${TITLE_PREFIX} 엽서 세트`, price: 12_000, shippingFee: 3_000, returnShippingFee: 3_000, returnAddress: '서울특별시 예시구 반품로 1', attributes: { descriptionText: '겨울밤 콘서트의 장면을 담은 엽서입니다' }, fulfillments: ['DELIVERY'] });
      cleanup(() => hideProduct(partner, product.productId));
      const a = await webFan({ recorder, stage }, '팬(휴대폰)', { device: PHONE });
      await recorder.step(a, '휴대폰에서 상품을 바로 구매한다', async (p) => {
        await p.goto(web(`/shop/${product.productId}`));
        await p.getByRole('button', { name: '바로 구매' }).filter({ visible: true }).first().click();
        await p.waitForURL(/\/shop\/checkout/);
      }, { covers: ['web.goods.buy-now'] });
      await payDelivery(recorder, a, '배송지를 적고 결제창을 연다', []);
      await recorder.step(a, '결제를 마치고 주문 상세를 연다', async (p) => {
        await choosePay(p);
        const link = p.getByRole('link', { name: '주문 상세 보기' }).first();
        await link.waitFor({ timeout: 45_000 });
        await link.click();
        await p.waitForURL(/\/my\/orders\//);
        await expectText(p, '주문번호');
      });
      const orderId = new URL(a.page.url()).pathname.split('/').pop();
      const { orderNumber } = await shopOrder(a.fan, orderId);
      await shipOrder(partner, orderId, await partnerItems(partner, orderNumber), newTrackingNo());
      await recorder.step(a, '파트너가 송장을 넣자 배송 중과 송장 번호가 보인다', async (p) => { await p.reload(); await expectText(p, /배송 .*FLOW/); }, { covers: ['web.goods.shipping'] });
      await recorder.step(a, '단순 변심으로 반품을 요청하면 반품 배송비를 뺀 환급액을 미리 보여 준다', async (p) => {
        await p.getByRole('button', { name: '반품 요청' }).click();
        const dialog = p.getByRole('dialog', { name: '반품 요청' });
        const box = dialog.getByRole('checkbox').first();
        if (!(await box.isChecked())) await box.check({ force: true });
        await clickText(dialog, '단순 변심');
        await expectText(dialog, /반품 배송비 .*을 빼고/);
        await dialog.getByRole('button', { name: '반품을 요청합니다' }).click();
        await dialog.waitFor({ state: 'hidden' });
      }, { covers: ['web.goods.return'] });
      await confirmArrival(partner, (await partnerItems(partner, orderNumber))[0].itemId);
      await recorder.step(a, '파트너가 상품을 받자 환급이 끝난다', async (p) => { await p.reload(); await reloadUntil(p, p.getByText('환급 완료').filter({ visible: true }).first(), { times: 16 }); }, { covers: ['web.goods.return-refund'] });
    },
  },
  {
    id: 'W32-goods-pickup',
    app: 'web',
    title: '굿즈를 공연장에서 받기로 하고 교환권을 보여 준다',
    async run({ recorder, stage, cleanup }) {
      const event = await sharedEvent(stage, 'main', MAIN_EVENT);
      const { partner, done } = await loadStella(stage);
      cleanup(done);
      const slotsFrom = Date.parse(event.startsAt);
      const pickupSlots = [0, 1].map((i) => ({ eventId: event.eventId, startsAt: new Date(slotsFrom + i * HOUR).toISOString(), endsAt: new Date(slotsFrom + (i + 1) * HOUR).toISOString() }));
      const product = await publishProduct(partner, { name: `${TITLE_PREFIX} 야광 팔찌`, price: 8_000, attributes: { descriptionText: '공연장에서 바로 받는 팔찌입니다' }, fulfillments: ['PICKUP'], pickupSlots });
      cleanup(() => hideProduct(partner, product.productId));
      const a = await webFan({ recorder, stage }, '팬(휴대폰)', { device: PHONE });
      await recorder.step(a, '현장 수령 상품을 바로 구매하고 주문서에서 받을 시간대를 고른다', async (p) => {
        await p.goto(web(`/shop/${product.productId}`));
        await p.getByRole('button', { name: '바로 구매' }).filter({ visible: true }).first().click();
        await p.waitForURL(/\/shop\/checkout/);
        await p.getByRole('combobox', { name: /수령 시간대/ }).click();
        await p.getByRole('option').nth(0).click();
      }, { covers: ['web.goods.pickup-slot'] });
      await recorder.step(a, '배송비 없이 결제한다', async (p) => {
        await p.getByRole('radiogroup', { name: '결제수단' }).getByText('신용·체크카드').click();
        await p.getByRole('button', { name: /결제하기$/ }).first().click();
        await p.waitForURL(/pay-window/);
        await choosePay(p);
        await p.getByRole('link', { name: '주문 상세 보기' }).first().waitFor({ timeout: 45_000 });
      });
      await recorder.step(a, '주문 상세에 공연장에서 보여 줄 교환권이 있다', async (p) => {
        await p.getByRole('link', { name: '주문 상세 보기' }).first().click();
        await expectText(p, '현장 수령 때 이 교환권을 보여 주세요');
      }, { covers: ['web.goods.voucher'] });
      const orderId = new URL(a.page.url()).pathname.split('/').pop();
      await handOver(partner, (await shopOrder(a.fan, orderId)).pickupVoucher.code);
      await recorder.step(a, '현장에서 교환권을 읽자 받은 것으로 바뀌고 교환권이 사라진다', async (p) => {
        await p.reload();
        await expectText(p, /수령 \d|수령 완료|받음/);
        await expectGone(p, '현장 수령 때 이 교환권을 보여 주세요');
      }, { covers: ['web.goods.picked-up'] });
    },
  },
  {
    id: 'W33-addons',
    app: 'web',
    title: '산 표에 주차권을 더한다',
    async run({ recorder, stage, cleanup }) {
      const event = await sharedEvent(stage, 'main', MAIN_EVENT);
      const { partner, done } = await loadStella(stage);
      cleanup(done);
      const product = await publishProduct(partner, { type: 'PARKING', ticketLinked: true, linkedEventId: event.eventId, name: `${TITLE_PREFIX} 주차권`, price: 15_000, fulfillments: ['WALLET'], attributes: { vehicleNotice: '높이 2.1m가 넘는 차는 들어올 수 없습니다' } });
      cleanup(() => hideProduct(partner, product.productId));
      const a = await webFan({ recorder, stage }, '팬(휴대폰)', { device: PHONE });
      const { tickets: [ticket] } = await buyFor(stage, a.fan, event, 1);
      await recorder.step(a, '표에서 부가 상품을 누르면 이 회차의 주차권이 보인다', async (p) => {
        await p.goto(web(`/my/tickets/${ticket.ticketId}`));
        await p.getByRole('link', { name: /부가 상품/ }).first().click();
        await expectText(p, '주차권');
      }, { covers: ['web.addons.list'] });
      await recorder.step(a, '수량과 결제 금액을 확인하고 주문한다', async (p) => {
        await clickText(p, product.name);
        await p.getByRole('button', { name: /주문하고 결제하기$/ }).click();
        const pay = p.getByRole('button', { name: /₩15,000 결제하기$/ });
        await pay.waitFor({ timeout: 30_000 });
        await pay.click();
        await p.waitForURL(/pay-window/);
      }, { covers: ['web.addons.order'] });
      await recorder.step(a, '결제를 마치면 이 표 아래에 주차권이 붙는다', async (p) => {
        await choosePay(p);
        await p.getByRole('link', { name: '주문 상세 보기' }).first().waitFor({ timeout: 45_000 });
        await p.goto(web(`/my/tickets/${ticket.ticketId}/addons`));
        await reloadUntil(p, p.getByText('1매').filter({ visible: true }).first());
      }, { covers: ['web.addons.owned'] });
    },
  },
];
