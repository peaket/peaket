// WEB-SHOP ④⑤: 굿즈 상세 응답(getShopProduct)을 화면 값으로 바꾸고, 404·5xx 갈래와 수령 방식 고르기를 고정한다.
// 정본: openapi ShopProduct·ShopProductPickupSlotsItem·SellerInfo, docs/frontend.md §2.5 '/shop/[productId]' 행, d5 §5.15.
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { test } from 'node:test';

register('../../../shared/lib/test-ts-resolve.mjs', import.meta.url);
const { isShopProductId, linkedEventHrefOf, loadFailureOf, pickupGuideOf, pickupOptionsOf, salePeriodTextOf } = await import('./detail.ts');
const { toProductDetail } = await import('../../../entities/product/model.ts');

const PRODUCT_ID = '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01';
const EVENT_ID = '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4d01';
const SLOT_WITH_TICKET = '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4f01';
const SLOT_OPEN = '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4f02';

const product = (over = {}) => ({
  productId: PRODUCT_ID,
  type: 'MERCH',
  name: 'LUMEN 공식 응원봉',
  imageUrl: 'https://img.peaket.example/products/lightstick',
  imageAlt: 'LUMEN 공식 응원봉 사진',
  price: 35000,
  shippingFee: 3000,
  fulfillments: ['DELIVERY', 'PICKUP'],
  sellerName: '(주)스텔라엔터테인먼트',
  saleStatus: 'ON_SALE',
  limitedQuantity: 120,
  remainingQuantity: 119,
  perAccountLimit: 2,
  linkedEventId: EVENT_ID,
  linkedEventStartsAt: '2026-10-25T09:00:00.000Z',
  descriptionText: '공식 응원봉입니다.',
  options: [
    { name: '색상', values: ['화이트', '블랙'] },
    { name: '사이즈', values: ['S', 'M', ''] },
    { name: '빈 옵션', values: [] },
  ],
  saleStartsAt: '2026-11-01T03:00:00.000Z', // 11/1(토) 12:00 KST
  saleEndsAt: '2026-11-20T14:59:00.000Z', // 11/20(금) 23:59 KST
  returnShippingFee: 3000,
  transferable: true,
  pickupSlots: [
    { pickupSlotId: SLOT_WITH_TICKET, eventId: EVENT_ID, startsAt: '2026-11-20T06:00:00.000Z', endsAt: '2026-11-20T07:30:00.000Z', ticketHoldersOnly: true },
    { pickupSlotId: SLOT_OPEN, eventId: EVENT_ID, startsAt: '2026-11-20T08:00:00.000Z', endsAt: '2026-11-20T09:00:00.000Z' },
    { pickupSlotId: 'broken', startsAt: 'not-a-date', endsAt: '2026-11-20T09:00:00.000Z' },
  ],
  seller: {
    legalName: '(주)스텔라엔터테인먼트',
    representative: '김별',
    address: '서울 어딘가 1',
    phone: '02-0000-0000',
    email: 'seller@peaket.example',
    businessRegNo: '000-00-00000',
    mailOrderReportNo: '2026-서울-0000',
  },
  ...over,
});

test('WEB-SHOP ① 상세는 제목·가격·옵션·수령 시간대·판매 기간·1인 한도·반품 배송비·판매자·이미지를 서버 값으로 그린다', () => {
  const d = toProductDetail(product());
  assert.ok(d);
  assert.equal(d.id, PRODUCT_ID);
  assert.equal(d.title, 'LUMEN 공식 응원봉');
  assert.equal(d.price, 35000);
  assert.equal(d.imageUrl, 'https://img.peaket.example/products/lightstick');
  assert.equal(d.delivery, 'ship-or-site');
  assert.equal(d.perAccountLimit, 2);
  assert.equal(d.returnShippingFee, 3000);
  assert.equal(d.roundText, '10/25(일) 18:00 회차');
  assert.equal(d.saleStatus, 'ON_SALE');
  assert.equal(d.stockText, '한정 119개 남음');
  // 옵션은 이름마다 하나, 첫 값을 기본으로; 값이 빈 옵션은 뺀다
  assert.deepEqual(d.options, [
    { label: '색상', values: ['화이트', '블랙'], defaultValue: '화이트' },
    { label: '사이즈', values: ['S', 'M'], defaultValue: 'S' },
  ]);
  // 끝난 시간대·꼴 밖 시간대는 서버가 빼지만, 응답이 깨져도 화면을 깨지 않게 한 번 더 거른다
  assert.deepEqual(
    d.pickupSlots.map((s) => s.pickupSlotId),
    [SLOT_WITH_TICKET, SLOT_OPEN],
  );
  assert.equal(d.seller.legalName, '(주)스텔라엔터테인먼트');
  assert.equal(d.seller.mailOrderNo, '2026-서울-0000');
  assert.equal(salePeriodTextOf(d), '판매 기간 11/1(일) 12:00 ~ 11/20(금) 23:59');
  assert.equal(linkedEventHrefOf(d), `/events/${EVENT_ID}`);
});

