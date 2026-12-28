// 온라인 결제와 매표소 단말기 결제를 한 결제사로 보이게 묶는다(ADR-0648, docs/features/payment.md §2.1 '매표소 단말기').
// 취소·일괄 환불·대사·운영 결제 도구는 원장의 결제사(pg)로 어댑터를 찾는다. 이들이 상점을 몰라도 되도록, 결제 참조의 앞머리로 맞는 쪽에 보낸다.
// 온라인 승인은 그대로 base로 간다. 단말기 쪽 장애는 온라인 채널의 서킷과 호출 상한에 세지 않게 일시 장애·429 표시를 떼고 넘긴다.
import type { EscrowPort } from '../../domain/escrow.js';
import type { OnsiteGateway } from '../../domain/onsite-payment.js';
import { type CancelResult, type CheckoutAttempt, type CheckoutOrder, type CheckoutValues, type ConfirmResult, type HeaderBag, isOnsitePaymentRef, type ListTransactionsRequest, type ListTransactionsResult, type PaymentGatewayPort, type PgCapabilities, type PgName, type PgRawLookupResult, type QueryOptions, type QueryResult, type RawQueryOptions, type WebhookParseResult } from '../../domain/payment-gateway.js';

/** 단말기 쪽 거래 묶음의 커서 앞머리. 결제사 커서에 나올 수 없는 글자로 시작한다 */
const ONSITE_CURSOR = '@onsite|';
/** 못 읽는 줄의 참조를 모를 때의 앞머리(pg-reply.ts unreadableRowOf) */
const UNREADABLE = 'unreadable-';
const RAW_UNAVAILABLE: PgRawLookupResult = { outcome: 'UNAVAILABLE', cancelSummary: { known: false, successfulAmounts: [], pending: true } };

export class OnsiteRoutedGateway implements PaymentGatewayPort {
  readonly pg: PgName;

  constructor(
    private readonly base: PaymentGatewayPort,
    private readonly onsite: OnsiteGateway,
  ) {
    if (base.pg !== onsite.pg) throw new Error(`단말기 결제의 결제사가 다르다: ${base.pg}, ${onsite.pg}`);
    this.pg = base.pg;
  }

  get escrow(): EscrowPort | undefined {
    return this.base.escrow;
  }

  capabilities(): PgCapabilities {
    return this.base.capabilities();
  }

  checkout(order: CheckoutOrder, attempt: CheckoutAttempt, payMethod: string): CheckoutValues {
    return this.base.checkout(order, attempt, payMethod);
  }

  confirm(c: Parameters<PaymentGatewayPort['confirm']>[0]): Promise<ConfirmResult> {
    return this.base.confirm(c);
  }

  parseWebhook(headers: HeaderBag, body: string): WebhookParseResult {
    return this.base.parseWebhook(headers, body);
  }

  async query(paymentRef: string, options?: QueryOptions): Promise<QueryResult> {
    if (!isOnsitePaymentRef(paymentRef)) return this.base.query(paymentRef, options);
    const answer = await this.onsite.query(paymentRef, options);
    return answer.kind === 'UNKNOWN' ? { kind: 'UNKNOWN' } : answer;
  }

  async rawQuery(paymentRef: string, options?: RawQueryOptions): Promise<PgRawLookupResult> {
    const gateway: PaymentGatewayPort = isOnsitePaymentRef(paymentRef) ? this.onsite : this.base;
    return (await gateway.rawQuery?.(paymentRef, options)) ?? RAW_UNAVAILABLE;
  }

  cancel(c: Parameters<PaymentGatewayPort['cancel']>[0]): Promise<CancelResult> {
    return (isOnsitePaymentRef(c.paymentRef) ? this.onsite : this.base).cancel(c);
  }

  /**
   * 온라인 거래를 끝까지 준 뒤 단말기 거래를 잇는다. 두 주소가 같은 원장을 볼 수 있어(흉내 서버) 묶음마다 제 쪽 거래만 남긴다.
   * 비어 버린 묶음도 다음 커서가 있으면 그대로 넘긴다(대사는 커서로만 끝을 안다)
   */
  async listTransactions(r: ListTransactionsRequest): Promise<ListTransactionsResult> {
    if (r.cursor?.startsWith(ONSITE_CURSOR)) return this.#listOnsite(r, r.cursor.slice(ONSITE_CURSOR.length));
    const page = await this.base.listTransactions(r);
    if (page.kind !== 'PAGE') return page;
    return keepRows({ ...page, nextCursor: page.nextCursor ?? ONSITE_CURSOR }, (ref) => !isOnsitePaymentRef(ref));
  }

  async #listOnsite(r: ListTransactionsRequest, cursor: string): Promise<ListTransactionsResult> {
    const { cursor: _routed, ...rest } = r;
    const page = await this.onsite.listTransactions(cursor === '' ? rest : { ...rest, cursor });
    if (page.kind !== 'PAGE') return page;
    const { nextCursor, ...body } = page;
    return keepRows({ ...body, ...(nextCursor === undefined ? {} : { nextCursor: `${ONSITE_CURSOR}${nextCursor}` }) }, (ref) => isOnsitePaymentRef(ref) || ref.startsWith(UNREADABLE));
  }
}

function keepRows(page: Extract<ListTransactionsResult, { kind: 'PAGE' }>, isOurs: (paymentRef: string) => boolean): ListTransactionsResult {
  const { unreadable, ...rest } = page;
  const kept = unreadable?.filter((row) => isOurs(row.paymentRef)) ?? [];
  return { ...rest, items: page.items.filter((item) => isOurs(item.paymentRef)), ...(kept.length === 0 ? {} : { unreadable: kept }) };
}

/**
 * 단말기 결제를 받는 결제사의 어댑터만 묶은 것으로 바꾼다. onsite가 없으면 그대로다.
 * @throws Error 그 결제사의 온라인 어댑터가 없음(시작 실패). 단말기 매출은 온라인과 같은 결제사로 정산하고 대사한다
 */
export function withOnsiteGateway(gateways: readonly PaymentGatewayPort[], onsite: OnsiteGateway | undefined): readonly PaymentGatewayPort[] {
  if (onsite === undefined) return gateways;
  if (!gateways.some((g) => g.pg === onsite.pg)) throw new Error(`PEAKET_PG_ONSITE_CHANNEL(${onsite.pg})의 온라인 결제사 설정이 없다`);
  return gateways.map((g) => (g.pg === onsite.pg ? new OnsiteRoutedGateway(g, onsite) : g));
}
