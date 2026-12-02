// 문의의 관련 주문 확인을 티켓 주문(purchase)과 굿즈 주문(core shop)에 함께 묻는다(F-06-5, ADR-0396 결정 7).
// 한쪽이 404(없는·남의 주문)면 다른 쪽을 한 번 더 보고, 한쪽 원천이 죽어도 다른 쪽의 답은 살린다.
// 둘 다 답하지 못하면 처음 실패를 그대로 던져 접수를 503 order-lookup-unavailable로 닫는다.
import type { InquiryOrders, MerchInquiryOrders } from '../domain/ports.js';

export class CompositeInquiryOrders implements InquiryOrders {
  constructor(
    private readonly purchase?: InquiryOrders,
    private readonly merch?: MerchInquiryOrders,
  ) {}

  async resolve(accountId: string, orderRef: string): Promise<{ summary: string } | null> {
    // `M` + 12자는 굿즈 주문번호 꼴이라 굿즈를 먼저 본다(티켓 예매번호는 13자리 숫자다). 그 밖은 티켓을 먼저 본다
    const preferMerch = /^M[0-9A-Z]{12}$/i.test(orderRef.trim());
    const order: { readonly resolve: (accountId: string, orderRef: string) => Promise<{ summary: string } | null> }[] = [];
    if (preferMerch) {
      if (this.merch) order.push(this.merch);
      if (this.purchase) order.push(this.purchase);
    } else {
      if (this.purchase) order.push(this.purchase);
      if (this.merch) order.push(this.merch);
    }
    let firstError: unknown;
    for (const source of order) {
      try {
        const found = await source.resolve(accountId, orderRef);
        if (found) return found;
      } catch (e) {
        firstError ??= e;
      }
    }
    if (firstError !== undefined) throw firstError;
    return null;
  }

  async resolveMany(accountId: string, orderRefs: readonly string[]): Promise<ReadonlyMap<string, { summary: string }>> {
    const refs = [...new Set(orderRefs)];
    if (refs.length === 0) return new Map();
    const calls: Promise<ReadonlyMap<string, { summary: string }>>[] = [];
    if (this.purchase) calls.push(this.purchase.resolveMany(accountId, refs));
    if (this.merch) calls.push(this.merch.resolveMany(accountId, refs));
    if (calls.length === 0) return new Map();
    const settled = await Promise.allSettled(calls);
    const merged = new Map<string, { summary: string }>();
    let firstError: unknown;
    let ok = false;
    for (const result of settled) {
      if (result.status === 'rejected') {
        firstError ??= result.reason;
        continue;
      }
      ok = true;
      for (const [ref, value] of result.value) merged.set(ref, value);
    }
    if (!ok && firstError !== undefined) throw firstError;
    return merged;
  }
}
