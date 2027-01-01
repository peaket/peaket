// 유스케이스: 파트너 판매 승인 요청·변경 취소(BAT-616 LCH-080, openapi POST/DELETE /v1/partner/productions/{productionId}/sale-review, ADR-0327).
// 공연 행 잠금 안에서 production을 SUBMITTED로 바꾼다. 판매자 정보는 비어 있던 칸만 채우고, 저장된 값과 다르면 변경 요청으로 만들어 관제 검토로 보낸다(ADR-0665). 같은 요청(같은 멱등 키)을 다시 보내면 같은 202다.
// 이미 심사 중인 공연에 온 다른 요청은 읽지 않고 버리는 대신 409 sale-review-already-submitted로 답한다(ADR-0616 결정 4).
// 변경 취소는 승인 이력이 있으면서 SUBMITTED·REJECTED일 때만 허용하고 마지막 승인 내용(APPROVED)으로 돌아간다.
// 포스터·상세 이미지가 없거나(422 sale-review-images-missing) 아직 공개되지 않은 오픈 시각이 지났으면(422 sale-review-open-passed) 받지 않는다.
// 기획사가 없거나(422 sale-review-producer-missing) 판매할 좌석맵이 없어도(422 sale-review-seatmap-missing) 받지 않는다(ADR-0696).
// 지급대행 등록을 부르기 전과 잠금 안에서 두 번 보고, 함께 걸리면 이미지, 기획사, 좌석맵, 오픈 시각, 입장 게이트 구역(422 sale-review-gate-zone-missing, ADR-0554) 차례로 알린다(ADR-0507 결정 3·4).
// 공연 상태를 바꾸기 전에 payment-svc 지급대행 등록을 부른다(F-07-7, settlement §3, ADR-0370 결정 1·3). 422·502·503은 그대로 파트너에게 주고
// 공연은 SUBMITTED가 되지 않는다. 계좌번호 원문은 이 요청 안에서 payment로만 넘기고 core의 저장 행·감사·로그·Outbox에 넣지 않는다.
import { createHash } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { CLOCK, type Clock, idempotentResultSuperseded, PLATFORM_LOGGER, type PlatformLogger, ProblemError, uuidv7 } from '@peaket/platform';
import { wheelchairSummaryOf } from '@peaket/validation/seatmap-checks';
import { OPS_SALE_STORE, SALE_STORE, type SaleStore } from '../domain/sale-ports.js';
import { SEATMAP_LAYOUT_STORE, type SeatmapLayoutStore } from '../domain/seatmap-ports.js';
import { SALE_SUSPENSION_PENDING, type SaleSuspensionPendingLookup } from '../domain/sale-suspension-port.js';
import type { RequestOnce } from '../domain/ports.js';
import type { AccessibleSeatingRecord, SaleReview } from '../domain/production.js';
import type { SellerRow } from '../domain/event-detail.js';
import { planSaleReviewSeller, type SaleReviewSeller, type SaleReviewSellerPlan } from '../domain/sale-review-seller.js';
import { PAYOUT_REGISTRATION, type PayoutRegistrationPort, payoutSellerOf } from '../domain/payout-registration-port.js';
import { payoutRegistrationOf } from './payout-registration-view.js';
import { assertGateZones, assertOpensAhead, assertProducer, assertSaleReviewImages, assertSellableLayout, decodeSaleReviewCursor, isSaleReviewFilterStatus, type OpsSaleReviewDetail, type OpsSaleReviewPage, type OpsSaleReviewQuery, type PartnerSaleReviewView, SaleReviewProblem, validateSaleReviewRequest } from '../domain/sale-review.js';
import { notFound, productionSuspended, saleReviewProblem } from './problems.js';
import { PublishApprovedLayout } from './publish-approved-layout.js';

export interface RequestSaleReviewInput {
  productionId: string;
  tenantId: string;
  body: Parameters<typeof validateSaleReviewRequest>[0];
  once: RequestOnce;
}

/** 요청의 지문. 계좌번호는 넣지 않는다: 자릿수가 적어 지문만 보고도 되찾을 수 있고, core에는 계좌번호를 남기지 않는다(ADR-0370 결정 1, ADR-0616 결정 2) */
function requestFingerprintOf(q: RequestSaleReviewInput): Uint8Array {
  const { seller, payoutAccount, accessibleSeating } = q.body;
  const content = [q.productionId, seller, payoutAccount ? { bankCode: payoutAccount.bankCode, holderName: payoutAccount.holderName } : null, accessibleSeating];
  return new Uint8Array(createHash('sha256').update(JSON.stringify(content)).digest());
}

