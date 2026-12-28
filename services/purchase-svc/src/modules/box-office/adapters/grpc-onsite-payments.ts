// payment-svc의 매표소 단말기 결제 클라이언트(payment.proto StartOnsitePayment·StopOnsitePayment·GetOnsitePaymentAvailability·BatchGetPayments, ADR-0648).
// 결과는 BatchGetPayments의 원장 상태로만 읽는다: payment-svc가 결제사에 물어 정한 값이다.
import { paymentV1Payment } from '@peaket/contracts/proto';
import type { GrpcLbProfile } from '@peaket/platform';
import { type OnsitePaymentReading, OnsitePaymentUnavailable, type OnsitePayments, type OnsitePaymentState } from '../domain/ports.js';
import { epochMsOf, isNotFound, ServiceClient } from './grpc-client.js';

const START_STOP_DEADLINE_MS = 3_000;
const READ_DEADLINE_MS = 1_000;

/** 결제 원장 상태 → 매표소가 보는 결과. 모르는 상태와 부분 취소는 사람이 볼 때까지 기다린다 */
const STATE_OF: Readonly<Record<string, OnsitePaymentState>> = {
  PAYMENT_STATUS_APPROVED: 'APPROVED',
  PAYMENT_STATUS_FAILED: 'NOT_CHARGED',
  // 승인으로 쓰기 전에 취소로 닫힌 결제(금액이 달라 자동 취소됨, ADR-0565)는 받은 돈이 없다
  PAYMENT_STATUS_CANCELED: 'NOT_CHARGED',
};

export class GrpcOnsitePayments implements OnsitePayments {
  readonly #client: ServiceClient;

  constructor(o: { address: string; profile?: GrpcLbProfile }) {
    this.#client = new ServiceClient({ ...o, descriptor: paymentV1Payment, service: 'peaket.payment.v1.PaymentService', dependency: 'payment-svc', timeoutCapMs: START_STOP_DEADLINE_MS });
  }

  async available(): Promise<boolean> {
    try {
      return (await this.#client.call('GetOnsitePaymentAvailability', {}, READ_DEADLINE_MS)).available === true;
    } catch {
      // 모르면 쓸 수 없다고 본다(매표소를 열지 않는 쪽)
      return false;
    }
  }

  async start(q: { saleId: string; eventId: string; amount: number; orderName: string; terminalId: string }): Promise<void> {
    const r = await this.#call('StartOnsitePayment', { order_id: q.saleId, event_id: q.eventId, amount: { krw: q.amount }, order_name: q.orderName, terminal_id: q.terminalId });
    if (r.result !== 'ONSITE_START_RESULT_SENT') throw new OnsitePaymentUnavailable();
  }

  async stop(saleId: string): Promise<'STOPPED' | 'ALREADY_APPROVED' | 'NOT_FOUND'> {
    let r: Record<string, unknown>;
    try {
      r = await this.#client.call('StopOnsitePayment', { order_id: saleId });
    } catch (e) {
      if (isNotFound(e)) return 'NOT_FOUND';
      throw new OnsitePaymentUnavailable(e);
    }
    if (r.result === 'ONSITE_STOP_RESULT_STOPPED') return 'STOPPED';
    if (r.result === 'ONSITE_STOP_RESULT_ALREADY_APPROVED') return 'ALREADY_APPROVED';
    throw new OnsitePaymentUnavailable();
  }

  async read(saleId: string): Promise<OnsitePaymentReading> {
    const r = await this.#call('BatchGetPayments', { order_ids: [saleId] }, READ_DEADLINE_MS);
    const rows = Array.isArray(r.payments) ? (r.payments as { order_id?: unknown; status?: unknown; card_declined_at?: unknown }[]) : [];
    const row = rows.find((p) => p.order_id === saleId);
    if (row === undefined) return { state: 'NONE' };
    const cardDeclinedAtMs = epochMsOf(row.card_declined_at);
    return { state: STATE_OF[String(row.status)] ?? 'WAITING', ...(cardDeclinedAtMs !== undefined ? { cardDeclinedAtMs } : {}) };
  }

  close(): void {
    this.#client.close();
  }

  async #call(method: string, request: object, deadlineMs?: number): Promise<Record<string, unknown>> {
    try {
      return await this.#client.call(method, request, deadlineMs);
    } catch (e) {
      throw new OnsitePaymentUnavailable(e);
    }
  }
}
