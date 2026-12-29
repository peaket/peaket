// 운영에서 원천 계약이 아직 없는 칸의 어댑터(F-06-5 계획 §4).
// 0건이나 대역 값으로 답하지 않는다. 부를 수 없다는 사실을 503으로 알려 화면이 '다시 시도'를 보이게 한다.
import type { FanCase, FanOrder, FanPage, FanQueueEntry, FanSearchHit, FanSearchTerm, FanTicket, FanTransfer } from '../domain/fan-lookup.js';
import type { FanAccountRecord, FanAccountSource, FanCaseSource, FanLookupInput, FanOrderSource, FanQueueSource, FanRefundSource, FanTicketSource, FanTransferSource, PageQuery } from '../domain/ports.js';

export class FanSourceUnavailable extends Error {
  constructor(readonly what: string) {
    super(`${what} 원천을 사용할 수 없다`);
    this.name = 'FanSourceUnavailable';
  }
}

const fail = (what: string): never => {
  throw new FanSourceUnavailable(what);
};

class UnavailableAccounts implements FanAccountSource {
  async find(_input: FanLookupInput): Promise<undefined> {
    return fail('팬 계정');
  }
  async search(_term: FanSearchTerm, _limit: number): Promise<readonly FanSearchHit[]> {
    return fail('팬 계정');
  }
  async detail(_accountId: string): Promise<FanAccountRecord | undefined> {
    return fail('팬 계정');
  }
  async unmask(_input: { accountId: string; fields: readonly ('NAME' | 'PHONE' | 'EMAIL')[]; orderId?: string }) {
    return fail('팬 원문');
  }
}

class UnavailablePage<T> {
  async page(_accountIds: readonly string[], _q: PageQuery): Promise<FanPage<T>> {
    return fail('팬 목록');
  }
}

class UnavailableQueue implements FanQueueSource {
  async page(_accountIds: readonly string[], _caseId: string, _q: PageQuery): Promise<FanPage<FanQueueEntry>> {
    return fail('대기 참여');
  }
}

class UnavailableCases implements FanCaseSource {
  async page(_accountIds: readonly string[], _actor: { role: string }, _q: PageQuery): Promise<FanPage<FanCase>> {
    return fail('문의·건');
  }
}

class UnavailableRefunds implements FanRefundSource {
  async refundBasis(_orderId: string): Promise<undefined> {
    return fail('주문 환급액');
  }
}

export interface UnavailableFanLookup {
  readonly account: FanAccountSource;
  readonly orders: FanOrderSource;
  readonly refunds: FanRefundSource;
  readonly tickets: FanTicketSource;
  readonly transfers: FanTransferSource;
  readonly queue: FanQueueSource;
  readonly cases: FanCaseSource;
}

export function unavailableFanLookup(): UnavailableFanLookup {
  return {
    account: new UnavailableAccounts(),
    orders: new UnavailablePage<FanOrder>(),
    refunds: new UnavailableRefunds(),
    tickets: new UnavailablePage<FanTicket>(),
    transfers: new UnavailablePage<FanTransfer>(),
    queue: new UnavailableQueue(),
    cases: new UnavailableCases(),
  };
}