const alreadySubmitted = () => new ProblemError({ type: 'sale-review-already-submitted', status: 409, title: '이미 심사 중이라 이번에 보낸 내용은 반영되지 않았습니다' });
const notCancellable = () => new ProblemError({ type: 'sale-review-not-cancellable', status: 409, title: '거둘 판매 승인 변경 요청이 없습니다' });

@Injectable()
export class RequestSaleReview {
  constructor(
    @Inject(SALE_STORE) private readonly store: SaleStore,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(PAYOUT_REGISTRATION) private readonly payout: PayoutRegistrationPort,
    @Optional() @Inject(SEATMAP_LAYOUT_STORE) private readonly layouts?: SeatmapLayoutStore,
    @Optional() @Inject(PLATFORM_LOGGER) private readonly logger?: Pick<PlatformLogger, 'info'>,
    /** 없으면(직접 조립한 시험) 버린 대기 좌석맵의 파일을 지우지 않는다 */
    @Optional() private readonly approvedLayouts?: PublishApprovedLayout,
  ) {}

  /** 잠금 밖·안에서 같은 차례로 보는 요청 가능 검사 */
  private static check(st: { production: { saleReview: string; hasPlace?: boolean }; events: { status: string }[] }): void {
    if (st.production.saleReview === 'SUSPENDED') throw productionSuspended();
    if (st.production.saleReview === 'SUBMITTED') throw alreadySubmitted();
    if (!st.production.hasPlace) throw new SaleReviewProblem('sale-review-request-invalid', 422, '등록 공연장이나 새 공연장 요청이 필요합니다');
    if (!st.events.some((e) => e.status !== 'CANCELLED')) throw new SaleReviewProblem('sale-review-request-invalid', 422, '판매 승인을 요청하려면 회차가 하나 이상 필요합니다');
  }

  /** 저장된 판매자 정보에 무엇을 채우고 무엇을 검토로 보낼지. 공연에는 판매자 행이 늘 있다(외래키) */
  private static sellerPlan(stored: SaleReviewSeller | undefined, q: RequestSaleReviewInput): SaleReviewSellerPlan {
    if (!stored) throw notFound();
    return planSaleReviewSeller(stored, q.body.seller);
  }

  /** 앞에서 접수한 같은 요청의 답. 그 뒤 승인·반려·취소됐으면 아직 심사 중인 것처럼 답하지 않는다 */
  private static firstAnswer(saleReview: SaleReview): { status: 'SUBMITTED' } {
    if (saleReview !== 'SUBMITTED') throw idempotentResultSuperseded();
    return { status: 'SUBMITTED' };
  }

  /**
   * 파트너 확인과 서버가 저장된 좌석맵으로 다시 센 휠체어석 값(FR-023, LCH-090, d5 §6.5).
   * 좌석맵이 없거나 읽지 못하면 수는 비우고 확인·부족 이유만 남긴다. 이 실패가 판매 승인 요청을 막지는 않는다.
   */
  private async seating(q: RequestSaleReviewInput): Promise<AccessibleSeatingRecord> {
    const body = q.body.accessibleSeating;
    const base = {
      confirmed: body.confirmed,
      ...(body.shortfallReason !== undefined ? { shortfallReason: body.shortfallReason } : {}),
      ...(body.note !== undefined ? { note: body.note } : {}),
      totalSeats: null,
      wheelchairSeats: null,
      requiredSeats: null,
      locationCheckSeats: null,
      onlineWheelchairSeats: null,
    } satisfies AccessibleSeatingRecord;
    try {
      const current = await this.layouts?.current(q.productionId, q.tenantId);
      if (!current || current === 'not-found') return base;
      return { ...base, ...wheelchairSummaryOf(current.doc.sections) };
    } catch (err) {
      this.logger?.info({ event: 'sale_review_seating_unread', productionId: q.productionId, err: (err as Error).name }, '휠체어석을 좌석맵으로 다시 세지 못해 확인만 저장한다');
      return base;
    }
  }

  /** 지급대행 등록(payment). 포트원 플랫폼이 꺼져 있으면 payment가 모양만 보고 holderChecked false를 답한다 */
  private async register(q: RequestSaleReviewInput, seller: SellerRow): Promise<void> {
    const { payoutAccount } = q.body;
    if (!payoutAccount) {
      if ((await this.payout.read(q.tenantId)).complete) return;
      throw new SaleReviewProblem('payout-account-required', 422, '정산 계좌를 입력해 주세요');
    }
    const company = payoutSellerOf(seller);
    // 요청에는 신고번호 말고 모든 칸이 있고 빈칸은 그 값으로 채웠다. 그래도 비었으면 저장된 옛 값이 잘못된 것이다
    if (!company) throw new SaleReviewProblem('sale-review-request-invalid', 422, '판매자 정보의 사업자등록번호·이메일·전화번호를 확인해 주세요');
    const { bankCode, accountNumber, holderName } = payoutAccount;
    await this.payout.register({ promoterId: q.tenantId, ...company, account: { bankCode, accountNumber: accountNumber.replaceAll(/\D/g, ''), holderName } });
  }

