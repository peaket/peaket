// 토스 에스크로 API(https://docs.tosspayments.com/reference/additional, 2026-12-28 확인. ADR-0632). 시뮬레이터도 같은 모양이다.
// 문서에 JSON 예시가 없어 답의 껍질(entityBody)은 '리소스 객체' 설명대로 읽는다. 실제 시험 상점의 답은 계약 뒤에 다시 본다.
// 이 파일은 v0 이미지(build:lib)에도 들어간다. 서버 전용 부품을 가져오지 않는다.
import { createHash } from 'node:crypto';
import { type DeliveryWrite, type EscrowDelivery, type EscrowPort, type EscrowShipment, type EscrowTrade, EscrowUnavailable } from '../../domain/escrow.js';
import { type PgReply, str } from './pg-reply.js';

export type TossCall = (method: 'GET' | 'POST', path: string, params: Record<string, string>, body?: unknown, idemKey?: string) => Promise<PgReply>;

/** 우리 택배사 코드(판매자 화면의 송장 등록 목록) → 토스 코드(https://docs.tosspayments.com/codes/org-codes) */
const CARRIERS: Readonly<Record<string, string>> = { CJ: 'CJ', HANJIN: 'HJ', LOTTE: 'LOTTE', LOGEN: 'LG', POST: 'PO' };
const OUR_CARRIERS: Readonly<Record<string, string>> = Object.fromEntries(Object.entries(CARRIERS).map(([ours, theirs]) => [theirs, ours]));
const STATES: ReadonlySet<string> = new Set(['IN_PROGRESS', 'CANCEL_REQUESTED', 'CONFIRMED', 'CANCELED']);

const recordOf = (v: unknown): Record<string, unknown> | undefined => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);
const timeOf = (v: unknown): number | undefined => {
  const ms = Date.parse(str(v) ?? '');
  return Number.isNaN(ms) ? undefined : ms;
};
/** 토스는 40바이트를 넘는 상품 ID의 앞 40바이트만 돌려준다. 우리 상품 ID(UUID)는 36바이트다 */
const productsOf = (v: unknown): EscrowTrade['products'] | undefined => {
  if (!Array.isArray(v)) return undefined;
  const products = v.map((raw) => ({ id: str(recordOf(raw)?.id), ref: str(recordOf(raw)?.refProductId) }));
  return products.every((p): p is { id: string; ref: string } => !!p.id && p.ref !== undefined) ? products : undefined;
};

export class TossEscrow implements EscrowPort {
  constructor(private readonly call: TossCall) {}

  async tradeIdOf(paymentRef: string): Promise<string | null> {
    const r = await this.call('GET', '/v1/payments/{paymentKey}', { paymentKey: paymentRef });
    if (r === 'NO_ANSWER' || r.status !== 200 || str(r.json?.paymentKey) !== paymentRef || typeof r.json?.useEscrow !== 'boolean') throw new EscrowUnavailable();
    if (!r.json.useEscrow) return null;
    const id = str(r.json.escrowKey);
    // 가상계좌는 입금 전에 비어 있다
    if (!id) throw new EscrowUnavailable();
    return id;
  }

  async trade(tradeId: string): Promise<EscrowTrade> {
    const e = this.#entityOf(await this.call('GET', '/v2/escrows/{id}', { id: tradeId }));
    const state = str(e.status) ?? '';
    const products = productsOf(e.products);
    const confirmedAtMs = timeOf(e.confirmedAt);
    if (!STATES.has(state) || !products || (state === 'CONFIRMED' && confirmedAtMs === undefined)) throw new EscrowUnavailable();
    return { state: state as EscrowTrade['state'], confirmedAtMs, products, deliveryIds: Array.isArray(e.deliveryIds) ? e.deliveryIds.map(String) : [] };
  }

  async delivery(deliveryId: string): Promise<EscrowDelivery> {
    return this.#deliveryOf(this.#entityOf(await this.call('GET', '/v2/deliveries/{id}', { id: deliveryId })));
  }

  register(productId: string, s: EscrowShipment): Promise<DeliveryWrite> {
    return this.#write('/v2/deliveries', {}, { targetType: 'ESCROW_PRODUCT', targetId: productId }, productId, s);
  }

  correct(deliveryId: string, s: EscrowShipment): Promise<DeliveryWrite> {
    return this.#write('/v2/deliveries/{id}', { id: deliveryId }, {}, deliveryId, s);
  }

  async #write(path: string, params: Record<string, string>, target: object, targetId: string, s: EscrowShipment): Promise<DeliveryWrite> {
    const carrierCode = CARRIERS[s.carrier];
    if (!carrierCode) return { kind: 'REJECTED', code: 'UNKNOWN_CARRIER' };
    const body = { ...target, deliveryMethod: 'SHIPMENT', shipment: { carrierCode, trackingNumber: s.trackingNumber, shippedAt: new Date(s.shippedAtMs).toISOString() } };
    // 같은 대상에 같은 내용을 다시 보내면 한 번만 처리된다
    const idemKey = `delivery-${createHash('sha256').update(JSON.stringify([targetId, body])).digest('hex')}`;
    const r = await this.call('POST', path, params, body, idemKey);
    const code = r === 'NO_ANSWER' ? undefined : (str(r.json?.code) ?? str(recordOf(r.json?.error)?.code));
    // 결제사가 코드로 거절한 4xx만 거절이다. 409(같은 키 처리 중)·408·429는 다음에 다시 보낸다
    if (r !== 'NO_ANSWER' && r.status >= 400 && r.status < 500 && ![408, 409, 429].includes(r.status) && code) return { kind: 'REJECTED', code };
    return { kind: 'OK', delivery: this.#deliveryOf(this.#entityOf(r)) };
  }

  #entityOf(r: PgReply): Record<string, unknown> {
    const entity = r === 'NO_ANSWER' || r.status !== 200 ? undefined : recordOf(r.json?.entityBody);
    if (!entity) throw new EscrowUnavailable();
    return entity;
  }

  #deliveryOf(d: Record<string, unknown>): EscrowDelivery {
    const deliveryId = str(d.id);
    const productId = str(d.targetId);
    if (!deliveryId || !productId) throw new EscrowUnavailable();
    const shipment = recordOf(d.shipment);
    const carrierCode = str(shipment?.carrierCode) ?? '';
    return {
      deliveryId,
      productId,
      carrier: OUR_CARRIERS[carrierCode.toUpperCase()] ?? carrierCode,
      trackingNumber: str(shipment?.trackingNumber) ?? '',
      completedAtMs: str(d.status) === 'COMPLETED' ? timeOf(d.completedAt) : undefined,
    };
  }
}
