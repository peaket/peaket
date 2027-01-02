// 굿즈 장바구니의 로컬 값(서버 장바구니 API가 없다, SCR-015 d5 §5.15). 목록·상세가 담은 상품을
// 브라우저 저장소 한 곳(localStorage `peaket.shop.cart.v1`)에 모아 장바구니와 주문서가 같은 값을 쓴다.
// - 한 주문은 한 판매자·한 수령 방식(현장 수령은 수령 시간대까지)이라 담은 줄을 그 기준으로 묶는다(openapi MerchOrderCreate).
// - 금액은 담을 때 서버가 준 상품 가격(ProductView.price·shippingFee)을 그대로 쓴다. 결제 금액의 최종 판단은 서버가 한다.
// - 순수 함수(묶기·합계·줄 합치기)와 저장소 읽기·쓰기를 함께 둔다. React 연결은 browser.ts의 useShopCart가 맡는다.
// 이 파일은 React를 가져오지 않는다(node --test가 바로 불러 본다).
import type { ProductView } from './model';

/** ship: 택배로 받는 상품 · site: 현장에서 받는 상품(현장 수령·티켓 소지자 전용 수령 시간대) */
export type ShopCartKind = 'ship' | 'site';
/** 계약 MerchOrderCreate.fulfillment와 같은 값 */
export type ShopFulfillment = 'DELIVERY' | 'PICKUP';

/** 담은 줄 하나. 같은 상품이라도 옵션·수령 방식·수령 시간대가 다르면 다른 줄이다 */
export interface ShopCartLine {
  /** 같은 줄을 알아보는 값(productId·수령 방식·수령 시간대·옵션) */
  id: string;
  productId: string;
  title: string;
  icon: 'box' | 'bag';
  imageUrl?: string;
  imageAlt?: string;
  sellerName: string;
  /** 서버가 준 상품 가격(원) */
  unitPrice: number;
  /** 택배 배송비(원). 현장 수령은 없다 */
  shippingFee?: number;
  quantity: number;
  /** 계정당 살 수 있는 수량(계약 perAccountLimit, 없으면 99) */
  maxQuantity: number;
  fulfillment: ShopFulfillment;
  /** 현장 수령 시간대 id(계약 pickupSlotId) */
  pickupSlotId?: string;
  /** 화면에 보이는 수령 시간대 '10/25(일) 15:00~16:30' */
  pickupSlotText?: string;
  /** 고른 옵션(옵션 이름 → 값) */
  options?: Readonly<Record<string, string>>;
  /** 마지막으로 서버 값을 읽었을 때 품절이었다 */
  soldOut?: boolean;
  /** 서버에서 상품을 더 찾을 수 없다(판매 종료·삭제) */
  unavailable?: boolean;
}

/** 판매자·수령 방식(현장 수령은 수령 시간대)별 묶음. 한 묶음이 한 주문이다 */
export interface ShopCartGroup {
  id: string;
  kind: ShopCartKind;
  title: string;
  sellerName: string;
  showSeller: boolean;
  /** 택배 묶음의 배송비(같은 판매자라 가장 큰 값 한 번, 서버 orderAmount와 같다) */
  shippingFee: number;
  lines: ShopCartLine[];
}

export interface ShopCartProduct {
  id: string;
  title: string;
  icon: 'box' | 'bag';
  price: number;
  shippingFee?: number;
  sellerName: string;
  perAccountLimit: number | null;
  imageUrl?: string;
  imageAlt?: string;
  soldOut?: boolean;
}

/** 수령 방식 고르기 한 줄(상품 상세·옵션 시트가 같은 값 모양을 쓴다) */
export interface ShopPickupOption {
  /** 'ship' · 'site' · 'slot:{pickupSlotId}' */
  value: string;
  label: string;
  description?: string;
}

/** 고른 수령 방식 → 주문에 싣는 값 */
export interface ShopPickupChoice extends ShopPickupOption {
  fulfillment: ShopFulfillment;
  pickupSlotId?: string;
}