  /** 요청(202). DRAFT·REJECTED·APPROVED에서 SUBMITTED로 간다. 같은 요청을 다시 받으면 같은 답이고, 심사 중에 온 다른 요청은 409다 */
  async request(q: RequestSaleReviewInput): Promise<{ status: 'SUBMITTED' }> {
    try {
      validateSaleReviewRequest(q.body);
      const once = { ...q.once, requestHash: requestFingerprintOf(q) };
      // 잠금 밖에서 먼저 보고(없는 공연·판매 중지·이미 요청함은 등록을 부르지 않는다), 등록이 끝난 뒤 잠금 안에서 다시 본다
      const before = await this.store.read(q.productionId, q.tenantId);
      if (!before) throw notFound();
      if (await this.store.wasSent(once, q.tenantId)) {
        // before를 읽은 뒤 앞 요청이 접수를 마쳤을 수 있어 상태를 다시 읽는다. before로 답하면 방금 접수된 요청을 지난 답이라고 한다
        const now = await this.store.read(q.productionId, q.tenantId);
        if (!now) throw notFound();
        return RequestSaleReview.firstAnswer(now.production.saleReview);
      }
      RequestSaleReview.check(before);
      assertSaleReviewImages(await this.store.imageKinds(q.productionId, q.tenantId));
      assertProducer(before);
      assertSellableLayout(await this.store.approvalLayout(q.productionId, q.tenantId));
      assertOpensAhead(before, new Date(this.clock.now()));
      assertGateZones(await this.store.gateZoneGaps(q.productionId, q.tenantId));
      const { effective } = RequestSaleReview.sellerPlan(await this.store.reviewSeller(q.tenantId), q);
      const accessible = await this.seating(q);
      await this.register(q, effective);
      let sellerChangeFields: string[] = [];
      const out = await this.store.withLockedProduction(q.productionId, q.tenantId, async (tx) => {
        const st = await tx.state();
        return tx.once<{ status: 'SUBMITTED' }>(once, {
          execute: async () => {
            RequestSaleReview.check(st);
            // 등록을 기다리는 사이 이미지가 지워지거나 오픈 시각이 될 수 있다. 시계도 여기서 다시 읽는다
            assertSaleReviewImages(await tx.imageKinds());
            assertProducer(st);
            assertSellableLayout(await tx.approvalLayout());
            const now = new Date(this.clock.now());
            assertOpensAhead(st, now);
            assertGateZones(await tx.gateZoneGaps());
            const { fill, change } = RequestSaleReview.sellerPlan(await tx.reviewSeller(), q);
            await tx.requestReview({ fill, sellerChange: change && { requestId: uuidv7(this.clock), stored: change }, accessible, now });
            if (change) sellerChangeFields = change.items.map((item) => item.field);
            return { resultRef: q.productionId, value: { status: 'SUBMITTED' } };
          },
          replay: async () => RequestSaleReview.firstAnswer(st.production.saleReview),
        });
      });
      if (out === 'not-found') throw notFound();
      this.logger?.info({ event: 'sale_review_requested', productionId: q.productionId, sellerChangeFields }, '파트너가 판매 승인을 요청했다');
      return out;
    } catch (err) {
      throw saleReviewProblem(err);
    }
  }

  /** 변경 취소(204). 승인 이력이 있고 SUBMITTED·REJECTED일 때만이다(B4) */
  async cancel(q: { productionId: string; tenantId: string }): Promise<void> {
    const out = await this.store.withLockedProduction(q.productionId, q.tenantId, async (tx) => {
      const st = await tx.state();
      if (st.production.saleApprovedAt === null) throw notCancellable();
      if (st.production.saleReview !== 'SUBMITTED' && st.production.saleReview !== 'REJECTED') throw notCancellable();
      const pending = (await tx.approvalLayout())?.pending;
      await tx.cancelReview();
      return { st, dropped: pending?.staged ? pending.version : undefined };
    });
    if (out === 'not-found') throw notFound();
    if (out.dropped !== undefined) await this.approvedLayouts?.removeStaged(out.st, out.dropped);
    this.logger?.info({ event: 'sale_review_withdrawn', productionId: q.productionId }, '파트너가 판매 승인 변경 요청을 거뒀다');
  }

