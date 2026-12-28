// 토스 모양의 결제대금예치(에스크로) 거래와 배송(ADR-0632, https://docs.tosspayments.com/reference/additional). 결제창 인증에 예치 상품을 실으면 구매자가 예치를 고른 것으로 본다.
// 배송 완료와 구매 확정은 시험이 제어 API로 정한다(자동 확정의 3영업일은 흉내 내지 않는다).
import { randomBytes } from 'node:crypto';
import { kstIso } from './time.js';

export interface SimEscrowProduct {
  id: string;
  name: string;
  quantity: number;
}
export type SimEscrowStatus = 'IN_PROGRESS' | 'CANCEL_REQUESTED' | 'CONFIRMED' | 'CANCELED';
export interface SimShipment {
  carrierCode: string;
  trackingNumber: string;
  shippedAt: string;
}

interface Delivery {
  id: string;
  productId: string;
  shipment: SimShipment;
  submittedAt: number;
  completedAt?: number;
}

export interface EscrowReply {
  status: number;
  body: unknown;
}
const refuse = (status: number, code: string, message: string): EscrowReply => ({ status, body: { code, message } });
const entity = (entityType: string, entityBody: unknown): EscrowReply => ({ status: 200, body: { version: '2022-11-16', traceId: randomBytes(8).toString('hex'), entityType, entityBody } });
const CARRIERS: ReadonlySet<string> = new Set(['CJ', 'HJ', 'LOTTE', 'LG', 'PO']);
const CLOSED: Partial<Record<SimEscrowStatus, string>> = { CONFIRMED: 'FORBIDDEN_CONFIRMED_ESCROW', CANCELED: 'FORBIDDEN_CANCELED_ESCROW', CANCEL_REQUESTED: 'FORBIDDEN_CANCEL_REQUESTED_ESCROW' };

/** 결제 하나의 예치 거래 */
export class SimEscrow {
  readonly id = `esc_${randomBytes(9).toString('hex')}`;
  status: SimEscrowStatus = 'IN_PROGRESS';
  confirmedAt: number | undefined;
  readonly products: { id: string; refProductId: string; name: string; quantity: number }[];
  readonly deliveries: Delivery[] = [];

  constructor(products: readonly SimEscrowProduct[], private readonly openedAt: number) {
    this.products = products.map((p) => ({ id: `ep_${randomBytes(9).toString('hex')}`, refProductId: p.id, name: p.name, quantity: p.quantity }));
  }

  view(): EscrowReply {
    const at = (ms: number | undefined) => (ms === undefined ? null : kstIso(ms));
    return entity('escrow', { id: this.id, targetType: 'PAYMENT', status: this.status, openedAt: at(this.openedAt), confirmType: this.status === 'CONFIRMED' ? 'CUSTOMER' : null, confirmedAt: at(this.confirmedAt), products: this.products, deliveryIds: this.deliveries.map((d) => d.id) });
  }

  register(productId: string, shipment: SimShipment, now: number): EscrowReply {
    const closed = CLOSED[this.status];
    if (closed) return refuse(403, closed, '배송을 등록할 수 없는 거래입니다');
    if (this.deliveries.some((d) => d.productId === productId)) return refuse(403, 'FORBIDDEN_REGISTERED_DELIVERY', '이미 배송이 등록된 상품입니다');
    if (!CARRIERS.has(shipment.carrierCode.toUpperCase())) return refuse(400, 'INVALID_CARRIER_CODE', '택배사 코드가 틀렸습니다');
    const d: Delivery = { id: `dlv_${randomBytes(9).toString('hex')}`, productId, shipment, submittedAt: now };
    this.deliveries.push(d);
    return deliveryView(d);
  }
}

export function correctDelivery(escrow: SimEscrow, d: SimEscrow['deliveries'][number], shipment: Partial<SimShipment>, now: number): EscrowReply {
  if (d.completedAt !== undefined) return refuse(403, 'FORBIDDEN_COMPLETED_DELIVERY', '배송이 끝난 상품입니다');
  const closed = CLOSED[escrow.status];
  if (closed) return refuse(403, closed, '배송을 고칠 수 없는 거래입니다');
  d.shipment = { ...d.shipment, ...shipment };
  d.submittedAt = now;
  return deliveryView(d);
}

export function deliveryView(d: SimEscrow['deliveries'][number]): EscrowReply {
  return entity('delivery', { id: d.id, targetType: 'ESCROW_PRODUCT', targetId: d.productId, status: d.completedAt === undefined ? 'IN_TRANSIT' : 'COMPLETED', deliveryMethod: 'SHIPMENT', completedAt: d.completedAt === undefined ? null : kstIso(d.completedAt), submittedAt: kstIso(d.submittedAt), shipment: d.shipment, direct: null });
}
