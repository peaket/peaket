// 결제대금예치(에스크로) 거래 맞추기(ADR-0632, POL-014, docs/features/payment.md §2.1 '에스크로' 행). 규칙만 있고 결제사의 모양을 모른다.
// 구매자가 결제창에서 예치를 골랐을 때만 거래가 있다. 구매 확정은 배송이 끝난 때부터 세므로 송장을 결제사에 등록해야 한다.

/** NOT_USED: 구매자가 예치를 고르지 않았다. CANCEL_REQUESTED: 구매자가 결제사에서 취소를 신청했다 */
export type EscrowState = 'NOT_USED' | 'IN_PROGRESS' | 'CANCEL_REQUESTED' | 'CONFIRMED' | 'CANCELED';

/** 보낸 상품 하나 */
export interface EscrowShipment {
  /** 부르는 쪽이 답과 맞출 ID(주문 항목) */
  readonly shipmentId: string;
  /** 결제 때 보낸 상품 ID */
  readonly productRef: string;
  /** 택배사 코드(우리 코드) */
  readonly carrier: string;
  readonly trackingNumber: string;
  readonly shippedAtMs: number;
}

export interface EscrowTrade {
  readonly state: Exclude<EscrowState, 'NOT_USED'>;
  readonly confirmedAtMs: number | undefined;
  readonly products: readonly { readonly id: string; readonly ref: string }[];
  readonly deliveryIds: readonly string[];
}

export interface EscrowDelivery {
  readonly deliveryId: string;
  readonly productId: string;
  readonly carrier: string;
  readonly trackingNumber: string;
  readonly completedAtMs: number | undefined;
}

/** 결제사가 답하지 않았거나 읽을 수 없는 답이다. 처리됐는지 모르므로 다음에 다시 맞춘다 */
export class EscrowUnavailable extends Error {
  readonly code = 'UNAVAILABLE' as const;
  constructor() {
    super('결제사의 예치 거래를 확인하지 못했다');
    this.name = 'EscrowUnavailable';
  }
}

export type DeliveryWrite = { readonly kind: 'OK'; readonly delivery: EscrowDelivery } | { readonly kind: 'REJECTED'; readonly code: string };

/** 결제사의 예치 거래. 모든 호출은 답을 모르면 EscrowUnavailable을 던진다 */
export interface EscrowPort {
  /** 결제의 거래 ID. 구매자가 예치를 고르지 않았으면 null */
  tradeIdOf(paymentRef: string): Promise<string | null>;
  trade(tradeId: string): Promise<EscrowTrade>;
  delivery(deliveryId: string): Promise<EscrowDelivery>;
  register(productId: string, s: EscrowShipment): Promise<DeliveryWrite>;
  correct(deliveryId: string, s: EscrowShipment): Promise<DeliveryWrite>;
}

const isSameTracking = (d: Pick<EscrowDelivery, 'carrier' | 'trackingNumber'>, s: Pick<EscrowShipment, 'carrier' | 'trackingNumber'>): boolean => d.carrier === s.carrier && d.trackingNumber === s.trackingNumber;

export interface DeliveryPlan {
  readonly shipment: EscrowShipment;
  readonly productId: string;
  /** 이미 등록한 배송. 송장이 다르면 고친다 */
  readonly delivery: EscrowDelivery | undefined;
}

/**
 * 보낸 상품을 거래의 상품에 하나씩 짝짓는다. 같은 상품을 옵션만 달리해 두 줄 샀으면 거래의 상품 ID는 달라도 ref가 같다.
 * 송장이 같은 배송 → 아직 등록하지 않은 상품 → 송장이 다른 배송(고칠 것) 차례로 고른다. 짝이 없는 보낸 상품은 뺀다.
 */
export function planDeliveries(products: EscrowTrade['products'], deliveries: readonly EscrowDelivery[], shipments: readonly EscrowShipment[]): DeliveryPlan[] {
  const byProduct = new Map(deliveries.map((d) => [d.productId, d]));
  const free = new Set(products.map((p) => p.id));
  const plans: DeliveryPlan[] = [];
  const pair = (left: readonly EscrowShipment[], fits: (d: EscrowDelivery | undefined, s: EscrowShipment) => boolean): EscrowShipment[] =>
    left.filter((shipment) => {
      const product = products.find((p) => p.ref === shipment.productRef && free.has(p.id) && fits(byProduct.get(p.id), shipment));
      if (!product) return true;
      free.delete(product.id);
      plans.push({ shipment, productId: product.id, delivery: byProduct.get(product.id) });
      return false;
    });
  const notSent = pair(shipments, (d, s) => d !== undefined && isSameTracking(d, s));
  const changed = pair(notSent, (d) => d === undefined);
  pair(changed, () => true);
  return plans;
}

/** 송장을 결제사에 새로 알릴 일인가. 배송이 끝난 것은 고칠 수 없다 */
export const deliveryWriteOf = (p: DeliveryPlan): 'NONE' | 'REGISTER' | 'CORRECT' => {
  if (!p.delivery) return 'REGISTER';
  return isSameTracking(p.delivery, p.shipment) || p.delivery.completedAtMs !== undefined ? 'NONE' : 'CORRECT';
};
