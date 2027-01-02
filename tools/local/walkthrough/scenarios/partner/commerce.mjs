// 파트너의 굿즈와 부가 상품: 만들기, 보내기, 반품, 정산
import { orderPickup, payMerch, requestReturn, shipOrder, shopOrder } from '../../../flows/lib/merch.mjs';
import { createFan } from '../../../flows/lib/fan.mjs';
import { solidPng } from '../../../flows/lib/event.mjs';
import { simulatorOf } from '../../../flows/lib/payment.mjs';
import { URLS } from '../../../flows/lib/stage.mjs';
import { adminSecrets, freshCode, untilNextCode } from '../../lib/actors.mjs';
import { asAdmin, consoleActor, kstInput, ownShow, paidGoods, tag, WHO } from '../../lib/consoles.mjs';
import { expectGone, expectText } from '../../lib/expect.mjs';

const PRODUCTS = `${URLS.partnerWeb}/products`;
const SHIPPING = `${PRODUCTS}?tab=ship`;
const rowOf = (p, orderNumber) => p.getByRole('region', { name: '배송·반품 주문 표' }).getByRole('row').filter({ hasText: orderNumber });
const invoiceNo = () => `69${Date.now().toString().slice(-10)}`;

export default [
  {
    id: 'P12-goods',
    app: 'partner',
    title: '굿즈를 만들어 팔고 사진과 상태를 바꾼다',
    async run(ctx) {
      const { recorder } = ctx;
      const a = await consoleActor(ctx, '파트너 관리자', WHO.partnerAdmin);
      const show = await ownShow(ctx, '굿즈를 받는 공연');
      const name = `[영상] 응원봉 ${tag()}`;
      await recorder.step(a, '상품 만들기를 열고 빈 채로 게시하면 채울 칸을 알려 준다', async (p) => {
        await p.goto(PRODUCTS);
        await p.getByRole('link', { name: '상품 만들기' }).last().click();
        await p.getByRole('button', { name: '스토어에 게시하기' }).click();
        await p.getByRole('alert').first().waitFor();
      }, { covers: ['partner.product.goods'] });
      await recorder.step(a, '이름과 가격, 수량, 반품 주소를 적고 초안으로 저장한다', async (p) => {
        await p.getByLabel(/^상품명/).fill(name);
        await p.getByLabel(/^가격/).fill('15000');
        await p.getByLabel(/^한정 수량/).fill('100');
        await p.getByLabel(/^한 사람 최대 수량/).fill('2');
        await p.getByLabel(/^반품 받을 주소/).fill('서울특별시 예시구 시험로 1');
        await p.getByLabel(/^옵션/).fill('색상: 인디고, 화이트');
        await p.getByLabel(/저장 상태/).selectOption({ label: '초안으로 저장' });
        await p.getByRole('button', { name: '초안으로 저장하기' }).click();
        await p.getByRole('heading', { name: '상품 고치기' }).waitFor();
      }, { covers: ['partner.product.goods', 'partner.product.draft'] });
      await recorder.step(a, '사진을 올리고 설명을 적는다', async (p) => {
        await p.getByLabel('상품 사진 파일').setInputFiles({ name: 'light.png', mimeType: 'image/png', buffer: solidPng(900, 900, [41, 128, 185]) });
        await p.getByLabel(/^사진 설명/).fill('파란 불이 켜진 응원봉');
        await p.getByRole('button', { name: /사진.*올리기|이 사진으로/ }).click();
        await p.getByRole('img', { name: /응원봉|상품 사진/ }).first().waitFor({ timeout: 30_000 });
      }, { covers: ['partner.product.picture'] });
      await recorder.step(a, '공연 당일 현장 수령도 받게 하고 시간대를 정해 게시한다', async (p) => {
        await p.getByRole('checkbox', { name: '현장 수령(공연 당일)' }).check();
        await p.getByRole('button', { name: '시간대 더하기' }).click();
        const slot = p.getByRole('group', { name: '수령 시간대 1' });
        await slot.getByLabel('공연', { exact: true }).selectOption({ label: show.title });
        await slot.getByLabel(/회차/).selectOption({ index: 1 });
        const startsAt = Date.parse(show.startsAt);
        await slot.getByLabel(/받기 시작/).fill(kstInput(startsAt - 2 * 3_600_000));
        await slot.getByLabel(/받기 끝/).fill(kstInput(startsAt - 3_600_000));
        await p.getByLabel(/저장 상태/).selectOption({ label: '게시' });
        await p.getByRole('button', { name: '고치기 저장' }).click();
        await expectText(p, /저장했습니다/);
      }, { covers: ['partner.product.goods-pickup', 'partner.product.edit'] });
      await recorder.step(a, '목록에서 유형과 상태, 연결 공연으로 찾는다', async (p) => {
        await p.goto(PRODUCTS);
        await p.getByRole('group', { name: '상품 유형으로 거르기' }).getByRole('button', { name: '굿즈', exact: true }).click();
        await p.getByLabel('상품 이름').fill(name);
        await p.getByLabel('상태', { exact: true }).selectOption({ label: '판매 중' });
        await p.getByRole('button', { name: '찾기' }).click();
        await p.getByRole('link', { name: `${name} 고치기` }).waitFor();
      }, { covers: ['partner.product.list'] });
      await recorder.step(a, '다 팔았다고 보고 상품을 숨긴다', async (p) => {
        await p.getByRole('link', { name: `${name} 고치기` }).click();
        await p.getByLabel(/저장 상태/).selectOption({ label: '숨김' });
        await p.getByRole('button', { name: '고치기 저장' }).click();
        await expectText(p, /저장했습니다/);
      }, { covers: ['partner.product.edit'] });
      await recorder.step(a, '티켓을 산 사람만 사는 VIP 패키지도 만든다', async (p) => {
        await p.goto(`${PRODUCTS}/new`);
        await p.getByLabel(/^상품 유형/).selectOption({ label: 'VIP 패키지' });
        await p.getByLabel(/^상품명/).fill(`[영상] VIP 패키지 ${tag()}`);
        await p.getByLabel(/^가격/).fill('50000');
        await p.getByLabel(/^연결 공연/).selectOption({ label: show.title });
        await p.getByLabel(/^연결 회차/).selectOption({ index: 1 });
        await p.getByLabel(/저장 상태/).selectOption({ label: '초안으로 저장' });
        await p.getByRole('button', { name: '초안으로 저장하기' }).click();
        await p.getByRole('heading', { name: '상품 고치기' }).waitFor();
      }, { covers: ['partner.product.addon'] });
      await recorder.step(a, '굿즈 주문 현황을 기간과 공연으로 나눠 본다', async (p) => {
        await p.goto(`${PRODUCTS}/orders`);
        await p.getByLabel('기간').selectOption({ label: '최근 90일' });
        await p.getByRole('group', { name: '굿즈 주문 요약' }).waitFor();
        await p.getByRole('img', { name: /^일자별 주문 그래프/ }).waitFor();
        await p.getByRole('button', { name: '표로 보기' }).click();
        await p.getByLabel('공연', { exact: true }).selectOption({ label: show.title });
        await expectText(p, '이 공연에서 현장 수령하는 주문만 셉니다');
      }, { covers: ['partner.product.orders'] });
    },
  },
  {
    id: 'P13-shipping',
    app: 'partner',
    title: '주문 들어온 굿즈를 보내고, 잘못 적은 송장을 고친다',
    async run(ctx) {
      const { recorder, stage } = ctx;
      const { paid } = await paidGoods(ctx, { name: `[영상] 포스터 ${tag()}`, orders: 4 });
      const [byHand, byScan, byFile, outOfStock] = paid.map((x) => x.order.orderNumber);
      const a = await consoleActor(ctx, '파트너 관리자', WHO.partnerAdmin);
      await recorder.step(a, '배송 준비 중인 주문만 모아 보고 배송지를 연다', async (p) => {
        await p.goto(SHIPPING);
        await p.getByLabel('상태', { exact: true }).selectOption({ label: '배송 준비' });
        await p.getByLabel('수령 방식').selectOption({ label: '택배' });
        await rowOf(p, byHand).getByRole('button', { name: '배송지 보기' }).click();
        const d = p.getByRole('dialog').last();
        await expectText(d, '볼 수 있는 기간');
        await d.getByRole('button', { name: '닫기' }).click();
      }, { covers: ['partner.ship.filter', 'partner.ship.address'] });
      await recorder.step(a, '한 건은 송장 번호를 적어 등록한다', async (p) => {
        await rowOf(p, byHand).getByRole('button', { name: '송장 등록' }).click();
        await p.getByLabel('송장 번호', { exact: true }).fill(invoiceNo());
        await p.getByRole('button', { name: '송장 등록하기' }).click();
        await expectText(p, /송장을 등록했습니다|등록했습니다/);
      }, { covers: ['partner.ship.invoice'] });
      await recorder.step(a, '다음 것은 주문서와 송장의 바코드를 이어서 찍는다', async (p) => {
        await p.getByRole('button', { name: '바코드로 등록' }).click();
        const form = p.getByRole('form', { name: '송장 스캔' });
        await form.getByLabel('택배사').selectOption({ label: 'CJ대한통운' });
        // 바코드 리더기는 글자를 치고 Enter를 누르는 키보드다
        for (const scanned of [byScan, invoiceNo()]) {
          await form.getByRole('textbox').fill(scanned);
          await p.keyboard.press('Enter');
        }
        await p.getByRole('list', { name: '방금 등록한 송장' }).getByText(byScan).waitFor();
      }, { covers: ['partner.ship.scan'] });
      await recorder.step(a, '택배사 파일로 여러 건을 등록한다. 모르는 주문은 까닭과 함께 빠진다', async (p) => {
        await p.getByRole('button', { name: '파일로 여러 건 등록' }).click();
        const download = p.waitForEvent('download');
        await p.getByRole('button', { name: '양식 내려받기' }).click();
        await download;
        await p.getByLabel('송장 파일').setInputFiles({ name: 'invoices.csv', mimeType: 'text/csv', buffer: Buffer.from(`주문 번호,택배사,운송장 번호\n${byFile},CJ대한통운,${invoiceNo()}\nM990101000001,CJ대한통운,${invoiceNo()}\n`) });
        await expectText(p, '등록할 수 있는 송장 1건');
        await expectText(p, /안 맞는 것이 1건/);
        await p.getByRole('button', { name: /파일 등록하기/ }).click();
        await expectText(p, /반영/);
      }, { covers: ['partner.ship.file', 'partner.ship.template'] });
      await recorder.step(a, '재고가 떨어진 상품은 보낼 수 없다고 알리고 전액 환급한다', async (p) => {
        await rowOf(p, outOfStock).getByRole('button', { name: '보낼 수 없음' }).click();
        await p.getByRole('button', { name: '취소하고 환급하기' }).click();
        await expectText(p, /주문을 취소했습니다/);
      }, { covers: ['partner.ship.unavailable'] });
      await untilNextCode(stage, WHO.partnerAdmin);
      await recorder.step(a, '배송 명단을 사유와 패스키로 확인하고 내려받는다', async (p) => {
        await p.getByRole('button', { name: '배송 명단 내려받기' }).click();
        const d = p.getByRole('dialog').last();
        await d.getByLabel(/다운로드 사유/).fill('영상 촬영: 송장 출력');
        await d.getByLabel(/비밀번호/).fill(adminSecrets(stage, WHO.partnerAdmin).password);
        await d.getByLabel(/인증 앱 코드/).fill(await freshCode(stage, WHO.partnerAdmin));
        const download = p.waitForEvent('download', { timeout: 30_000 });
        await d.getByRole('button', { name: /내려받기/ }).last().click();
        await download;
        await expectText(p, /배송 명단을 내려받았습니다/);
      }, { covers: ['partner.ship.export'] });
    },
  },
  {
    id: 'P14-returns',
    app: 'partner',
    title: '돌아온 굿즈를 확인해 환급하고, 훼손된 것은 거절한다',
    async run(ctx) {
      const { recorder, stage } = ctx;
      const { paid } = await paidGoods(ctx, { name: `[영상] 티셔츠 ${tag()}`, orders: 2 });
      await asAdmin(ctx, WHO.partnerAdmin, async (partner) => {
        for (const { fan, order } of paid) {
          const { items } = (await partner.client.call('배송 목록', `GET /v1/partner/merch-order-items?orderNumber=${order.orderNumber}`)).body;
          await shipOrder(partner, order.orderId, items, invoiceNo());
          const seen = await shopOrder(fan, order.orderId);
          await requestReturn(fan, order.orderId, seen.items.map((i) => i.itemId));
        }
      });
      const [fine, damaged] = paid.map((x) => x.order.orderNumber);
      const a = await consoleActor(ctx, '파트너 관리자', WHO.partnerAdmin);
      await recorder.step(a, '반품 요청만 모아 보고 반품 송장을 적는다', async (p) => {
        await p.goto(SHIPPING);
        await p.getByLabel('상태', { exact: true }).selectOption({ label: '반품 요청' });
        await rowOf(p, fine).getByRole('button', { name: '반품 송장' }).click();
        const d = p.getByRole('dialog').last();
        await d.getByLabel('송장 번호').fill(invoiceNo());
        await d.getByRole('button', { name: '반품 송장 등록하기' }).click();
        await expectText(p, /반품 송장을 등록했습니다/);
      }, { covers: ['partner.ship.return-invoice'] });
      await recorder.step(a, '도착한 상품을 살펴보고 도착을 확인하면 환급이 시작된다', async (p) => {
        await rowOf(p, fine).getByRole('button', { name: '반품 도착 확인' }).click();
        await p.getByRole('button', { name: '도착 확인하기' }).click();
        await expectText(p, /반품 도착을 확인했습니다/);
      }, { covers: ['partner.ship.return-arrival'] });
      await recorder.step(a, '입은 자국이 있는 것은 근거를 적어 거절한다. PEAKET이 분쟁으로 다시 본다', async (p) => {
        await rowOf(p, damaged).getByRole('button', { name: '거절' }).click();
        const d = p.getByRole('dialog').last();
        await d.getByRole('radio').nth(1).check();
        await d.getByLabel(/근거/).fill('세탁한 흔적과 얼룩이 있습니다');
        await d.getByRole('button', { name: /반품 거절하/ }).click();
        await expectText(p, /반품을 거절했습니다/);
      }, { covers: ['partner.ship.return-reject'] });
    },
  },
  {
    id: 'P15-pickup',
    app: 'partner',
    title: '공연 날 현장에서 교환권을 보고 굿즈를 내준다',
    async run(ctx) {
      const { recorder, stage } = ctx;
      const show = await ownShow(ctx, '현장 수령');
      const startsAt = Date.parse(show.startsAt);
      const product = await asAdmin(ctx, WHO.partnerAdmin, async (partner) =>
        (await partner.client.call('현장 수령 상품 게시', 'POST /v1/partner/products', {
          headers: { 'idempotency-key': crypto.randomUUID() }, expected: [201],
          body: {
            type: 'MERCH', ticketLinked: false, status: 'PUBLISHED', name: `[영상] 엽서 ${tag()}`, price: 5_000, fulfillments: ['PICKUP'], shippingFee: 3_000, returnShippingFee: 3_000, returnAddress: '서울특별시 예시구 시험로 1', attributes: { descriptionText: '영상 촬영용 상품입니다' },
            pickupSlots: [{ eventId: show.eventId, startsAt: new Date(startsAt - 2 * 3_600_000).toISOString(), endsAt: new Date(startsAt - 3_600_000).toISOString() }],
          },
        })).body);
      const fan = await createFan(stage, 'video');
      const order = await orderPickup(fan, [{ productId: product.productId, quantity: 1 }], product.pickupSlots[0].pickupSlotId);
      await payMerch({ stage, results: recorder, simulator: simulatorOf(stage), fan, orderId: order.orderId });
      const voucherToken = (await shopOrder(fan, order.orderId)).pickupVoucher.code;
      const a = await consoleActor(ctx, '현장 부스 담당', WHO.partnerMember);
      await recorder.step(a, '모르는 교환권은 받지 않는다', async (p) => {
        await p.goto(SHIPPING);
        await p.getByRole('button', { name: '현장 수령 확인' }).click();
        await p.getByLabel('교환권 값').fill('not-a-voucher');
        await p.getByRole('button', { name: '수령 확인하기' }).click();
        await p.getByRole('form', { name: '현장 수령' }).getByRole('alert').waitFor();
      }, { covers: ['partner.ship.pickup'] });
      await recorder.step(a, '손님의 교환권을 찍으면 내줄 상품이 나오고, 같은 교환권은 다시 쓸 수 없다', async (p) => {
        const field = p.getByLabel('교환권 값');
        await field.evaluate((e) => e.setAttribute('data-walkthrough-secret', ''));
        await field.fill(voucherToken);
        await p.keyboard.press('Enter');
        await expectText(p, '수령 처리했습니다. 아래 상품을 내주세요');
        await field.fill(voucherToken);
        await p.keyboard.press('Enter');
        await p.getByRole('form', { name: '현장 수령' }).getByRole('alert').waitFor();
      }, { covers: ['partner.ship.pickup'] });
    },
  },
  {
    id: 'P16-goods-settlement',
    app: 'partner',
    title: '상품 정산서를 받아 보고 금액이 다르면 이의를 낸다',
    async run(ctx) {
      const { recorder } = ctx;
      const a = await consoleActor(ctx, '파트너 관리자', WHO.partnerAdmin);
      await recorder.step(a, '정산을 기다리는 금액과 최근 정산서를 본다', async (p) => {
        await p.goto(`${PRODUCTS}?tab=settle`);
        await p.getByRole('group', { name: '상품 정산 요약' }).waitFor();
        await p.getByRole('region', { name: '결제 상점별 상품 정산서 표' }).getByRole('row').nth(1).waitFor();
      }, { covers: ['partner.goods-settle.view'] });
      await recorder.step(a, '정산서를 엑셀 파일로 받는다', async (p) => {
        await p.getByRole('button', { name: /정산서 내려받기$/ }).first().click();
        const download = p.waitForEvent('download');
        await p.getByRole('button', { name: '파일 받기' }).click();
        await download;
      }, { covers: ['partner.goods-settle.download'] });
      await recorder.step(a, '금액이 다른 정산서에 이의를 내면 그 정산서만 지급이 멈춘다', async (p) => {
        await p.getByRole('button', { name: '이의 제기', exact: true }).first().click();
        const d = p.getByRole('dialog', { name: '상품 정산서 이의 제기' });
        await d.getByRole('radio').first().check();
        await d.getByLabel(/설명/).fill('영상 촬영: 반품한 주문의 금액이 빠지지 않은 것 같습니다');
        await d.getByRole('button', { name: '이의 제기하기' }).click();
        await expectText(p, /이의를 접수했습니다/);
        await expectGone(p, '상품 정산서 이의 제기');
      }, { covers: ['partner.goods-settle.dispute'] });
    },
  },
];
