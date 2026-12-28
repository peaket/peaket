// 매표소 단말기의 결제사 흉내 어댑터(ADR-0648, docs/features/payment.md §2.1 '매표소 단말기'). 단말기 요청 경로는 흉내 서버가 정한 모양이고,
// 조회·취소·거래 조회는 토스 모양 그대로다. 실제 단말기 계약이 정해지면 같은 포트(OnsiteGateway)의 구현을 하나 더 두고 이 파일은 시험 환경에만 남긴다.
import type { CheckoutValues, PgCapabilities, PgName, QueryOptions, QueryResult } from '../../domain/payment-gateway.js';
import type { OnsiteGateway, OnsiteRequestOutcome, OnsiteStopOutcome, OnsiteTerminalRequest } from '../../domain/onsite-payment.js';
import { str } from './pg-reply.js';
import { TossShapedGateway, type TossShapedOptions } from './toss-shaped.js';

/** 단말기 결제의 호출 상한(초당) [가정]. 온라인 채널의 상한과 따로 센다 */
const CALLS_PER_SECOND = 100;

export class SimulatorOnsiteGateway extends TossShapedGateway implements OnsiteGateway {
  /** @param pg 이 단말기 매출이 들어가는 결제사(원장의 pg) */
  constructor(
    readonly pg: PgName,
    o: TossShapedOptions,
  ) {
    super('pg-simulator-onsite', o);
  }

  capabilities(): PgCapabilities {
    return { serverConfirm: false, confirmDeadlineMs: 0, partialCancel: true, webhookSignature: false, idempotencyRetentionMs: 15 * 24 * 3_600_000, callsPerSecond: CALLS_PER_SECOND, redirectCheckout: false, payMethods: [] };
  }

  checkout(): CheckoutValues {
    throw new TypeError('매표소 단말기에는 결제창이 없다');
  }

  async requestPayment(r: OnsiteTerminalRequest): Promise<OnsiteRequestOutcome> {
    const reply = await this.post('/v1/onsite/payments', {}, { paymentKey: r.paymentRef, orderId: r.orderId, amount: r.amount, orderName: r.orderName, terminalId: r.terminalId }, r.timeoutMs);
    if (reply === 'NO_ANSWER') return { kind: 'UNKNOWN' };
    if (reply.status === 200) return { kind: 'SENT' };
    const code = str(reply.json?.code);
    // 429와 코드 없는 답은 중간 장비의 답일 수 있어 다시 보내게 한다
    if (reply.status >= 500 || reply.status === 429 || code === undefined) return { kind: 'UNKNOWN' };
    return { kind: 'REJECTED', code };
  }

  async stop(r: { readonly paymentRef: string; readonly timeoutMs: number }): Promise<OnsiteStopOutcome> {
    const reply = await this.post('/v1/onsite/payments/{paymentKey}/stop', { paymentKey: r.paymentRef }, undefined, r.timeoutMs);
    if (reply === 'NO_ANSWER') return 'UNKNOWN';
    if (reply.status === 200) return 'STOPPED';
    return reply.status === 409 && str(reply.json?.code) === 'ALREADY_APPROVED_PAYMENT' ? 'ALREADY_APPROVED' : 'UNKNOWN';
  }

  /** 카드 칸을 싣지 않는다: 매표소 결제에는 부정 예매 조사용 결제 수단 가명을 만들지 않는다(docs/features/box-office.md §6.1) */
  override async query(paymentRef: string, options?: QueryOptions): Promise<QueryResult> {
    const answer = await super.query(paymentRef, options);
    if (answer.kind !== 'FOUND' || answer.card === undefined) return answer;
    const { card: _dropped, ...rest } = answer;
    return rest;
  }
}
