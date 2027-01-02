// 정산서·지급 묶음 읽기(파트너 목록, 관제 목록·상세, 승인 브리프, KYC 예고). 아무것도 쓰지 않는다.
import type { StatementFilter } from '../domain/ports.js';
import {
  type AwaitingProductOrder,
  awaitingSettlementAmount,
  dateOnly,
  type DisputeRecord,
  type KycNotice,
  type OpsStatementView,
  type PartnerStatementNotes,
  type PayoutBatchDetail,
  payoutBatchView,
  type Pg,
  type PgStore,
  type SettlementApprovalBriefView,
  settlementApprovalBriefView,
  SettlementProblem,
  type StatementDisputeCaseView,
  statementDisputeCaseView,
  type StatementKind,
  type StatementRecord,
  type StatementView,
  statementView,
} from '../domain/settlement.js';
import { offsetsByCause } from '../domain/statement-file.js';
import type { SettlementDeps } from './settlement-deps.js';
import { guard, notFound } from './settlement-problems.js';
import { SETTLEMENT_ID } from './statement-transitions.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const KYC_NOTICE_THRESHOLD = 10_000_000;
const KYC_NOTICE_WINDOW_DAYS = 6;
const addDays = (date: string, days: number): string => dateOnly(new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS));

export type SettlementQueriesDeps = Pick<SettlementDeps, 'store' | 'products' | 'clock' | 'log'>;

export class SettlementQueries {
  constructor(private readonly d: SettlementQueriesDeps) {}