/**
 * 수령 방식 값 → 주문 값. 'ship'은 택배, 'slot:{id}'는 그 시간대의 현장 수령, 그 밖('site')은 시간대 없이 현장 수령이다.
 * 빈 'slot:' 값은 고를 수 없는 값이라 undefined다.
 */
export function pickupChoiceOf(option: ShopPickupOption | undefined): ShopPickupChoice | undefined {
  if (!option || option.value === '') return undefined;
  if (option.value === 'ship') return { ...option, fulfillment: 'DELIVERY' };
  if (option.value.startsWith('slot:')) {
    const pickupSlotId = option.value.slice('slot:'.length);
    return pickupSlotId === '' ? undefined : { ...option, fulfillment: 'PICKUP', pickupSlotId };
  }
  return { ...option, fulfillment: 'PICKUP' };
}

/** 화면에서 고른 옵션·수량·수령 방식을 담기 입력으로 만든다(장바구니와 주문서가 같은 값을 쓴다) */
export function shopCartInputOf(product: ShopCartProduct, options: Readonly<Record<string, string>> | undefined, quantity: number, pickup: ShopPickupChoice): ShopCartInput {
  return {
    product,
    quantity,
    ...(options && Object.keys(options).length > 0 ? { options: { ...options } } : {}),
    fulfillment: pickup.fulfillment,
    ...(pickup.pickupSlotId ? { pickupSlot: { pickupSlotId: pickup.pickupSlotId, text: pickup.label } } : {}),
  };
}

export interface ShopCartInput {
  product: ShopCartProduct;
  quantity: number;
  options?: Readonly<Record<string, string>>;
  fulfillment: ShopFulfillment;
  pickupSlot?: { pickupSlotId: string; text: string };
}

/** 담기·수량 바꾸기의 결과. separate면 이미 있던 묶음과 판매자·수령 방식이 달라 따로 결제한다는 뜻이다 */
export type ShopCartResult = 'added' | 'separate' | 'limit' | 'soldout' | 'removed' | 'none';

export interface ShopCartChange {
  lines: readonly ShopCartLine[];
  result: ShopCartResult;
  /** limit일 때 계정당 한도 */
  max?: number;
}

export const CART_STORAGE_KEY = 'peaket.shop.cart.v1';
const ACCOUNT_CART_PREFIX = `${CART_STORAGE_KEY}.account:`;
export const MAX_CART_QUANTITY = 99;

type CartStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const EMPTY: readonly ShopCartLine[] = [];

export function productToCartProduct(p: Pick<ProductView, 'id' | 'title' | 'icon' | 'price' | 'shippingFee' | 'sellerName' | 'perAccountLimit' | 'imageUrl' | 'imageAlt' | 'soldOut'>): ShopCartProduct {
  return {
    id: p.id,
    title: p.title,
    icon: p.icon,
    price: p.price,
    ...(typeof p.shippingFee === 'number' ? { shippingFee: p.shippingFee } : {}),
    sellerName: p.sellerName,
    perAccountLimit: p.perAccountLimit,
    ...(p.imageUrl ? { imageUrl: p.imageUrl } : {}),
    ...(p.imageAlt ? { imageAlt: p.imageAlt } : {}),
    ...(p.soldOut ? { soldOut: true } : {}),
  };
}

/** 같은 줄인가: 상품·수령 방식·수령 시간대·옵션이 모두 같아야 한다 */
export function shopCartLineId(i: Pick<ShopCartInput, 'product' | 'fulfillment' | 'pickupSlot' | 'options'>): string {
  const options = Object.entries(i.options ?? {})
    .filter(([, v]) => v !== '')
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');
  return JSON.stringify([i.product.id, i.fulfillment, i.pickupSlot?.pickupSlotId ?? '', options]);
}

/** 판매자·수령 방식(현장 수령은 수령 시간대)이 같은 줄의 묶음 키 */
export function shopCartGroupKey(l: Pick<ShopCartLine, 'sellerName' | 'fulfillment' | 'pickupSlotId'>): string {
  return JSON.stringify([l.sellerName, l.fulfillment, l.pickupSlotId ?? '']);
}