test('WEB-SHOP ① 판매자 신원정보가 덜 찼거나 꼴에 맞지 않는 상품은 그리지 않는다', () => {
  assert.equal(toProductDetail(product({ productId: '' })), undefined);
  assert.equal(toProductDetail(product({ price: -1 })), undefined);
  const noSeller = toProductDetail(product({ seller: { ...product().seller, phone: '' } }));
  assert.equal(noSeller.seller, undefined);
  const noOption = toProductDetail(product({ options: [] }));
  assert.equal(noOption.options, undefined);
});

test('WEB-SHOP ① 수령 방식 고르기는 응답의 fulfillments·pickupSlots로 만든다(티켓 전용 시간대는 티켓이 있을 때만)', () => {
  const d = toProductDetail(product());
  const withTicket = pickupOptionsOf(d, true);
  assert.deepEqual(
    withTicket.map((o) => o.value),
    ['ship', `slot:${SLOT_WITH_TICKET}`, `slot:${SLOT_OPEN}`],
  );
  assert.equal(withTicket[0].label, '택배 배송');
  assert.match(String(withTicket[0].description), /배송지는 주문서/);
  assert.equal(withTicket[1].description, '티켓 소지자 전용 수령 시간대');
  assert.equal(withTicket[2].description, '현장 수령 시간대');
  const withoutTicket = pickupOptionsOf(d, false);
  assert.deepEqual(
    withoutTicket.map((o) => o.value),
    ['ship', `slot:${SLOT_OPEN}`],
  );
  // 부가 상품(월렛 이용권)은 수령 방식이 없다
  assert.deepEqual(pickupOptionsOf(toProductDetail(product({ fulfillments: ['WALLET'], pickupSlots: [] })), true), []);
});

test('WEB-SHOP ① 현장 수령 안내는 공연장·공연 일시·수령 시간대를 공연별로 묶는다', () => {
  const d = toProductDetail(
    product({
      pickupEvents: [
        {
          eventId: EVENT_ID,
          title: 'LUMEN 콘서트 2026 서울',
          startsAt: '2026-11-20T10:00:00.000Z',
          placeName: '피켓 아레나',
          placeAddress: '서울특별시 예시구 아레나로 1',
        },
      ],
    }),
  );
  const guide = pickupGuideOf(d);
  assert.equal(guide.hasPickup, true);
  assert.equal(guide.events.length, 1);
  assert.equal(guide.events[0].eventId, EVENT_ID);
  assert.equal(guide.events[0].title, 'LUMEN 콘서트 2026 서울');
  assert.equal(guide.events[0].placeName, '피켓 아레나');
  assert.equal(guide.events[0].placeAddress, '서울특별시 예시구 아레나로 1');
  assert.equal(guide.events[0].startsAtText, '11/20(금) 19:00');
  assert.deepEqual(
    guide.events[0].slots.map((s) => [s.id, s.timeText, s.ticketHoldersOnly]),
    [
      [SLOT_WITH_TICKET, '11/20(금) 15:00 ~ 16:30', true],
      [SLOT_OPEN, '11/20(금) 17:00 ~ 18:00', false],
    ],
  );
  // 현장 수령이 없는 상품은 안내를 그리지 않는다
  assert.deepEqual(pickupGuideOf(toProductDetail(product({ fulfillments: ['DELIVERY'], pickupSlots: [] }))), { hasPickup: false, events: [] });
});

test('WEB-SHOP ④⑤ 404는 없는 상품, 5xx는 문의 번호가 있는 오류 화면이다', () => {
  assert.deepEqual(loadFailureOf({ status: 404 }), { kind: 'missing' });
  assert.deepEqual(loadFailureOf({ status: 500, traceId: 'tr-1' }), { kind: 'error', traceId: 'tr-1' });
  assert.deepEqual(loadFailureOf(new TypeError('fetch failed')), { kind: 'error' });
  assert.deepEqual(loadFailureOf({ status: 429 }), { kind: 'error' });
});

test('WEB-SHOP ④ 실제 상품 주소는 소문자 UUID만 받는다', () => {
  assert.equal(isShopProductId(PRODUCT_ID), true);
  assert.equal(isShopProductId(PRODUCT_ID.toUpperCase()), false);
  assert.equal(isShopProductId('gds-lumen-lightstick'), false);
  assert.equal(isShopProductId(''), false);
});

test('WEB-SHOP ① 판매 기간은 있는 쪽만 쓴다', () => {
  assert.equal(salePeriodTextOf({}), undefined);
  assert.equal(salePeriodTextOf({ saleEndsAt: '2026-11-20T14:59:00.000Z' }), '11/20(금) 23:59까지 판매');
  assert.equal(salePeriodTextOf({ saleStartsAt: '2026-11-01T03:00:00.000Z' }), '11/1(일) 12:00부터 판매');
  assert.equal(salePeriodTextOf({ saleStartsAt: 'x', saleEndsAt: 'y' }), undefined);
});