  #now(): Date {
    return new Date(this.d.clock.now());
  }

  /**
   * 파트너 회차 정산서 목록. 다른 파트너의 회차면 없는 회차와 같은 빈 목록이고(존재를 알리지 않는다),
   * 인가 실패 보안 로그 settlement_authz_denied를 남긴다(J-T10, ASVS 8.2.2·16.3.2).
   */
  async listEvent(promoterId: string, eventId: string, accountId?: string): Promise<(StatementView & PartnerStatementNotes)[]> {
    const rows = await this.d.store.listEvent(promoterId, eventId);
    if (rows.length === 0 && accountId !== undefined && (await this.d.store.hasEventStatementOfOther(promoterId, eventId))) {
      this.d.log?.authzDenied?.({ partnerId: promoterId, accountId, statementId: null, eventId, action: 'list-event', at: this.#now() });
    }
    const receivables = rows.some((s) => s.offsetAmount > 0) ? await this.d.store.summarizeReceivables({ promoterId, statementIds: rows.map((s) => s.statementId), eventId: null }) : [];
    // 파트너 응답만 KYC 예고와 설명을 싣는다(토스만 계산, 포트원 false, F-07-7 I-08 (a), ADR-0673)
    return Promise.all(
      rows.map(async (s) => ({
        ...statementView(s),
        lastDispute: await this.#lastDispute(s.statementId),
        offsets: offsetsByCause(receivables, s.statementId),
        kycNotice: s.pg === 'TOSS' && s.payoutDate !== null ? (await this.kycNotice(s.promoterId, s.payoutDate, s.pgStore)).notice : false,
      })),
    );
  }

  /** 마지막에 낸 이의. 기각한 까닭만 싣는다: 다른 결과의 메모는 안에서 쓰는 글이다 */
  async #lastDispute(statementId: string): Promise<PartnerStatementNotes['lastDispute']> {
    const last = (await this.d.store.listDisputes(statementId)).reduce<DisputeRecord | undefined>((a, b) => (a && a.submittedAt >= b.submittedAt ? a : b), undefined);
    if (!last) return null;
    return {
      reasonCode: last.reasonCode,
      submittedAt: last.submittedAt.toISOString(),
      result: last.result,
      resolutionNote: last.result === 'DISMISSED' ? (last.resolutionNote ?? null) : null,
      resolvedAt: last.resolvedAt?.toISOString() ?? null,
    };
  }

  /** 정산 대기 금액은 첫 쪽에만 싣는다. 커서로 이어 읽는 쪽은 세지 않고 null이다(MV-06) */
  async listProduct(promoterId: string, filter: StatementFilter): Promise<{ items: StatementView[]; nextCursor: string | null; awaitingSettlementAmount: number | null }> {
    const [page, awaiting] = await Promise.all([this.d.store.listProduct(promoterId, filter), filter.cursor === undefined ? this.#awaitingAmount(promoterId) : null]);
    return { items: page.items.map(statementView), nextCursor: page.nextCursor, awaitingSettlementAmount: awaiting };
  }

  /** 아직 어떤 정산서에도 들지 않은 금액(ADR-0525 결정 1). 원천을 읽지 못하면 0이 아니라 null이고 목록은 그대로 준다(결정 3) */
  async #awaitingAmount(promoterId: string): Promise<number | null> {
    let orders: readonly AwaitingProductOrder[];
    try {
      if (!this.d.products?.listAwaitingOrders) return null;
      orders = await this.d.products.listAwaitingOrders(promoterId);
    } catch (e) {
      this.d.log?.awaitingAmountUnavailable?.({ promoterId, reason: e instanceof Error ? e.name : 'unknown', at: this.#now() });
      return null;
    }
    // 원천을 먼저 읽는다. 그 사이 정산서가 생기면 든 항목은 여기서 빠진다
    const settled = await this.d.store.findSettledProducts({ itemIds: orders.flatMap((o) => o.items.map((i) => i.itemId)), orderIds: orders.map((o) => o.orderId) });
    return awaitingSettlementAmount(orders, settled);
  }

  /**
   * 정산서 수기 조정 승인 브리프(F-06-3 S3, SCR-046, settlement §4.3·§9).
   * cs_lead·commander에게 보일 여덟 칸만 돌려주고, 없는 정산서는 404다(0을 채우지 않는다).
   */
  async statementApprovalBrief(statementId: string): Promise<SettlementApprovalBriefView> {
    const s = await this.d.store.findStatementById(statementId);
    if (!s) throw new SettlementProblem('not-found', { detail: '정산서를 찾을 수 없습니다' });
    return settlementApprovalBriefView(s);
  }

  /** CS 처리함 '정산 이의' 건의 정산서와 이의. 열린 이의가 먼저이고, 없으면 마지막에 낸 이의다. 이의를 낸 적이 없는 정산서는 404다 */
  async statementDispute(statementId: string): Promise<StatementDisputeCaseView> {
    return guard(async () => {
      if (!SETTLEMENT_ID.test(statementId)) throw notFound();
      const [s, disputes] = await Promise.all([this.d.store.findStatementById(statementId), this.d.store.listDisputes(statementId)]);
      const dispute = disputes.find((d) => d.result === null) ?? disputes[0];
      if (!s || !dispute) throw notFound();
      return statementDisputeCaseView(s, dispute);
    });
  }

  async listAll(filter: { kind?: StatementKind | undefined; status?: string | undefined; pg?: Pg | undefined; pgStore?: PgStore | undefined; payoutDate?: string | undefined; limit: number }): Promise<OpsStatementView[]> {
    const rows = await this.d.store.listStatements(filter);
    return this.#opsViews(rows, await this.d.store.promoterNames(rows.map((s) => s.promoterId)));
  }

  #opsViews(rows: readonly StatementRecord[], names: ReadonlyMap<string, string>): OpsStatementView[] {
    return rows.map((s) => ({ ...statementView(s), promoterName: names.get(s.promoterId) ?? null }));
  }

  async listBatches(filter: { pg?: Pg | undefined; pgStore?: PgStore | undefined; payoutDate?: string | undefined; status?: readonly string[] | undefined; limit: number }) {
    return (await this.d.store.listPayoutBatches(filter)).map(payoutBatchView);
  }

  /** KYC 예고(settlement §6, J-T19). 그 묶음 상점의 토스 셀러가 PARTIALLY_APPROVED이고 지급일 앞뒤 6일 토스 지급 합계가 1,000만 원 이상일 때만 true다. */
  async kycNotice(promoterId: string, aroundDate: string, pgStore: PgStore = 'STANDARD'): Promise<KycNotice> {
    return guard(async () => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(aroundDate)) throw new SettlementProblem('invalid-query', { detail: '지급일이 맞지 않습니다' });
      const seller = await this.d.store.findTossSeller(promoterId, pgStore);
      const sellerStatus = seller?.status ?? 'PENDING';
      const from = addDays(aroundDate, -KYC_NOTICE_WINDOW_DAYS);
      const to = addDays(aroundDate, KYC_NOTICE_WINDOW_DAYS);
      const amount = await this.d.store.sumScheduledTossPayouts(promoterId, from, to);
      return {
        promoterId,
        sellerStatus,
        from,
        to,
        amount,
        threshold: KYC_NOTICE_THRESHOLD,
        notice: sellerStatus === 'PARTIALLY_APPROVED' && amount >= KYC_NOTICE_THRESHOLD,
      };
    });
  }

  /** SCR-049 묶음 상세. 묶인 정산서(PREPARED면 그 지급일의 지금 확정 정산서 후보)·지급 건·같은 지급일의 HELD 정산서·그 상점 KYC 예고를 함께 준다. */
  async getPayoutBatchDetail(batchId: string): Promise<PayoutBatchDetail> {
    return guard(async () => {
      const batch = await this.d.store.findPayoutBatch(batchId);
      if (!batch) throw notFound();
      const [statements, payouts, holds] = await Promise.all([
        batch.status === 'PREPARED' ? this.d.store.listConfirmed(batch.pg, batch.pgStore, batch.payoutDate) : this.d.store.listStatementsByBatch(batchId),
        this.d.store.listPayouts(batchId),
        this.d.store.listHeldStatements(batch.pg, batch.pgStore, batch.payoutDate),
      ]);
      const promoterIds = [...new Set([...statements, ...holds].map((s) => s.promoterId))];
      const [names, kycNotices] = await Promise.all([
        this.d.store.promoterNames(promoterIds),
        Promise.all(promoterIds.map((id) => this.kycNotice(id, batch.payoutDate, batch.pgStore))),
      ]);
      return {
        batch: payoutBatchView(batch),
        statements: this.#opsViews(statements, names),
        payouts,
        holds: this.#opsViews(holds, names),
        kycNotices: kycNotices.map((k) => ({ ...k, promoterName: names.get(k.promoterId) ?? null })),
      };
    });
  }
}
