// SCR-023 상품 목록·빌더가 계약 값을 화면 값으로 바꾸고, 저장 본문을 화면에서 먼저 검사한다.
// 서버가 다시 검사한다. 여기 검사는 빈 칸을 바로 보여 주려는 것이다(docs/api/guidelines.md §12).
import '@peaket/validation/zod-browser';
import type { Fulfillment, PartnerProductDetail, PartnerProductSummary, PartnerProductUpdateBody, ProductStatus } from '@/shared/api/partner-live';
import { isForbidden, isProblem, problemMessage } from '../../../shared/api/problem.ts';
import { refusedFields } from '@peaket/api-client/field-errors';
import { PER_ACCOUNT_LIMIT_MAX, PER_ACCOUNT_LIMIT_MIN } from '@peaket/validation/product-types';
import { routes } from '../../../shared/config/routes.ts';
import { kstInputToIso, kstInputValue } from '../../../shared/lib/kst.ts';
import { pickupSlotErrors, pickupSlotValueOf, toPickupSlotInput, type PickupSlotValue } from './pickup-slots.ts';
import { optionsText, parseOptions } from './product-options.ts';

export const PRODUCT_STATUS_LABEL: Record<ProductStatus, string> = {
  DRAFT: '초안',
  NOT_STARTED: '판매 전',
  ON_SALE: '판매 중',
  SOLD_OUT: '품절',
  ENDED: '판매 끝',
  HIDDEN: '숨김',
};

export const PRODUCT_STATUS_BADGE: Record<ProductStatus, string> = {
  DRAFT: 'badge badge-outline',
  NOT_STARTED: 'badge badge-outline',
  ON_SALE: 'badge badge-success',
  SOLD_OUT: 'badge',
  ENDED: 'badge',
  HIDDEN: 'badge',
};

export const FULFILLMENT_LABEL: Record<Fulfillment, string> = {
  DELIVERY: '택배 배송',
  PICKUP: '현장 수령',
  WALLET: '월렛 이용권',
};

const PRODUCT_TYPE_LABEL: Record<string, string> = {
  MERCH: '공식 굿즈',
  PARKING: '공연장 주차권',
  VIP: 'VIP 패키지',
  FAST_LANE: '패스트레인',
};

/** 상품 유형의 이름. 서버에 새로 생긴 유형은 코드 대신 '기타 상품'이라고 한다 */
export function productTypeLabel(type: string): string {
  return PRODUCT_TYPE_LABEL[type] ?? '기타 상품';
}

export function formatWon(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `₩${Math.trunc(value).toLocaleString('ko-KR')}`;
}

export interface PriceView {
  main: string;
  sub?: string;
}

/** 굿즈 스토어 목록의 표시 가격(총금액 규칙, d5 §5.15 ⑬). */
export function priceView(p: Pick<PartnerProductSummary, 'price' | 'shippingFee' | 'fulfillments'>): PriceView {
  const fee = p.shippingFee ?? 0;
  const delivery = p.fulfillments.includes('DELIVERY');
  const other = p.fulfillments.some((f) => f !== 'DELIVERY');
  if (!delivery) return { main: formatWon(p.price) };
  if (other) return { main: formatWon(p.price), sub: `택배 배송비 ${formatWon(fee)} 별도(현장 수령 무료)` };
  return { main: `배송비 포함 ${formatWon(p.price + fee)}`, sub: `상품 ${formatWon(p.price)} + 배송비 ${formatWon(fee)}` };
}

export function stockText(p: Pick<PartnerProductSummary, 'stockRemaining' | 'stockTotal'>): string {
  if (p.stockTotal === null && p.stockRemaining === null) return '한정 없음';
  if (p.stockRemaining === null) return `— / ${p.stockTotal?.toLocaleString('ko-KR') ?? '—'}`;
  if (p.stockTotal === null) return `${p.stockRemaining.toLocaleString('ko-KR')} / —`;
  return `${p.stockRemaining.toLocaleString('ko-KR')} / ${p.stockTotal.toLocaleString('ko-KR')}`;
}