function lineOf(input: ShopCartInput): ShopCartLine {
  const maxQuantity = input.product.perAccountLimit ?? MAX_CART_QUANTITY;
  return {
    id: shopCartLineId(input),
    productId: input.product.id,
    title: input.product.title,
    icon: input.product.icon,
    ...(input.product.imageUrl ? { imageUrl: input.product.imageUrl } : {}),
    ...(input.product.imageAlt ? { imageAlt: input.product.imageAlt } : {}),
    sellerName: input.product.sellerName,
    unitPrice: input.product.price,
    ...(typeof input.product.shippingFee === 'number' ? { shippingFee: input.product.shippingFee } : {}),
    quantity: clampQuantity(input.quantity, MAX_CART_QUANTITY),
    maxQuantity,
    fulfillment: input.fulfillment,
    ...(input.pickupSlot ? { pickupSlotId: input.pickupSlot.pickupSlotId, pickupSlotText: input.pickupSlot.text } : {}),
    ...(input.options && Object.keys(input.options).length > 0 ? { options: { ...input.options } } : {}),
  };
}

export function clampQuantity(quantity: number, max: number): number {
  const n = Number.isFinite(quantity) ? Math.trunc(quantity) : 1;
  return Math.min(Math.max(n, 1), Math.max(1, Math.min(max, MAX_CART_QUANTITY)));
}

/**
 * 담기. 같은 줄이면 수량을 더하고(상품 전체 한도에서 자른다), 다른 판매자·수령 방식이면 새 묶음으로 담고 separate를 돌려준다.
 * 계정당 한도는 옵션이 달라도 같은 상품을 합쳐 센다(서버 checkPerAccountLimit과 같은 기준). 품절이면 담지 않고 soldout이다.
 */
export function addShopCartLine(lines: readonly ShopCartLine[], input: ShopCartInput, now = Date.now()): ShopCartChange {
  if (input.product.soldOut) return { lines, result: 'soldout' };
  const maxQuantity = input.product.perAccountLimit ?? MAX_CART_QUANTITY;
  const have = lines.filter((l) => l.productId === input.product.id).reduce((n, l) => n + l.quantity, 0);
  const room = Math.max(0, maxQuantity - have);
  if (room === 0) return { lines, result: 'limit', max: maxQuantity };
  const next = lineOf(input);
  const add = Math.min(next.quantity, room);
  const at = lines.findIndex((l) => l.id === next.id);
  if (at >= 0) {
    const current = lines[at]!;
    const changed = lines.map((l, i) => (i === at ? { ...l, quantity: current.quantity + add } : l));
    return { lines: changed, result: add < next.quantity ? 'limit' : 'added', max: maxQuantity };
  }
  const line: ShopCartLine = { ...next, quantity: add, maxQuantity };
  const separate = lines.length > 0 && !lines.some((l) => shopCartGroupKey(l) === shopCartGroupKey(line));
  return { lines: [...lines, line], result: add < next.quantity ? 'limit' : separate ? 'separate' : 'added', max: maxQuantity };
}

/** 수량 바꾸기. 1~한도 밖의 값은 자른다 */
export function setShopCartLineQuantity(lines: readonly ShopCartLine[], lineId: string, quantity: number): readonly ShopCartLine[] {
  return lines.map((l) => (l.id === lineId ? { ...l, quantity: clampQuantity(quantity, l.maxQuantity) } : l));
}

/** 줄 빼기 */
export function removeShopCartLine(lines: readonly ShopCartLine[], lineId: string): readonly ShopCartLine[] {
  return lines.filter((l) => l.id !== lineId);
}

/** 여러 줄 빼기(결제를 접수한 주문의 줄을 결과 화면이 지운다) */
export function removeShopCartLines(lines: readonly ShopCartLine[], lineIds: readonly string[]): readonly ShopCartLine[] {
  const drop = new Set(lineIds);
  return lines.filter((l) => !drop.has(l.id));
}

/** 줄을 한 번에 갈아 끼운다(가격·재고 다시 읽기). 없는 줄은 그대로 둔다 */
export function mergeShopCartLines(lines: readonly ShopCartLine[], updates: readonly ShopCartLine[]): readonly ShopCartLine[] {
  const byId = new Map(updates.map((l) => [l.id, l]));
  return lines.map((l) => byId.get(l.id) ?? l);
}

