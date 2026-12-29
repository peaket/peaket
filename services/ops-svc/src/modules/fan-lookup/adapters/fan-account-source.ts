// 팬 계정 원천 묶음(F-06-5, SCR-066). identity가 계정 요약·가림 값·원문을 주고,
// ops DB의 예매 제한과 core/ops의 본인 확인 요청 건을 붙여 OpsFanDetail을 완성한다.
// 주문 예매자 원문은 purchase-svc가 준다(orderId가 있을 때만). 어느 원천이든 닿지 못하면 던져 503으로 닫는다.
import type { FanSearchHit, FanSearchTerm, FanSummary, UnmaskField } from '../domain/fan-lookup.js';
import type { FanAccountRecord, FanAccountSource, FanLookupInput, FanUnmaskResult } from '../domain/ports.js';
import type { FanRestrictionReader } from './drizzle-fan-restrictions.js';
import type { IdentityFans } from './grpc-identity-fans.js';
import type { MerchFanOrders } from './http-core-fan-orders.js';
import type { PurchaseFanOrders } from './http-purchase-fan-orders.js';

export interface FanSelfRequests {
  selfRequestCaseIds(accountIds: readonly string[]): Promise<readonly string[]>;
}

export interface FanAccountSourceDeps {
  readonly identity: IdentityFans;
  /** 주문번호·예매번호로 계정을 찾고, 주문 예매자 원문을 읽는다. 없으면 그 찾기·열람이 503이다 */
  readonly orders?: PurchaseFanOrders;
  /** 굿즈 주문번호로 계정을 찾는다(ADR-0396 결정 6). 티켓에서 못 찾으면 한 번 더 본다 */
  readonly merch?: MerchFanOrders;
  readonly restrictions?: FanRestrictionReader;
  readonly selfRequests?: FanSelfRequests;
}

export class CompositeFanAccountSource implements FanAccountSource {
  constructor(private readonly d: FanAccountSourceDeps) {}

  async find(input: FanLookupInput): Promise<FanSummary | undefined> {
    if (input.memberCode !== undefined) return this.d.identity.find(input.memberCode);
    const ref = input.orderNo ?? input.reservationNo;
    if (ref === undefined) return undefined;
    if (!this.d.orders && !this.d.merch) throw new Error('주문 원천이 없다');
    let accountId: string | undefined;
    let firstError: unknown;
    if (this.d.orders) {
      try {
        accountId = await this.d.orders.accountOf(ref);
      } catch (e) {
        firstError = e;
      }
    }
    // 티켓에서 404(없는·남의 주문)일 때만 굿즈를 본다. 한 원천의 장애를 '없음'으로 속이지 않는다
    if (accountId === undefined && this.d.merch) {
      try {
        accountId = await this.d.merch.accountOf(ref);
      } catch (e) {
        firstError ??= e;
      }
    }
    if (accountId === undefined) {
      if (firstError !== undefined) throw firstError;
      return undefined;
    }
    const base = await this.d.identity.detail(accountId);
    if (!base) return undefined;
    const v = base.view;
    return { accountId: v.accountId, memberCode: v.memberCode, nickname: v.nickname, status: v.status, mergedIntoAccountId: base.mergedIntoAccountId };
  }

  search(term: FanSearchTerm, limit: number): Promise<readonly FanSearchHit[]> {
    return this.d.identity.search(term, limit);
  }

  async detail(accountId: string): Promise<FanAccountRecord | undefined> {
    const base = await this.d.identity.detail(accountId);
    if (!base) return undefined;
    const [restriction, selfRequestCaseIds] = await Promise.all([
      this.d.restrictions ? this.d.restrictions.activeOf(base.accountIds) : Promise.resolve(null),
      this.d.selfRequests ? this.d.selfRequests.selfRequestCaseIds(base.accountIds) : Promise.resolve([]),
    ]);
    return {
      view: { ...base.view, bookingRestriction: restriction, selfRequestCaseIds: [...selfRequestCaseIds] },
      accountIds: base.accountIds,
    };
  }

  async unmask(input: { accountId: string; fields: readonly UnmaskField[]; orderId?: string }): Promise<FanUnmaskResult> {
    if (input.orderId !== undefined) {
      if (!this.d.orders) throw new Error('purchase-svc 주문 원천이 없다');
      const base = await this.d.identity.detail(input.accountId);
      if (!base) return { kind: 'not-found' };
      const found = await this.d.orders.unmaskOrder(base.accountIds, input.orderId);
      if (!found) return { kind: 'order-not-found' };
      return {
        kind: 'unmasked',
        name: input.fields.includes('NAME') ? found.name : null,
        phone: input.fields.includes('PHONE') ? found.phone : null,
        email: null,
      };
    }
    return this.d.identity.unmask(input.accountId, input.fields);
  }
}

/** 시험·원천 없음 조립이 쓰는 빈 계정 원천(모든 호출이 503) */
export class UnavailableFanAccountSource implements FanAccountSource {
  async find(): Promise<FanSummary | undefined> {
    throw new Error('팬 계정 원천이 없다');
  }
  async search(): Promise<readonly FanSearchHit[]> {
    throw new Error('팬 계정 원천이 없다');
  }
  async detail(): Promise<FanAccountRecord | undefined> {
    throw new Error('팬 계정 원천이 없다');
  }
  async unmask(): Promise<FanUnmaskResult> {
    throw new Error('팬 원문 원천이 없다');
  }
}