  /** 파트너 판매 승인 현황(얇은 읽기). 없거나 남의 공연이면 404 */
  async status(q: { productionId: string; tenantId: string }): Promise<PartnerSaleReviewView> {
    const found = await this.store.partnerReview(q.productionId, q.tenantId);
    if (!found) throw notFound();
    return found;
  }
}

/** 관제 목록·상세(BAT-616). 목록 기본은 SUBMITTED이고 상태·커서·limit을 그대로 저장소에 넘긴다 */
@Injectable()
export class OpsSaleReviews {
  constructor(
    @Inject(OPS_SALE_STORE) private readonly store: SaleStore,
    @Inject(PAYOUT_REGISTRATION) private readonly payout: PayoutRegistrationPort,
    @Optional() @Inject(PLATFORM_LOGGER) private readonly logger?: Pick<PlatformLogger, 'warn'>,
    @Optional() @Inject(SALE_SUSPENSION_PENDING) private readonly suspensions?: SaleSuspensionPendingLookup,
  ) {}

  /**
   * ops 명령 기록에서 SALE_STOP·SALE_RESUME가 승인 대기인 회차를 읽는다(F-07-4, ADR-0123).
   * 읽지 못하면 빈 집합(표시 false)과 경고 로그로 닫는다: 표시 하나 때문에 목록·상세를 503으로 막지 않는다.
   */
  async #pendingOf(eventIds: readonly string[]): Promise<ReadonlySet<string>> {
    if (!this.suspensions || eventIds.length === 0) return new Set();
    try {
      return new Set((await this.suspensions.pending(eventIds)).map((id) => id.toLowerCase()));
    } catch (err) {
      this.logger?.warn({ event: 'sale_suspension_pending_unread', count: eventIds.length, err: (err as Error).name }, '판매 중지·재개 승인 대기를 읽지 못해 false로 닫는다');
      return new Set();
    }
  }

  /** statuses는 쿼리 스키마가 쉼표 목록을 나눠 넘긴다. 저장소에 닿기 전에 상태 이름과 커서 모양을 다시 본다(직접 부르는 길도 있다) */
  async list(q: { statuses?: readonly string[] | undefined; promoterId?: string | undefined; cursor?: string | undefined; limit?: number | undefined }): Promise<OpsSaleReviewPage> {
    const asked = q.statuses !== undefined && q.statuses.length > 0 ? q.statuses : ['SUBMITTED'];
    const statuses: OpsSaleReviewQuery['statuses'] = [];
    for (const s of asked) {
      if (!isSaleReviewFilterStatus(s)) throw new ProblemError({ type: 'invalid-query', status: 400, title: '목록 조건이 올바르지 않습니다', detail: '모르는 판매 승인 상태입니다' });
      statuses.push(s);
    }
    const limit = q.limit ?? 20;
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new ProblemError({ type: 'invalid-query', status: 400, title: '목록 조건이 올바르지 않습니다', detail: 'limit은 1~100 사이 정수여야 합니다' });
    if (q.cursor !== undefined && decodeSaleReviewCursor(q.cursor) === undefined) throw new ProblemError({ type: 'invalid-query', status: 400, title: '목록 조건이 올바르지 않습니다', detail: '커서가 올바르지 않습니다' });
    const page = await this.store.opsReviews({ statuses, ...(q.promoterId !== undefined ? { promoterId: q.promoterId } : {}), ...(q.cursor !== undefined ? { cursor: q.cursor } : {}), limit });
    // 회차 ID를 페이지 전체에서 한 번에 묻고(ops 호출 1회), 내부 값 eventIds는 응답 전에 지운다
    const pending = await this.#pendingOf(page.items.flatMap((x) => x.eventIds ?? []));
    const items = page.items.map(({ eventIds, ...item }) => ({
      ...item,
      suspensionApprovalPending: (eventIds ?? []).some((id) => pending.has(id.toLowerCase())),
    }));
    return { items, nextCursor: page.nextCursor };
  }

  async detail(productionId: string, role?: string): Promise<OpsSaleReviewDetail & Awaited<ReturnType<typeof payoutRegistrationOf>>> {
    const found = await this.store.opsReviewDetail(productionId);
    if (!found) throw notFound();
    const pending = await this.#pendingOf(found.events.map((e) => e.eventId));
    return { ...found, suspensionApprovalPending: pending.size > 0, ...(await payoutRegistrationOf(this.payout, found.promoterId, role, this.logger)) };
  }
}