/** 담은 줄 → 판매자·수령 방식별 묶음. 담은 차례를 지키고, 빈 줄은 만들지 않는다 */
export function shopCartGroups(lines: readonly ShopCartLine[]): ShopCartGroup[] {
  const groups = new Map<string, ShopCartGroup>();
  for (const line of lines) {
    const key = shopCartGroupKey(line);
    let g = groups.get(key);
    if (!g) {
      const kind: ShopCartKind = line.fulfillment === 'DELIVERY' ? 'ship' : 'site';
      g = {
        id: key,
        kind,
        title: kind === 'ship' ? '택배로 받는 상품' : '현장에서 받는 상품',
        sellerName: line.sellerName,
        showSeller: kind === 'ship',
        shippingFee: 0,
        lines: [],
      };
      groups.set(key, g);
    }
    g.lines.push(line);
  }
  for (const g of groups.values()) {
    g.shippingFee = g.kind === 'ship' && g.lines.length > 0 ? Math.max(0, ...g.lines.map((l) => l.shippingFee ?? 0)) : 0;
  }
  return [...groups.values()];
}

export function shopCartSubtotal(g: Pick<ShopCartGroup, 'lines'>): number {
  return g.lines.reduce((n, l) => n + l.unitPrice * l.quantity, 0);
}

/** 결제 예정 금액(택배 묶음은 배송비 한 번 포함) */
export function shopCartGroupTotal(g: Pick<ShopCartGroup, 'lines' | 'kind' | 'shippingFee'>): number {
  return shopCartSubtotal(g) + (g.kind === 'ship' && g.lines.length > 0 ? g.shippingFee : 0);
}

/** 장바구니 전체 결제 예정 금액(묶음별 합계의 합) */
export function shopCartTotal(groups: readonly ShopCartGroup[]): number {
  return groups.reduce((n, g) => n + shopCartGroupTotal(g), 0);
}

/** 담은 상품 수(줄 수) — 셸·카탈로그의 '장바구니, 담은 상품 2개' */
export function shopCartLineCount(lines: readonly ShopCartLine[]): number {
  return lines.length;
}

/** 상품 id별 담은 수량(계정당 한도 판단용) */
export function shopCartQuantities(lines: readonly ShopCartLine[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const l of lines) out[l.productId] = (out[l.productId] ?? 0) + l.quantity;
  return out;
}

/** 줄 아래 작은 글 'L · 1개 · 현장 수령 10/25(일) 15:00~16:30' */
export function shopCartLineMeta(l: ShopCartLine, withQuantity: boolean): string {
  const options = Object.entries(l.options ?? {})
    .map(([k, v]) => `${k} ${v}`)
    .join(' · ');
  const pickup = l.fulfillment === 'DELIVERY' ? '택배 배송' : (l.pickupSlotText ? `현장 수령 ${l.pickupSlotText}` : '현장 수령');
  return [options, withQuantity ? `${l.quantity}개` : undefined, pickup].filter(Boolean).join(' · ');
}

export function shopCartOptionText(l: ShopCartLine): string | undefined {
  const options = Object.entries(l.options ?? {})
    .map(([, v]) => v)
    .join(' · ');
  return options === '' ? undefined : options;
}

/** 주문할 수 없는 줄인가. 품절·판매 종료·수량 한도 초과 */
export function shopCartLineProblem(l: ShopCartLine): string | undefined {
  if (l.unavailable) return '판매가 끝났거나 찾을 수 없는 상품입니다';
  if (l.soldOut) return '품절된 상품입니다';
  if (l.quantity > l.maxQuantity) return `계정당 ${l.maxQuantity}개까지 살 수 있습니다`;
  return undefined;
}

/** 묶음의 문제들. 하나라도 있으면 그 묶음은 결제할 수 없다. 현장 수령 시간대는 주문서에서 고를 수 있어 여기서 막지 않는다 */
export function shopCartGroupProblems(g: ShopCartGroup): string[] {
  const out: string[] = [];
  for (const l of g.lines) {
    const p = shopCartLineProblem(l);
    if (p && !out.includes(p)) out.push(p);
  }
  return out;
}