export function periodText(p: Pick<PartnerProductSummary, 'saleStartsAt' | 'saleEndsAt'>): { from: string; to: string } {
  return { from: kstText(p.saleStartsAt), to: kstText(p.saleEndsAt) };
}

/** 'YYYY-MM-DDTHH:mm:ssZ' → 'M/D(요일) HH:mm'. 값이 없으면 '—'. */
export function kstText(value: string | null | undefined): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  const parts = new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    month: 'numeric',
    day: 'numeric',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('month')}/${get('day')}(${get('weekday')}) ${get('hour')}:${get('minute')}`;
}

export interface ProductFormValues {
  type: string;
  name: string;
  price: string;
  shippingFee: string;
  returnShippingFee: string;
  returnAddress: string;
  ticketLinked: boolean;
  linkedProductionId: string;
  linkedEventId: string;
  limitedQty: string;
  /** 판매 시작·끝(KST 'YYYY-MM-DDTHH:mm'). 비우면 게시하자마자, 끝없이 판다 */
  saleStartsAt: string;
  saleEndsAt: string;
  /** 한 사람이 살 수 있는 수량. 비우면 한도가 없다 */
  perAccountLimit: string;
  fulfillments: Fulfillment[];
  /** 현장 수령 시간대. 현장 수령을 끄면 보내지 않고 저장된 것을 그대로 둔다 */
  pickupSlots: PickupSlotValue[];
  transferable: boolean;
  status: 'DRAFT' | 'PUBLISHED' | 'HIDDEN';
  description: string;
  /** 한 줄에 옵션 하나(이름: 값, 값) */
  options: string;
  /** 유형별 속성 가운데 화면이 모르는 칸. 고칠 때 지우지 않고 그대로 다시 보낸다. */
  attributes: Record<string, unknown>;
}

export const EMPTY_PRODUCT_FORM: ProductFormValues = {
  type: 'MERCH',
  name: '',
  price: '',
  shippingFee: '3,000',
  returnShippingFee: '3,000',
  returnAddress: '',
  ticketLinked: false,
  linkedProductionId: '',
  linkedEventId: '',
  limitedQty: '',
  saleStartsAt: '',
  saleEndsAt: '',
  perAccountLimit: '',
  fulfillments: ['DELIVERY'],
  pickupSlots: [],
  transferable: false,
  status: 'PUBLISHED',
  description: '',
  options: '',
  attributes: {},
};

/** 부가 상품은 월렛 이용권으로만 준다(ADR-0301). 다른 방식으로 저장하면 아무도 주문할 수 없다 */
export const ADDON_FULFILLMENTS: Fulfillment[] = ['WALLET'];

export function detailToForm(p: PartnerProductDetail): ProductFormValues {
  return {
    type: p.type,
    name: p.name,
    price: commaDigits(String(p.price)),
    shippingFee: p.shippingFee === null ? '' : commaDigits(String(p.shippingFee)),
    returnShippingFee: p.returnShippingFee === null ? '' : commaDigits(String(p.returnShippingFee)),
    returnAddress: p.returnAddress ?? '',
    ticketLinked: p.ticketLinked,
    linkedProductionId: p.linkedProductionId ?? '',
    linkedEventId: p.linkedEventId ?? '',
    limitedQty: p.limitedQty === null ? '' : commaDigits(String(p.limitedQty)),
    saleStartsAt: kstInputValue(p.saleStartsAt),
    saleEndsAt: kstInputValue(p.saleEndsAt),
    perAccountLimit: typeof p.attributes?.perAccountLimit === 'number' ? String(p.attributes.perAccountLimit) : '',
    fulfillments: p.ticketLinked ? ADDON_FULFILLMENTS : p.fulfillments,
    pickupSlots: (p.pickupSlots ?? []).map(pickupSlotValueOf),
    transferable: p.transferable,
    status: p.status === 'DRAFT' ? 'DRAFT' : p.status === 'HIDDEN' ? 'HIDDEN' : 'PUBLISHED',
    description: typeof p.attributes?.descriptionText === 'string' ? p.attributes.descriptionText : '',
    options: optionsText(p.attributes?.options),
    attributes: { ...(p.attributes ?? {}) },
  };
}

function integer(value: string): number | null {
  const t = value.replaceAll(',', '').trim();
  if (t === '') return null;
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return Number.isSafeInteger(n) ? n : null;
}

const DESCRIPTION_MAX = 2_000;
const chars = (s: string): number => [...s].length;
const PICKUP_SLOTS_REQUIRED = '현장 수령 시간대를 하나 이상 더해 주세요. 시간대가 없으면 현장 수령으로 주문할 수 없습니다';

export interface ProductFormResult {
  body: PartnerProductUpdateBody | null;
  errors: Partial<Record<Exclude<keyof ProductFormValues, 'pickupSlots'> | 'pickupSlots', string>> & { slotRows?: Record<string, string> };
}

/** 칸마다의 오류 글 */
export type ProductFormErrors = ProductFormResult['errors'];

/** 화면 입력 → 저장 본문. 서버 검사 전에 빈 칸·범위만 본다. saved는 고치는 상품의 마지막으로 아는 서버 값이다 */
export function buildProductBody(v: ProductFormValues, saved: Pick<PartnerProductDetail, 'pickupSlots'> | null = null, nowMs = Date.now()): ProductFormResult {
  const errors: ProductFormResult['errors'] = {};
  const name = v.name.trim();
  if (name.length < 1) errors.name = '상품명을 적어 주세요';
  else if (name.length > 100) errors.name = '상품명은 100자까지입니다';
  if (!v.type.trim()) errors.type = '상품 유형을 골라 주세요';
  const price = integer(v.price);
  if (price === null) errors.price = '가격을 숫자로 적어 주세요';
  if (v.fulfillments.length === 0) errors.fulfillments = '수령 방식을 하나 이상 골라 주세요';
  const delivery = v.fulfillments.includes('DELIVERY');
  const shippingFee = integer(v.shippingFee);
  if (delivery && shippingFee === null) errors.shippingFee = '택배 배송비를 숫자로 적어 주세요';
  const returnShippingFee = integer(v.returnShippingFee);
  // 현장에서 받은 굿즈도 단순 변심이면 택배로 돌려보낸다(ADR-0674 결정 8)
  const goods = !v.ticketLinked;
  if (goods && returnShippingFee === null) errors.returnShippingFee = '반품 배송비를 숫자로 적어 주세요';
  if (goods && !v.returnAddress.trim()) errors.returnAddress = '반품 받을 주소를 적어 주세요';
  // 공연은 회차를 고르는 길일 뿐 보내지 않는다. 이미 연결된 회차의 공연을 서버가 모르면(null) 공연 없이도 저장된다
  if (v.ticketLinked && !v.linkedProductionId && !v.linkedEventId) errors.linkedProductionId = '연결 공연을 골라 주세요';
  if (v.ticketLinked && !v.linkedEventId) errors.linkedEventId = '연결 회차를 골라 주세요';
  const limitedQty = integer(v.limitedQty);
  if (v.limitedQty.trim() !== '' && limitedQty === null) errors.limitedQty = '한정 수량을 숫자로 적어 주세요';
  const perAccountLimit = integer(v.perAccountLimit);
  if (v.perAccountLimit.trim() !== '' && (perAccountLimit === null || perAccountLimit < PER_ACCOUNT_LIMIT_MIN || perAccountLimit > PER_ACCOUNT_LIMIT_MAX)) {
    errors.perAccountLimit = `한 사람 최대 수량은 ${PER_ACCOUNT_LIMIT_MIN}~${PER_ACCOUNT_LIMIT_MAX} 사이의 숫자로 적어 주세요`;
  }
  if (v.saleStartsAt && v.saleEndsAt && v.saleEndsAt <= v.saleStartsAt) errors.saleEndsAt = '판매 끝은 판매 시작보다 뒤여야 합니다';
  const pickup = goods && v.fulfillments.includes('PICKUP');
  if (pickup) {
    const slotRows = pickupSlotErrors(v.pickupSlots, saved?.pickupSlots ?? [], nowMs);
    if (Object.keys(slotRows).length > 0) errors.slotRows = slotRows;
    if (v.status === 'PUBLISHED' && v.pickupSlots.length === 0) errors.pickupSlots = PICKUP_SLOTS_REQUIRED;
  }
  const options = parseOptions(v.options);
  if (options.error) errors.options = options.error;
  if (chars(v.description.trim()) > DESCRIPTION_MAX) errors.description = `상품 설명은 ${DESCRIPTION_MAX.toLocaleString('ko-KR')}자까지입니다`;
  if (Object.keys(errors).length > 0 || price === null) return { body: null, errors };

  const attributes: Record<string, unknown> = { ...v.attributes };
  if (v.description.trim()) attributes.descriptionText = v.description.trim();
  else delete attributes.descriptionText;
  if (options.options.length > 0) attributes.options = options.options;
  else delete attributes.options;
  if (perAccountLimit === null) delete attributes.perAccountLimit;
  else attributes.perAccountLimit = perAccountLimit;

  return {
    body: {
      type: v.type.trim(),
      name,
      price,
      shippingFee: delivery ? shippingFee : null,
      returnShippingFee: goods ? returnShippingFee : null,
      returnAddress: goods ? v.returnAddress.trim() : null,
      ticketLinked: v.ticketLinked,
      linkedEventId: v.ticketLinked ? v.linkedEventId : null,
      limitedQty,
      saleStartsAt: v.saleStartsAt ? kstInputToIso(v.saleStartsAt) : null,
      saleEndsAt: v.saleEndsAt ? kstInputToIso(v.saleEndsAt) : null,
      fulfillments: v.ticketLinked ? ADDON_FULFILLMENTS : v.fulfillments,
      transferable: v.transferable,
      status: v.status,
      ...(pickup ? { pickupSlots: v.pickupSlots.map(toPickupSlotInput) } : {}),
      // 고칠 때는 비운 것도 보내야 지워진다
      ...(Object.keys(attributes).length > 0 || saved !== null ? { attributes } : {}),
    },
    errors,
  };
}

/** 저장한 뒤의 글. 고른 값이 아니라 서버가 정한 상태로 말한다 */
export function savedText(status: ProductStatus): string {
  switch (status) {
    case 'DRAFT':
      return '초안으로 저장했습니다. 굿즈 스토어에는 보이지 않습니다.';
    case 'HIDDEN':
      return '숨김으로 저장했습니다. 굿즈 스토어에서 보이지 않습니다.';
    case 'NOT_STARTED':
      return '저장하고 게시했습니다. 아직 판매 시작 전입니다.';
    case 'ON_SALE':
      return '저장하고 게시했습니다. 지금 판매 중입니다.';
    case 'SOLD_OUT':
      return '저장하고 게시했습니다. 재고가 없어 품절로 보입니다.';
    case 'ENDED':
      return '저장하고 게시했습니다. 판매 기간이 끝나 살 수 없습니다.';
  }
}

const SELLER_MISSING = {
  SELLER_INFO: { text: '판매자 정보 7항목을 모두 채워 주세요', href: routes.settingsSeller(), link: '판매자 정보' },
  BUSINESS_VERIFICATION: { text: 'PEAKET의 사업자 확인이 끝나야 합니다', href: routes.settingsSeller(), link: '판매자 정보' },
  PAYOUT_ACCOUNT: { text: '정산 계좌를 등록해 주세요', href: routes.settingsPayout(), link: '정산 계좌' },
} as const;

/** 처음 게시하지 못한 까닭과 고칠 곳(409 product-seller-not-ready, ADR-0674 결정 1). 그 오류가 아니면 빈 배열이다 */
export function sellerTodosOf(e: unknown): readonly (typeof SELLER_MISSING)[keyof typeof SELLER_MISSING][] {
  if (!isProblem(e) || e.type !== 'product-seller-not-ready') return [];
  const missing: unknown = e.extensions?.missing;
  return Array.isArray(missing) ? missing.flatMap((m) => (typeof m === 'string' && m in SELLER_MISSING ? [SELLER_MISSING[m as keyof typeof SELLER_MISSING]] : [])) : [];
}

/** 저장이 거절된 까닭. 답을 잃은 것(isAnswerLost)과 412는 부르는 쪽이 먼저 가른다 */
export function saveRefusalText(e: unknown): string {
  if (isForbidden(e)) return '상품을 저장할 권한이 없습니다. 파트너 관리자에게 물어봐 주세요.';
  if (isProblem(e) && e.type === 'product-seller-not-ready') return '아직 게시할 수 없습니다. 아래를 마친 뒤 다시 게시하거나, 저장 상태를 초안으로 바꿔 저장해 주세요.';
  if (isProblem(e) && e.status === 422) return '적은 값이 맞지 않아 저장하지 못했습니다. 옵션과 상품 설명을 확인해 주세요.';
  return problemMessage(e, '상품을 저장하지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
}

/** 저장 본문의 칸 → 화면 칸 */
const BODY_FIELDS = {
  '#/type': 'type',
  '#/name': 'name',
  '#/price': 'price',
  '#/limitedQty': 'limitedQty',
  '#/fulfillments': 'fulfillments',
  '#/shippingFee': 'shippingFee',
  '#/returnShippingFee': 'returnShippingFee',
  '#/returnAddress': 'returnAddress',
  '#/linkedEventId': 'linkedEventId',
  '#/pickupSlots': 'pickupSlots',
} as const satisfies Record<string, keyof ProductFormErrors>;

/** 요청 검사 실패(400)가 가리킨 칸마다의 글. 가리킨 칸이 없으면 빈 표다 */
export const shapeFieldErrors = (e: unknown): ProductFormErrors => Object.fromEntries(refusedFields(e, BODY_FIELDS).map((field) => [field, '적은 값을 서버가 받지 못했습니다. 다시 확인해 주세요']));

/** 서버의 422 → 그 칸의 글(core-svc domain/product.ts). 칸을 모르는 것은 빈 표다 */
export function serverFieldErrors(name: string | undefined): ProductFormResult['errors'] {
  switch (name) {
    case 'product-type-invalid':
      return { type: '이 상품 유형으로는 저장할 수 없습니다. 유형을 다시 골라 주세요' };
    case 'product-limited-qty-invalid':
      return { limitedQty: '한정 수량이 맞지 않습니다. 0 이상의 숫자로 적어 주세요' };
    case 'product-shipping-fee-required':
      return { shippingFee: '택배 배송비를 적어 주세요' };
    case 'product-return-shipping-fee-required':
      return { returnShippingFee: '반품 배송비를 적어 주세요' };
    case 'product-return-address-required':
      return { returnAddress: '반품 받을 주소를 적어 주세요' };
    case 'product-fulfillment-invalid':
      return { fulfillments: '수령 방식이 이 상품에 맞지 않습니다. 다시 골라 주세요' };
    case 'product-pickup-slots-required':
      return { pickupSlots: PICKUP_SLOTS_REQUIRED };
    case 'product-pickup-slot-invalid':
      return { pickupSlots: '수령 시간대가 맞지 않습니다. 회차가 취소되지 않았는지, 시각이 공연 당일 안이고 아직 지나지 않았는지 확인해 주세요' };
    case 'product-pickup-slot-in-use':
      return { pickupSlots: '그사이 이 시간대로 주문한 분이 생겨 지우거나 줄일 수 없습니다. 저장된 내용을 다시 불러와 주세요' };
    case 'product-ticket-link-invalid':
      return { linkedEventId: '연결 회차가 맞지 않습니다. 회차를 다시 골라 주세요' };
    default:
      return {};
  }
}

/** 화면 칸의 숫자 표시(3,000). */
export function commaDigits(value: string): string {
  const t = value.replaceAll(',', '').replace(/[^\d]/g, '');
  if (t === '') return '';
  return Number(t).toLocaleString('ko-KR');
}
