// 굿즈·부가 상품 구매자 취소(POST /v1/shop/orders/{orderId}/cancellations, ADR-0315, POL-016 §1.4, P-T59 ④·P-T61·P-T63·P-T64·V-T35 ③).
// 차례: 멱등 다시 오기(취소 행의 주문이 경로 주문이고 세션 계정의 것일 때만, 아니면 404, ADR-0337 결정 6) → 주문 소유(남의 주문·없는 주문 같은 404) → 항목·자격(READY, 부가 상품은 입장 시작 전, 에스크로는 전체만) →
// 계좌 모양(400) → 결제 원장 읽기(가상계좌였는지, 실패 503) → 가상계좌인데 계좌 없음(422) → 재인증(계좌를 보낸 요청, 403·503) →
// 환급 행·항목 자리·멱등 기록을 한 트랜잭션으로(항목 상태는 아직 바꾸지 않는다, 결과를 모른 앞 환급이 있으면 새로 시작하지 않고 잇는다) → CancelPayment(환급 사슬 첫 행의 ID) → 결과 반영.
// 계좌는 이 요청 안에서만 쓰고 저장·로그하지 않는다. 카드 결제에 온 계좌는 결제사로 보내지 않는다.
import { uuidv7, type Clock, type IdempotencyRequest } from '@peaket/platform';
import { refundAccountShape, type RefundAccountValue } from '@peaket/validation/refund-account';
import {
  badRequest,
  dependencyUnavailable,
  entryStarted,
  GET_PAYMENT_DEADLINE_MS,
  orderNotFound,
  refundAccountRequired,
  refundRetryNextDelayMs,
  reauthRequired,
  reauthUnavailable,
  RefundUnresolved,
  resolveCancelItems,
  type CancelStatus,
  type ShopOrderDetail,
} from '../domain/merch-order.js';
import { type CancelOutcome, type CancelRowView, type MerchPayments, ReauthUnavailable, type ShopOrderStore, type ShopReauthGate } from '../domain/merch-ports.js';
import { replayMismatch, type ShopLogger, type ShopSignals, silentShopLogger } from './shop-signals.js';

export interface MerchCancelDeps {
  store: ShopOrderStore;
  payments: MerchPayments;
  reauth: ShopReauthGate;
  clock: Clock;
  signals?: ShopSignals;
  logger?: ShopLogger;
}

export type CancellationBody = { itemIds?: string[] | undefined; refundAccount?: RefundAccountValue | undefined };

export interface CancellationView {
  cancellationId: string;
  status: CancelStatus;
  refundAmount: number;
  refundAccountRequired?: boolean;
}

/**
 * 결제사 취소는 성공했는데 환급 결과 DB 쓰기가 실패했다(RV-07). 유스케이스는 이 오류를 던져
 * 호출 쪽이 202 REFUND_PENDING으로 답하게 한다(원인 메시지·스택은 보존).
 */
export class RefundResultWriteFailed extends Error {
  constructor(
    readonly cancellationId: string,
    readonly refundAmount: number,
    readonly outcome: CancelOutcome,
    cause: unknown,
  ) {
    super(cause instanceof Error ? cause.message : '환급 결과를 적지 못했다', { cause });
    this.name = 'RefundResultWriteFailed';
  }
}

export class MerchCancel {
  readonly #log: ShopLogger;

  constructor(private readonly d: MerchCancelDeps) {
    this.#log = d.logger ?? silentShopLogger;
  }