/* ---------- 브라우저 저장소 ---------- */

function isLine(v: unknown): v is ShopCartLine {
  if (typeof v !== 'object' || v === null) return false;
  const l = v as Partial<ShopCartLine>;
  return (
    typeof l.id === 'string' &&
    l.id !== '' &&
    typeof l.productId === 'string' &&
    typeof l.title === 'string' &&
    (l.icon === 'box' || l.icon === 'bag') &&
    typeof l.sellerName === 'string' &&
    typeof l.unitPrice === 'number' &&
    Number.isFinite(l.unitPrice) &&
    l.unitPrice >= 0 &&
    typeof l.quantity === 'number' &&
    Number.isFinite(l.quantity) &&
    l.quantity >= 1 &&
    typeof l.maxQuantity === 'number' &&
    Number.isFinite(l.maxQuantity) &&
    l.maxQuantity >= 1 &&
    (l.fulfillment === 'DELIVERY' || l.fulfillment === 'PICKUP')
  );
}

/** 계정 이름(닉네임) → 보관 칸 이름. 비로그인(null·빈 글자)은 기존 장바구니 칸 하나를 쓴다 */
export function cartStorageKey(owner: string | null | undefined): string {
  const name = typeof owner === 'string' ? owner.trim() : '';
  return name === '' ? CART_STORAGE_KEY : `${ACCOUNT_CART_PREFIX}${encodeURIComponent(name)}`;
}

/** 비로그인 장바구니를 로그인 계정 장바구니에 합친다. 계정 장바구니를 먼저 두고, 같은 줄은 더하며 계정당 한도에서 자른다 */
export function mergeShopCartForLogin(accountLines: readonly ShopCartLine[], guestLines: readonly ShopCartLine[]): readonly ShopCartLine[] {
  let out: readonly ShopCartLine[] = [...accountLines];
  for (const l of guestLines) {
    const product: ShopCartProduct = {
      id: l.productId,
      title: l.title,
      icon: l.icon,
      price: l.unitPrice,
      sellerName: l.sellerName,
      perAccountLimit: l.maxQuantity,
      ...(typeof l.shippingFee === 'number' ? { shippingFee: l.shippingFee } : {}),
      ...(l.imageUrl ? { imageUrl: l.imageUrl } : {}),
      ...(l.imageAlt ? { imageAlt: l.imageAlt } : {}),
    };
    const input: ShopCartInput = {
      product,
      quantity: l.quantity,
      ...(l.options && Object.keys(l.options).length > 0 ? { options: l.options } : {}),
      fulfillment: l.fulfillment,
      ...(l.pickupSlotId ? { pickupSlot: { pickupSlotId: l.pickupSlotId, text: l.pickupSlotText ?? '' } } : {}),
    };
    const r = addShopCartLine(out, input);
    if (r.result !== 'soldout') out = r.lines;
  }
  return out;
}

/** 저장값 → 줄 목록. 모양이 틀린 줄은 버리고, 같은 id는 처음 것만 쓴다 */
export function readShopCart(storage: Pick<Storage, 'getItem'> | null | undefined, key: string = CART_STORAGE_KEY): readonly ShopCartLine[] {
  if (!storage) return EMPTY;
  let raw: string | null;
  try {
    raw = storage.getItem(key);
  } catch {
    return EMPTY;
  }
  if (!raw) return EMPTY;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return EMPTY;
  }
  if (!Array.isArray(value)) return EMPTY;
  const out: ShopCartLine[] = [];
  const seen = new Set<string>();
  for (const v of value) {
    if (!isLine(v) || seen.has(v.id)) continue;
    seen.add(v.id);
    out.push({ ...v, quantity: clampQuantity(v.quantity, v.maxQuantity) });
  }
  return out;
}

export function writeShopCart(storage: Pick<Storage, 'setItem'> | null | undefined, lines: readonly ShopCartLine[], key: string = CART_STORAGE_KEY): void {
  if (!storage) return;
  try {
    storage.setItem(key, JSON.stringify(lines));
  } catch {
    /* 저장소가 꽉 찼거나 막혔다: 이 화면이 사는 동안만 값이 남는다 */
  }
}

