'use client';
// 송장 스캔 등록의 상태(openapi putPartnerMerchOrderShipment, ADR-0649). '주문서 → 송장'을 되풀이한다.
// 지킬 것 하나: 송장은 늘 마지막에 찍은 주문에 붙는다. 그래서 새 주문서를 찍으면 찾기 전에 앞 주문을 먼저 놓는다.
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { listMerchOrderItems, putOrderShipment, type MerchOrderItem } from '@/shared/api/partner-live';
import { isAnswerLost, isConflict, isForbidden, isNotFound, isPreconditionFailed, isProblem, problemName } from '@/shared/api/problem';
import { playScanSound } from '@/shared/lib/scan-sound';
import { isOneBox, isSent, lookUpOrder, readScan } from '../../../model/scan-desk';
import type { Notice } from '../NoticeBanner';

/** 한 주문의 항목을 한 번에 읽는 수(계약의 상한) */
const ORDER_ITEMS_MAX = 100;
/** 이어 찍는 동안 위의 목록을 매번 다시 읽지 않고, 잠시 멈춘 때 한 번 읽는다 */
const LIST_REFRESH_DELAY_MS = 1500;

/** 송장을 기다리는 상자 */
export interface OpenBox {
  orderNumber: string;
  orderId: string;
  items: readonly MerchOrderItem[];
  /** 이 상자에 담은 항목 */
  chosen: ReadonlySet<string>;
  isFix: boolean;
}

export interface RegisteredBox {
  orderNumber: string;
  items: readonly MerchOrderItem[];
  carrier: string;
  trackingNo: string;
}

interface Desk {
  carrier: string;
  box: OpenBox | null;
  notice: Notice | null;
  /** 이미 보낸 주문을 찍었다. 그 주문의 송장을 고칠 수 있다 */
  sentOrder: string | null;
  /** 다른 주문에 쓴 송장을 찍었다. 한 상자로 보냈다고 하면 등록한다 */
  usedTrackingNo: string | null;
  /** 송장을 등록하지 않고 지나간 주문. 다시 찍어야 한다 */
  leftovers: readonly string[];
  /** 방금 등록한 상자. 새것이 앞이다 */
  registered: readonly RegisteredBox[];
}

const EMPTY_DESK: Desk = { carrier: '', box: null, notice: null, sentOrder: null, usedTrackingNo: null, leftovers: [], registered: [] };

/** 이어 찍은 것을 계속 처리해도 되는가 */
type Step = 'go-on' | 'stop';

export type ScanDeskState = ReturnType<typeof useScanDesk>;