  /** @throws ShopProblem 400 invalid-body · 403 reauth-required · 404 not-found · 409 · 422 refund-account-required · 503 */
  async run(accountId: string, sessionId: string, orderId: string, body: CancellationBody, once: IdempotencyRequest, reauthToken?: string): Promise<CancellationView> {
    const replay = await this.d.store.replayOf(once);
    if (replay !== undefined) return this.#replay(accountId, orderId, replay, once.operation);
    const detail = await this.d.store.findOrder(orderId.toLowerCase());
    if (!detail || detail.order.accountId !== accountId) throw orderNotFound();
    const nowMs = this.d.clock.now();
    // 계좌 모양은 재인증·결제사 호출 앞에서 본다(틀리면 400 invalid-body, P-T63 ③)
    const shape = body.refundAccount === undefined ? undefined : refundAccountShape(body.refundAccount);
    if (shape !== undefined && !shape.ok) throw badRequest('invalid-body');
    const account = shape?.value;
    const entryOpensAtMs = await this.#entryOf(detail);
    // WALLET인데 연결 회차 입장 시각을 읽지 못하면(eventId 없음·event 행 없음) 닫힌 쪽으로 답한다(RV-04)
    if (detail.order.fulfillment === 'WALLET' && entryOpensAtMs === undefined) throw entryStarted();
    const selection = resolveCancelItems(detail, body.itemIds, entryOpensAtMs, nowMs);
    const virtualAccountPaid = await this.#virtualAccountPaidOf(detail.order.orderId);
    if (virtualAccountPaid && account === undefined) {
      this.d.signals?.cancellation('invalid');
      throw refundAccountRequired();
    }
    // 카드 결제에 온 계좌는 버린다(지표 1). 결제사로 보내지 않는다
    if (account !== undefined && !virtualAccountPaid) this.d.signals?.refundAccountIgnored.inc();
    // 계좌를 보낸 요청은 재인증 필수(op = SHOP_CANCEL_REFUND_ACCOUNT, act = FAN_HIGH_RISK, ADR-0293)
    if (account !== undefined) await this.#requireReauth(accountId, sessionId, reauthToken);
    const created = await this.#create(once, {
      refundId: uuidv7(this.d.clock),
      orderId: detail.order.orderId,
      accountId,
      itemIds: selection.items.map((i) => i.itemId),
      nowMs,
      virtualAccount: virtualAccountPaid,
      ...(entryOpensAtMs === undefined ? {} : { entryOpensAtMs }),
    });
    if (created.kind === 'replay') return this.#replay(accountId, orderId, created.resultRef, once.operation);
    // 되살린 앞 행이면 새로 만든 ID가 아니다
    const { refundId, amount } = created.refund;
    // 카드 결제에 온 계좌는 결제사로 보내지 않는다(P-T63 ④)
    const sendAccount = virtualAccountPaid ? account : undefined;
    const paymentId = detail.order.paymentId ?? created.refund.paymentId;
    if (paymentId === null) throw dependencyUnavailable();
    const outcome = await this.d.payments.cancel({
      paymentId,
      cancellationId: created.refund.firstRefundId ?? refundId,
      amount,
      reason: 'USER_CANCEL',
      ...(created.refund.refundAttempt ? { refundAttempt: created.refund.refundAttempt } : {}),
      ...(sendAccount === undefined ? {} : { refundAccount: sendAccount }),
    });
    return this.#settle(refundId, amount, outcome);
  }

  /** 가상계좌로 낸 주문인지 결제 원장에서 읽는다. 읽지 못하면 아무것도 쓰지 않고 503이다 */
  async #virtualAccountPaidOf(orderId: string): Promise<boolean> {
    let payment;
    try {
      const getPayment = this.d.payments.getPayment;
      if (getPayment === undefined) throw new Error('결제 원장 읽기 포트가 없다');
      payment = await getPayment.call(this.d.payments, orderId, GET_PAYMENT_DEADLINE_MS);
    } catch {
      this.d.signals?.cancellation('invalid');
      throw dependencyUnavailable();
    }
    if (payment === undefined) throw dependencyUnavailable();
    // 다른 주문의 결제 상세면 계좌 필요 판정에 쓰지 않는다(다른 주문 계좌 사용 금지, RV-34)
    if (payment.orderId !== undefined && payment.orderId.toLowerCase() !== orderId.toLowerCase()) {
      this.d.signals?.cancellation('invalid');
      throw dependencyUnavailable();
    }
    return payment.virtualAccountPaid === true;
  }

  /** @throws ShopProblem 403 reauth-required · 503 */
  async #requireReauth(accountId: string, sessionId: string, reauthToken: string | undefined): Promise<void> {
    let passed: boolean;
    try {
      passed = await this.d.reauth.verify(reauthToken, { accountId, sessionId, act: 'FAN_HIGH_RISK', op: 'SHOP_CANCEL_REFUND_ACCOUNT' });
    } catch (e) {
      if (e instanceof ReauthUnavailable) {
        this.d.signals?.reauth('unavailable', 'store');
        throw reauthUnavailable();
      }
      throw e;
    }
    if (!passed) {
      this.d.signals?.reauth('rejected', 'token');
      throw reauthRequired();
    }
    this.d.signals?.reauth('accepted', 'ok');
  }

  /** 환급 행·항목 자리·멱등 기록을 한 트랜잭션으로 만든다. 결과를 모른 앞 환급과 이을 수 없으면 사람이 볼 기록을 남기고 던진다 */
  async #create(once: IdempotencyRequest, cancellation: Parameters<ShopOrderStore['createCancellation']>[1]): ReturnType<ShopOrderStore['createCancellation']> {
    try {
      return await this.d.store.createCancellation(once, cancellation);
    } catch (e) {
      if (e instanceof RefundUnresolved) this.#log.error({ kind: 'merch-refund-unresolved', severity: 'SEV2', orderId: cancellation.orderId, reason: e.reason }, '결과를 모른 앞 환급과 이을 수 없어 굿즈 취소를 받지 않았다(사람이 본다, RB-19)');
      throw e;
    }
  }

  /** 결제사 취소의 답을 적고 응답으로 바꾼다. @throws ShopProblem 422 refund-account-required */
  async #settle(refundId: string, amount: number, outcome: CancelOutcome): Promise<CancellationView> {
    const settledAt = this.d.clock.now();
    if (outcome === 'CANCELLED') {
      await this.#record(refundId, amount, outcome, settledAt, { attempts: 0 });
      this.d.signals?.cancellation('refunded');
      return { cancellationId: refundId, status: 'REFUNDED', refundAmount: amount };
    }
    if (outcome === 'REFUND_ACCOUNT_REQUIRED' || outcome === 'REJECTED') {
      await this.#record(refundId, amount, outcome, settledAt, {
        attempts: 0,
        failReason: outcome === 'REFUND_ACCOUNT_REQUIRED' ? 'REFUND_ACCOUNT_REQUIRED' : 'PG_REJECTED',
        ...(outcome === 'REFUND_ACCOUNT_REQUIRED' ? { accountRequiredAtMs: settledAt } : {}),
      });
      this.d.signals?.cancellation('rejected');
      // 결제사가 계좌를 거절했다. 입력 칸을 다시 받는다(openapi 422)
      throw refundAccountRequired();
    }
    // CANCEL_PENDING·UNKNOWN: 취소 효력은 즉시, 환급은 다시 부른다
    await this.#record(refundId, amount, outcome, settledAt, { attempts: 0, nextAtMs: settledAt + (refundRetryNextDelayMs(0) ?? 0) });
    this.d.signals?.cancellation('pending');
    return { cancellationId: refundId, status: 'REFUND_PENDING', refundAmount: amount };
  }

  /**
   * 환급 결과 반영. DB 쓰기가 실패하면 RefundResultWriteFailed를 던져 받는 층이 202 REFUND_PENDING으로 답한다
   * (결제사 취소는 이미 나갔고, 재시도가 같은 취소 ID로 끝낸다, RV-07)
   */
  async #record(
    refundId: string,
    amount: number,
    outcome: CancelOutcome,
    nowMs: number,
    o: { attempts?: number; nextAtMs?: number | null; failReason?: string; accountRequiredAtMs?: number },
  ): Promise<void> {
    try {
      await this.d.store.refundResult(refundId, outcome, nowMs, o);
    } catch (e) {
      this.d.signals?.userRefund('error');
      this.#log.error({ kind: 'merch-cancel-refund-write-failed', cancellationId: refundId, err: e instanceof Error ? e.name : 'unknown' }, '결제사 취소는 나갔는데 환급 결과를 적지 못했다(재시도가 같은 취소 ID로 끝낸다)');
      throw new RefundResultWriteFailed(refundId, amount, outcome, e);
    }
  }

  async #entryOf(detail: ShopOrderDetail): Promise<number | undefined> {
    if (detail.order.eventId === null || !detail.items.some((i) => i.fulfillment === 'WALLET')) return undefined;
    const at = await this.d.store.eventEntryOpensAt(detail.order.eventId);
    return at?.getTime();
  }

  /**
   * 같은 키 다시 오기. 환급 행의 지금 상태로 같은 답을 만든다(거절은 같은 4xx, 이미 환급이면 REFUNDED).
   * 참조가 경로 주문의 취소가 아니거나(모양이 틀림·행 없음·다른 주문) 그 주문이 세션 계정의 것이 아니면 남의 주문과 같은 404다(ADR-0337 결정 6)
   */
  async #replay(accountId: string, orderId: string, ref: string, operation: string): Promise<CancellationView> {
    const row = await verifiedCancelRow(this.d.store, accountId, orderId, ref);
    if (row === undefined) throw replayMismatch(this.#log, operation, orderId.toLowerCase());
    if (row.state === 'REJECTED') {
      this.d.signals?.cancellation('rejected');
      throw refundAccountRequired();
    }
    return {
      cancellationId: row.cancellationId,
      status: row.state === 'CANCELLED' ? 'REFUNDED' : 'REFUND_PENDING',
      refundAmount: row.refundAmount,
      ...(row.refundAccountRequired ? { refundAccountRequired: true } : {}),
    };
  }
}

/**
 * 취소·환급 계좌 다시 받기 재생의 결과 참조 `cancel:{취소 ID}`를 대조한다(ADR-0337 결정 6). 그 환급 행의 주문이 경로 주문이고
 * 그 주문의 계정이 세션 계정일 때만 행을 돌려준다. 아니면 undefined(받는 쪽이 같은 404로 답한다)
 */
export async function verifiedCancelRow(store: Pick<ShopOrderStore, 'cancelView' | 'findOrder'>, accountId: string, orderId: string, ref: string): Promise<CancelRowView | undefined> {
  if (!ref.startsWith('cancel:')) return undefined;
  const path = orderId.toLowerCase();
  const row = await store.cancelView(ref.slice('cancel:'.length));
  if (row === undefined || row.orderId !== path) return undefined;
  const detail = await store.findOrder(path);
  return detail && detail.order.accountId === accountId ? row : undefined;
}