/** 브라우저 저장소. 서버 렌더·시험에서는 null */
export function browserCartStorage(): CartStorage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** 장바구니에서 체크한 줄만 주문서로 넘기는 표시(같은 탭 sessionStorage). 값은 줄 id 배열이다 */
export const CHECKOUT_SELECTION_KEY = 'peaket.shop.checkout.selection.v1';
type SelectionStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function browserSessionStorage(): SelectionStorage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/** 저장한 선택 줄 id. 없거나 모양이 틀리면 null(모두 주문할 것으로 본다) */
export function readShopCheckoutSelection(storage: SelectionStorage | null | undefined = browserSessionStorage()): readonly string[] | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(CHECKOUT_SELECTION_KEY);
    if (!raw) return null;
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v) || !v.every((x) => typeof x === 'string' && x !== '')) return null;
    return [...new Set(v)];
  } catch {
    return null;
  }
}

export function writeShopCheckoutSelection(lineIds: readonly string[], storage: SelectionStorage | null | undefined = browserSessionStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(CHECKOUT_SELECTION_KEY, JSON.stringify([...new Set(lineIds)]));
  } catch {
    /* 저장하지 못하면 주문서가 모든 줄을 보인다 */
  }
}

export function clearShopCheckoutSelection(storage: SelectionStorage | null | undefined = browserSessionStorage()): void {
  if (!storage) return;
  try {
    storage.removeItem(CHECKOUT_SELECTION_KEY);
  } catch {
    /* 지우지 못해도 다음 선택이 덮어쓴다 */
  }
}

/** 선택한 줄 id가 있으면 그 줄만 남긴다(없으면 모든 줄) */
export function selectedShopCartLines(lines: readonly ShopCartLine[], selectedIds: readonly string[] | null): readonly ShopCartLine[] {
  if (selectedIds === null) return lines;
  const picked = new Set(selectedIds);
  return lines.filter((l) => picked.has(l.id));
}

/* ---------- 화면이 함께 쓰는 한 벌 ---------- */

let cached: readonly ShopCartLine[] | null = null;
const listeners = new Set<() => void>();
let storageBound = false;
/** 지금 보고 있는 장바구니 칸. 처음에는 비로그인 칸이고, 로그인 상태가 정해지면 그 계정 칸으로 바꾼다 */
let activeOwner: string | null = null;
let activeKey = CART_STORAGE_KEY;

function emit(): void {
  for (const f of listeners) f();
}

function boundStorage(): void {
  if (storageBound || typeof window === 'undefined') return;
  storageBound = true;
  window.addEventListener('storage', (e) => {
    if (e.key !== null && e.key !== activeKey && e.key !== CART_STORAGE_KEY && !e.key.startsWith(ACCOUNT_CART_PREFIX)) return;
    cached = null;
    emit();
  });
}

function readActive(storage: Pick<Storage, 'getItem'> | null): readonly ShopCartLine[] {
  return readShopCart(storage, activeKey);
}

/**
 * 로그인 상태에 맞는 장바구니 칸으로 바꾼다.
 * 비로그인 칸(activeOwner null)에서 계정으로 넘어가면 비로그인 장바구니를 그 계정 칸으로 합치고 비로그인 칸을 비운다.
 * 로그아웃하면 빈 비로그인 칸을 보고, 다른 계정은 그 계정 칸만 본다.
 */
export function syncShopCartOwner(owner: string | null | undefined, storage: CartStorage | null = browserCartStorage()): readonly ShopCartLine[] {
  const name = typeof owner === 'string' ? owner.trim() : '';
  const nextOwner = name === '' ? null : name;
  const nextKey = cartStorageKey(nextOwner);
  let lines: readonly ShopCartLine[];
  if (!storage) {
    lines = EMPTY;
  } else if (nextOwner !== null) {
    if (activeOwner === null) {
      const guest = readShopCart(storage, CART_STORAGE_KEY);
      const existing = readShopCart(storage, nextKey);
      lines = guest.length > 0 ? mergeShopCartForLogin(existing, guest) : existing;
      if (guest.length > 0) {
        writeShopCart(storage, lines, nextKey);
        try {
          storage.removeItem(CART_STORAGE_KEY);
        } catch {
          /* 저장소를 지울 수 없으면 다음 로그인 때 한 번 더 합칠 수 있다 */
        }
      }
    } else {
      lines = readShopCart(storage, nextKey);
    }
  } else {
    lines = readShopCart(storage, CART_STORAGE_KEY);
  }
  activeOwner = nextOwner;
  activeKey = nextKey;
  cached = lines;
  emit();
  return lines;
}