export function useScanDesk({ onRegistered }: { onRegistered: () => void }) {
  const [desk, setDesk] = useState(EMPTY_DESK);
  /** 이어 찍은 것을 처리하는 동안에는 다시 그려지기를 기다리지 않고 지금 값을 읽어야 한다 */
  const now = useRef(EMPTY_DESK);
  const waiting = useRef<string[]>([]);
  const [isBusy, setIsBusy] = useState(false);
  const isLocked = useRef(false);

  const refreshList = useEffectEvent(onRegistered);
  useEffect(() => {
    if (desk.registered.length === 0) return;
    const timer = setTimeout(refreshList, LIST_REFRESH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [desk.registered]);

  function put(change: Partial<Desk>) {
    now.current = { ...now.current, ...change };
    setDesk(now.current);
  }

  function fail(text: string, change: Partial<Desk> = {}): Step {
    playScanSound('wrong');
    put({ ...change, notice: { kind: 'error', text } });
    return 'stop';
  }

  const withLeftover = (orderNumber: string) => [...new Set([...now.current.leftovers, orderNumber])];
  /** 송장을 바꾸다 만 주문은 이미 보낸 것이라 남기지 않는다 */
  const leftoversAfter = (box: OpenBox | null) => (box === null || box.isFix ? now.current.leftovers : withLeftover(box.orderNumber));
  const withoutLeftover = (orderNumber: string) => now.current.leftovers.filter((x) => x !== orderNumber);

  /** 한 번에 하나만 한다. 그사이 찍힌 것은 waiting에 있고, 잘못되면 버린다 */
  async function run(first: () => Promise<Step>) {
    if (isLocked.current) return;
    isLocked.current = true;
    setIsBusy(true);
    try {
      let step = await first();
      while (step === 'go-on' && waiting.current.length > 0) step = await handle(waiting.current.shift()!);
      if (waiting.current.length > 0) dropWaiting();
    } finally {
      isLocked.current = false;
      setIsBusy(false);
    }
  }

  /** 뒤에 찍은 송장이 앞 주문에 붙지 않게, 쥐고 있던 주문까지 놓는다 */
  function dropWaiting() {
    const { box, notice } = now.current;
    const count = waiting.current.length;
    waiting.current = [];
    put({
      box: null,
      usedTrackingNo: null,
      leftovers: leftoversAfter(box),
      notice: { kind: 'error', text: `${notice?.text ?? ''} 그사이 찍은 ${count}개는 처리하지 않았습니다. 주문서부터 다시 찍어 주세요.` },
    });
  }

  function scan(raw: string) {
    if (raw.trim() === '') return;
    if (isLocked.current) waiting.current.push(raw);
    else void run(() => handle(raw));
  }

  async function handle(raw: string): Promise<Step> {
    const read = readScan(raw);
    if (read.kind === 'refused') return fail(read.text);
    return read.kind === 'order' ? openOrder(read.orderNumber) : register(read.trackingNo, false);
  }

  async function readOrder(orderNumber: string): Promise<readonly MerchOrderItem[] | null> {
    try {
      return (await listMerchOrderItems({ orderNumber, limit: ORDER_ITEMS_MAX })).items;
    } catch (e) {
      fail(isForbidden(e) ? '송장을 등록할 권한이 없습니다. 파트너 관리자에게 물어봐 주세요.' : '주문을 불러오지 못했습니다. 주문서를 다시 찍어 주세요.');
      return null;
    }
  }

  /** 쥐고 있던 주문을 놓는다. 등록하지 않고 지나갔으면 다시 찍을 주문으로 남긴다 */
  function letGo(nextOrder: string): string | null {
    const { box } = now.current;
    const passed = box?.orderNumber === nextOrder ? null : box;
    put({ box: null, notice: null, sentOrder: null, usedTrackingNo: null, leftovers: leftoversAfter(passed) });
    return passed === null || passed.isFix ? null : passed.orderNumber;
  }

  async function openOrder(orderNumber: string): Promise<Step> {
    const passed = letGo(orderNumber);
    const items = await readOrder(orderNumber);
    if (items === null) return 'stop';
    const found = lookUpOrder(orderNumber, items);
    if (found.kind === 'refused') return fail(found.text, { leftovers: withoutLeftover(orderNumber) });
    if (found.kind === 'sent') return fail(found.text, { sentOrder: orderNumber, leftovers: withoutLeftover(orderNumber) });
    put({ box: { orderNumber, orderId: found.items[0]!.orderId, items: found.items, chosen: new Set(found.items.map((i) => i.itemId)), isFix: false } });
    if (passed === null) return 'go-on';
    // 앞 주문을 놓쳤다고 알리되, 지금 주문은 이어서 받는다
    fail(`앞 주문(${passed})의 송장을 등록하지 않고 지나갔습니다. 지금은 ${orderNumber}의 송장을 찍을 차례입니다.`);
    return 'go-on';
  }

  /** 이미 보낸 상자의 송장을 바꾼다. itemIds가 없으면 그 주문의 보낸 상품 모두에서 고른다 */
  async function openFix(orderNumber: string, itemIds?: ReadonlySet<string>): Promise<Step> {
    letGo(orderNumber);
    const items = await readOrder(orderNumber);
    if (items === null) return 'stop';
    const sent = items.filter((item) => isSent(item) && (itemIds?.has(item.itemId) ?? true));
    if (sent.length === 0) return fail(`${orderNumber}의 송장은 이제 고칠 수 없습니다. 배송이 끝났거나 취소됐습니다.`);
    const chosen = new Set(isOneBox(sent) ? sent.map((i) => i.itemId) : []);
    put({ box: { orderNumber, orderId: sent[0]!.orderId, items: sent, chosen, isFix: true } });
    return 'go-on';
  }

  async function register(trackingNo: string, isSharedBox: boolean): Promise<Step> {
    const { box, carrier } = now.current;
    if (box === null) return fail('송장을 먼저 찍었습니다. 주문서의 주문 번호부터 찍어 주세요.');
    if (carrier === '') return fail('택배사를 고른 뒤 송장을 다시 찍어 주세요.');
    const packed = box.items.filter((item) => box.chosen.has(item.itemId));
    if (packed.length === 0) return fail('이 상자에 담은 상품을 고른 뒤 송장을 다시 찍어 주세요.');
    put({ usedTrackingNo: null });
    try {
      await putOrderShipment(box.orderId, { carrier, trackingNo, items: packed.map(({ itemId, version }) => ({ itemId, version })), sharedBox: isSharedBox });
    } catch (e) {
      return refuse(e, box, trackingNo);
    }
    finish(box, packed, { carrier, trackingNo });
    return 'go-on';
  }

  function finish(box: OpenBox, packed: readonly MerchOrderItem[], { carrier, trackingNo }: Pick<RegisteredBox, 'carrier' | 'trackingNo'>) {
    const restCount = box.isFix ? 0 : box.items.length - packed.length;
    const rest = restCount > 0 ? ` 남은 상품 ${restCount}가지는 주문서를 다시 찍어 보내 주세요.` : '';
    const packedIds = new Set(packed.map((i) => i.itemId));
    const others = now.current.registered.filter((r) => !r.items.some((i) => packedIds.has(i.itemId)));
    playScanSound('done');
    put({
      box: null,
      notice: { kind: 'ok', text: `${box.orderNumber}의 송장을 ${box.isFix ? '바꿨습니다' : '등록했습니다'}.${rest}` },
      leftovers: restCount > 0 ? withLeftover(box.orderNumber) : withoutLeftover(box.orderNumber),
      registered: [{ orderNumber: box.orderNumber, items: packed, carrier, trackingNo }, ...others],
    });
  }

  function refuse(e: unknown, box: OpenBox, trackingNo: string): Step {
    if (isAnswerLost(e)) return fail('등록한 결과를 받지 못했습니다. 이미 등록됐을 수 있습니다. 같은 송장을 다시 찍어 주세요. 두 번 등록되지 않습니다.');
    if (problemName(e) === 'merch-tracking-number-in-use') return fail(`${usedByText(e)} 이 상자의 송장이 맞는지 확인하고 다시 찍어 주세요.`, { usedTrackingNo: trackingNo });
    if (isForbidden(e)) return fail('송장을 등록할 권한이 없습니다. 파트너 관리자에게 물어봐 주세요.');
    if (isPreconditionFailed(e) || isConflict(e) || isNotFound(e)) {
      return fail(`그사이 주문(${box.orderNumber})이 바뀌었습니다. 주문서를 다시 찍어 주세요.`, { box: null, leftovers: leftoversAfter(box) });
    }
    return fail('송장을 등록하지 못했습니다. 송장을 다시 찍어 주세요.');
  }

  function toggle(itemId: string) {
    const { box } = now.current;
    if (box === null) return;
    const chosen = new Set(box.chosen);
    if (!chosen.delete(itemId)) chosen.add(itemId);
    put({ box: { ...box, chosen } });
  }

  return {
    ...desk,
    isBusy,
    scan,
    toggle,
    setCarrier: (carrier: string) => put({ carrier }),
    fix: (orderNumber: string, items?: readonly MerchOrderItem[]) => void run(() => openFix(orderNumber, items && new Set(items.map((i) => i.itemId)))),
    registerSharedBox: (trackingNo: string) => void run(() => register(trackingNo, true)),
  };
}

function usedByText(e: unknown): string {
  const usedBy = isProblem(e) ? e.extensions?.usedByOrderNumber : undefined;
  return typeof usedBy === 'string' ? `이미 주문 ${usedBy}에 등록한 송장입니다.` : '이미 다른 주문에 등록한 송장입니다.';
}
