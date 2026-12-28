// SyncEscrow 쓰임새(proto PaymentService.SyncEscrow, ADR-0632). 주문의 예치 거래를 읽고, 보낸 상품의 송장을 결제사에 맞춘 뒤 거래의 상태를 돌려준다.
// 몇 번 불러도 같은 결과다: 이미 등록한 송장은 다시 보내지 않고, 다르면 고친다. 아무것도 저장하지 않으며 상태는 결제사가 갖는다.
import { isLowerUuid, PaymentInputError, PaymentNotFoundError } from '../domain/confirm-command.js';
import { deliveryWriteOf, type EscrowDelivery, type EscrowPort, type EscrowShipment, type EscrowState, EscrowUnavailable, planDeliveries } from '../domain/escrow.js';
import type { CallBudget, PaymentDetailReader, PaymentGateways } from '../domain/ports.js';
import type { PgCallGuards } from '../domain/pg-call-guard.js';

export interface SyncedShipment {
  readonly shipmentId: string;
  /** 배송이 끝난 때 */
  readonly completedAtMs: number | undefined;
  /** 결제사가 송장을 받지 않은 까닭(코드) */
  readonly rejectedCode: string | undefined;
}

export interface EscrowAnswer {
  readonly state: EscrowState;
  readonly confirmedAtMs: number | undefined;
  readonly shipments: readonly SyncedShipment[];
}

const NOT_USED: EscrowAnswer = { state: 'NOT_USED', confirmedAtMs: undefined, shipments: [] };
/** 결제한 뒤의 상태. 가상계좌는 입금된 뒤에야 거래가 생긴다 */
const PAID: ReadonlySet<string> = new Set(['APPROVED', 'PARTIAL_CANCELED', 'CANCELED']);
/** 주문 하나의 항목 상한(openapi MerchOrderCreate) */
export const SYNC_SHIPMENTS_MAX = 20;

export interface SyncEscrowDeps {
  reader: PaymentDetailReader;
  gateways: PaymentGateways;
  guards: Pick<PgCallGuards, 'of'>;
}

export class SyncEscrow {
  constructor(private readonly d: SyncEscrowDeps) {}

  /** @throws PaymentInputError · PaymentNotFoundError · EscrowUnavailable(결제사의 답을 모름, 결제 전, 회로 차단) */
  async execute(input: { readonly orderId: string; readonly shipments: readonly EscrowShipment[] }, budget?: CallBudget): Promise<EscrowAnswer> {
    if (!isLowerUuid(input.orderId)) throw new PaymentInputError('order_id');
    if (input.shipments.length > SYNC_SHIPMENTS_MAX) throw new PaymentInputError('shipments');
    const payment = await this.d.reader.getDetail({ kind: 'orderId', orderId: input.orderId }, budget);
    if (!payment) throw new PaymentNotFoundError();
    const escrow = this.d.gateways.of(payment.pg)?.escrow;
    // 예치가 없는 결제사(포트원)로 낸 주문이다
    if (!escrow) return NOT_USED;
    if (!PAID.has(payment.status) || !payment.paymentRef || this.d.guards.of(payment.pg)?.admitsQuery() === false) throw new EscrowUnavailable();
    const tradeId = await escrow.tradeIdOf(payment.paymentRef);
    if (tradeId === null) return NOT_USED;
    return this.#sync(escrow, tradeId, input.shipments);
  }

  async #sync(escrow: EscrowPort, tradeId: string, shipments: readonly EscrowShipment[]): Promise<EscrowAnswer> {
    const trade = await escrow.trade(tradeId);
    const deliveries: EscrowDelivery[] = [];
    if (shipments.length > 0) for (const id of trade.deliveryIds) deliveries.push(await escrow.delivery(id));
    const synced: SyncedShipment[] = [];
    for (const plan of planDeliveries(trade.products, deliveries, shipments)) {
      const { shipment, productId, delivery } = plan;
      // 끝났거나 취소 중인 거래에는 송장을 등록하지 못한다
      const write = trade.state === 'IN_PROGRESS' ? deliveryWriteOf(plan) : 'NONE';
      const out = write === 'NONE' ? undefined : write === 'CORRECT' ? await escrow.correct(delivery!.deliveryId, shipment) : await escrow.register(productId, shipment);
      synced.push({
        shipmentId: shipment.shipmentId,
        completedAtMs: out?.kind === 'OK' ? out.delivery.completedAtMs : delivery?.completedAtMs,
        rejectedCode: out?.kind === 'REJECTED' ? out.code : undefined,
      });
    }
    return { state: trade.state, confirmedAtMs: trade.confirmedAtMs, shipments: synced };
  }
}