/**
 * 지금 장바구니가 이 사람의 것인가. 로그인을 확인하는 동안, 확인하지 못했을 때, 계정 칸으로 바꾸기 전에는 아니다.
 * 이때 비었다고 말하면 담아 둔 것이 사라진 것처럼 보인다
 */
export function isShopCartOf(session: { status: 'loading' | 'guest' | 'unknown' } | { status: 'member'; me: { name: string } }): boolean {
  if (session.status === 'loading' || session.status === 'unknown') return false;
  return session.status !== 'member' || activeOwner === (session.me.name.trim() || null);
}

/** 지금 장바구니(화면 한 벌). 처음 부르면 저장소에서 읽는다 */
export function shopCartSnapshot(): readonly ShopCartLine[] {
  if (cached === null) cached = readActive(browserCartStorage());
  return cached;
}

/** 서버 렌더·첫 수화 때의 값(빈 장바구니). 저장소는 브라우저에서만 읽는다 */
export function shopCartServerSnapshot(): readonly ShopCartLine[] {
  return EMPTY;
}

export function subscribeShopCart(listener: () => void): () => void {
  boundStorage();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 저장소에 쓰고 화면에 알린다 */
function commit(lines: readonly ShopCartLine[], storage: CartStorage | null): void {
  cached = lines;
  writeShopCart(storage, lines, activeKey);
  emit();
}

/** 담기(화면 동작). 결과의 separate면 따로 결제한다고 알린다 */
export function addToShopCart(input: ShopCartInput, storage: CartStorage | null = browserCartStorage()): ShopCartChange {
  const current = storage ? readActive(storage) : shopCartSnapshot();
  const change = addShopCartLine(current, input);
  if (change.result !== 'soldout') commit(change.lines, storage);
  return change;
}

/** 수량 바꾸기(화면 동작) */
export function setShopCartQuantity(lineId: string, quantity: number, storage: CartStorage | null = browserCartStorage()): readonly ShopCartLine[] {
  const current = storage ? readActive(storage) : shopCartSnapshot();
  const lines = setShopCartLineQuantity(current, lineId, quantity);
  commit(lines, storage);
  return lines;
}

/** 줄 빼기(화면 동작) */
export function removeFromShopCart(lineId: string, storage: CartStorage | null = browserCartStorage()): readonly ShopCartLine[] {
  const current = storage ? readActive(storage) : shopCartSnapshot();
  const lines = removeShopCartLine(current, lineId);
  commit(lines, storage);
  return lines;
}

/** 여러 줄 빼기(결제 접수 뒤 결과 화면) */
export function removeLinesFromShopCart(lineIds: readonly string[], storage: CartStorage | null = browserCartStorage()): readonly ShopCartLine[] {
  const current = storage ? readActive(storage) : shopCartSnapshot();
  const lines = removeShopCartLines(current, lineIds);
  commit(lines, storage);
  return lines;
}

/** 서버에서 다시 읽은 값으로 줄을 갈아 끼운다(가격·재고·수령 시간대) */
export function updateShopCartLines(updates: readonly ShopCartLine[], storage: CartStorage | null = browserCartStorage()): readonly ShopCartLine[] {
  const current = storage ? readActive(storage) : shopCartSnapshot();
  const lines = mergeShopCartLines(current, updates);
  commit(lines, storage);
  return lines;
}

/** 장바구니 비우기 */
export function clearShopCart(storage: CartStorage | null = browserCartStorage()): readonly ShopCartLine[] {
  commit(EMPTY, storage);
  return EMPTY;
}
