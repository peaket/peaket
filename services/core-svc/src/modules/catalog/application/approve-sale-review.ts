// 유스케이스: 판매 승인 실행(openapi POST /v1/ops/sale-reviews/{productionId}/approvals, 판매 승인 LCH-080).
// 공연 행 잠금 안에서 pending_revision의 규칙·회차 고침·더한 회차를 공개본으로 옮기고, 규모·결제사 칸을 정한다.
// 커밋 뒤 회차 판매 설정 사본을 쓴다. 사본 쓰기가 실패해도 승인은 남고, 정비 일 sale-config-publish가 다시 쓴다.
// 승인 쓰기 전에 payment 등록 읽기로 켜진 결제사의 지급대행 조건을 보고(모자라면 409 sale-review-payout-registration-incomplete·missing),
// 참이면 payment에 판매자 확인을 쓴 뒤 승인한다. 읽기·쓰기가 실패하면 503 payout-dependency-unavailable이고 승인하지 않는다(fail-closed, F-07-7 ADR-0370 결정 4).
// 판매자 확인은 같은 값이면 멱등이라, 그 뒤 승인 쓰기가 실패해 다시 승인해도 안전하다.
import { Inject, Injectable, Optional } from '@nestjs/common';
import { CLOCK, type Clock, PLATFORM_LOGGER, type PlatformLogger, ProblemError } from '@peaket/platform';
import { saleReviewApprovedEntry } from '../../notify/index.js';
import { approvedPgsOf, PG_DEFAULTS, type PgDefaults, type SaleApprovalInput, type ShowScale } from '../domain/sale-approval.js';
import { eligibleListKeys } from '../domain/event-sale-config.js';
import { CDN_INVALIDATION, type CdnInvalidation } from '../domain/media-ports.js';
import { missingPayoutConditions, PAYOUT_REGISTRATION, PAYOUT_REGISTRATION_UNWIRED, type PayoutRegistrationPort, type PayoutRegistrationView } from '../domain/payout-registration-port.js';
import { OPS_SALE_STORE, type SaleStore } from '../domain/sale-ports.js';
import type { SaleState } from '../domain/sale-ports.js';
import { OPS_CATALOG_STORE, type OpsCatalogStore } from '../domain/ops-catalog-ports.js';
import { assertGateZones, assertImagesNotTakenDown, assertOpensAhead } from '../domain/sale-review.js';
import { checkLinkage, linkageProblemOf } from '../domain/sale-review-linkage.js';
import { type PreparedLayout, PublishApprovedLayout } from './publish-approved-layout.js';
import { PublishSaleConfigs } from './publish-sale-configs.js';
import { HomeCacheInvalidator } from './home-cache.js';
import { refreshListTimes } from './sale-policy.js';
import { notFound, productionSuspended, saleReviewProblem } from './problems.js';

export interface ApproveSaleReviewInput {
  productionId: string;
  scales: { eventId: string; scale: ShowScale }[];
  placeId?: string;
  artists?: { name: string; artistId: string }[];
  accessibleSeatingCheck?: boolean;
}

@Injectable()
export class ApproveSaleReview {
  constructor(
    @Inject(OPS_SALE_STORE) private readonly store: SaleStore,
    private readonly publish: PublishSaleConfigs,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly layouts: PublishApprovedLayout,
    @Optional() @Inject(CDN_INVALIDATION) private readonly cdn?: Pick<CdnInvalidation, 'invalidate'>,
    @Optional() @Inject(PLATFORM_LOGGER) private readonly logger?: Pick<PlatformLogger, 'info' | 'warn'>,
    /** 없으면(직접 조립한 시험) 둘 다 꺼짐 */
    @Optional() @Inject(PAYOUT_REGISTRATION) private readonly payout: PayoutRegistrationPort = PAYOUT_REGISTRATION_UNWIRED,
    /** 없으면(직접 조립한 시험) 아티스트 존재·공연장 사용 가능 검사를 건너뛴다(이름·필수 검사는 그대로) */
    @Optional() @Inject(OPS_CATALOG_STORE) private readonly catalog?: OpsCatalogStore,
    /** 없으면(메모리 시험 조립) 결제사 칸을 쓰지 않고 채널 확인도 건너뛴다. 운영 조립은 늘 넘긴다 */
    @Optional() @Inject(PG_DEFAULTS) private readonly pgDefaults?: PgDefaults,
    /** 홈 피드 CDN·Next 캐시 무효화(HOT-305). 없으면(직접 조립한 시험) 건너뛴다 */
    @Optional() @Inject(HomeCacheInvalidator) private readonly homeCache?: HomeCacheInvalidator,
  ) {}

  /**
   * 승인을 적용한다. 차례: 소속(404) → 잠금 밖 연결 검사(422) → 지급대행·결제사 채널 조건(409·422·503) → 규모 잠금 → 공연 행 잠금 안에서
   * 상태 재확인(409)·지난 오픈(422)·입장 게이트 구역 누락(422)·내려간 포스터(422)·연결 재검사·수수료율 고정·회차 규모 누락(422)·명단 누락(422)·게시한 좌석맵(422·409·503, ADR-0610)·승인 쓰기 → 커밋 뒤 판매 설정 사본·CDN·홈 캐시.
   * 커밋 뒤의 사본·캐시 실패는 로그만 남기고 승인은 성공으로 둔다(정비 일과 TTL이 다시 맞춘다).
   */
  async run(q: ApproveSaleReviewInput): Promise<{ applied: true; events: number }> {
    const tenantId = await this.store.promoterOf(q.productionId);
    if (!tenantId) throw notFound();
    // 연결 검사는 지급대행 읽기보다 먼저다. 빠진 아티스트·공연장을 422로 알리고 payment를 부르지 않는다
    const before = await this.store.read(q.productionId, tenantId);
    if (!before) throw notFound();
    if (before.production.saleReview === 'SUBMITTED' || before.production.saleReview === 'REJECTED') {
      await this.checkLinks(before, q, true);
    }
    const registration = await this.checkPayout(before, tenantId);
    const input: SaleApprovalInput = {
      now: new Date(this.clock.now()),
      scales: q.scales,
      ...(q.placeId !== undefined ? { placeId: q.placeId } : {}),
      ...(q.artists !== undefined ? { artists: q.artists } : {}),
      ...(q.accessibleSeatingCheck !== undefined ? { accessibleSeatingCheck: q.accessibleSeatingCheck } : {}),
      ...(this.pgDefaults !== undefined ? { pgDefaults: this.pgDefaults } : {}),
    };
    const prepared = await this.layouts.prepare(before, await this.store.approvalLayout(q.productionId, tenantId));
    /** 트랜잭션이 커밋 문장까지 갔는가. 그 뒤의 실패는 커밋됐을 수 있어 공개 파일을 지우지 않는다 */
    let reachedCommit = false;
    const approve = () => this.store.withScaleChangeLock(tenantId, () =>
      this.store.withLockedProduction(q.productionId, tenantId, async (tx) => {
        const st = await tx.state();
        if (st.production.saleReview === 'SUSPENDED') throw productionSuspended();
        if (st.production.saleReview !== 'SUBMITTED' && st.production.saleReview !== 'REJECTED') {
          throw new ProblemError({ type: 'sale-review-not-submitted', status: 409, title: '판매 승인 대기 중인 공연이 아닙니다' });
        }
        this.assertOpens(st);
        // 잠그기 전에 본 뒤로 운영자가 회차의 결제사를 바꿨을 수 있다
        this.assertPgChannels(st, registration);
        // 요청 뒤에 좌석맵을 바꿨거나 이 검사가 생기기 전에 낸 요청도 여기서 막는다. 이미 승인된 공연의 판매는 그대로 이어진다(ADR-0554)
        try {
          assertGateZones(await tx.gateZoneGaps());
          assertImagesNotTakenDown(await tx.takenDownImageKinds());
        } catch (err) {
          throw saleReviewProblem(err);
        }
        // 잠금 뒤 다시 본다. 그 사이 파트너가 요청 이름·공연장을 바꿨으면 422로 멈춘다(존재 검사는 잠금 밖에서 이미 했다)
        const artistLinks = await this.checkLinks(st, q, false);
        // 같은 잠금·같은 트랜잭션에서 지금 계약 수수료율을 읽어 회차에 고정한다(ADR-0060·0320).
        // 계약이 없으면 비워 두고, payment-svc 회차 정산이 503으로 닫는 쪽을 유지한다(임의 10% 금지).
        const commissionRateBp = await tx.currentCommissionRateBp(tenantId);
        const withRate: SaleApprovalInput = { ...input, artistLinks, ...(commissionRateBp !== undefined ? { commissionRateBp } : {}) };
        const targets = new Set([...st.events.map((e) => e.eventId), ...st.addedEvents.map((e) => e.eventId)]);
        const given = new Set(q.scales.map((s) => s.eventId));
        if (given.size !== targets.size || [...targets].some((id) => !given.has(id))) {
          throw new ProblemError({ type: 'sale-review-scales-missing', status: 422, title: '모든 회차의 공연 규모를 정해 주세요' });
        }
        const rules = st.production.pendingRules ?? st.production.rules;
        const available = new Set(st.lists.map((l) => l.key));
        for (const e of targets) {
          for (const key of eligibleListKeys(rules, e)) {
            if (!available.has(key)) throw new ProblemError({ type: 'sale-review-list-missing', status: 422, title: '판매 정책이 쓰는 명단이 없습니다' });
          }
        }
        await this.layouts.apply(tx, st, prepared);
        const approved = await tx.approve(withRate);
        // 공개본의 규칙과 회차가 바뀌었다. 명단의 잠금·파기 시각을 같은 트랜잭션에서 다시 적고 사본을 새 판으로 넘긴다(ADR-0261 결정 7·9, ADR-0583)
        await refreshListTimes(tx, approved, approved.production.rules, input.now);
        await tx.notifyPartner(
          saleReviewApprovedEntry({ promoterId: tenantId, productionId: q.productionId, productionTitle: st.production.title ?? '', reapproval: st.production.saleApprovedAt !== null, decidedAt: input.now }),
        );
        reachedCommit = true;
        return approved;
      }),
    );
    let out: Awaited<ReturnType<typeof approve>>;
    try {
      out = await approve();
      if (out === 'not-found') throw notFound();
    } catch (err) {
      if (prepared && reachedCommit) this.logger?.warn({ event: 'seatmap_commit_unknown', productionId: q.productionId, version: prepared.version, files: prepared.rounds.length }, '판매 승인의 커밋 결과를 모른다(팬 파일을 남겼다)');
      else if (prepared) await this.#discard(q.productionId, tenantId, prepared);
      throw err;
    }
    if (prepared) await this.layouts.finish(prepared);
    try {
      // 첫 승인이면 풀 판매 중지 표시가 없다. 승인 이력이 있는 재승인만 오픈 전 회차의 남은 표시를 푼다(F-07-4, ADR-0123 결정 5)
      await this.publish.publishState(out, tenantId, { reopen: before.production.saleApprovedAt !== null });
    } catch (err) {
      // 승인은 커밋됐다. 사본은 정비 일이 다시 쓰므로 응답을 실패로 바꾸지 않는다(로그만 남긴다)
      this.logger?.warn({ event: 'sale_config_publish_failed', productionId: q.productionId, err: (err as Error).name }, '판매 승인 뒤 회차 판매 설정 사본을 쓰지 못했다(정비 일이 다시 쓴다)');
    }
    // 승인 커밋 뒤 공개 요약의 CDN 태그를 무효화한다(ADR-0200 결정 5). 실패는 로그만 남기고 승인은 성공이다
    try {
      const tags = [...new Set(out.events.flatMap((e) => [`event:${e.eventId.toLowerCase()}`, `production:${out.production.id.toLowerCase()}`]))];
      if (tags.length > 0) await this.cdn?.invalidate(tags);
    } catch (err) {
      this.logger?.warn({ event: 'cdn_invalidate_failed', productionId: q.productionId, err: (err as Error).name }, '판매 승인 뒤 CDN 태그를 무효화하지 못했다(승인은 그대로다)');
    }
    // 홈 피드는 별도 home 태그와 Next ISR 태그를 함께 비운다(HOT-305). HomeCacheInvalidator가 양쪽 실패를 삼킨다.
    await this.homeCache?.invalidate('SALE_APPROVED');
    this.logger?.info({ event: 'sale_review_approved', productionId: q.productionId, events: out.events.length }, '판매 승인을 적용했다');
    return { applied: true, events: out.events.length };
  }

  /** 승인하지 않은 판의 공개 파일을 치운다. 치우지 못해도 승인하지 않은 까닭을 그대로 답한다 */
  async #discard(productionId: string, tenantId: string, prepared: PreparedLayout): Promise<void> {
    try {
      await this.store.withScaleChangeLock(tenantId, async () => this.layouts.discard(prepared, await this.store.approvalLayout(productionId, tenantId)));
    } catch (err) {
      this.logger?.warn({ event: 'seatmap_file_leftover', productionId, version: prepared.version, count: prepared.rounds.length, err: (err as Error).name }, '승인하지 않은 판의 팬 좌석맵 파일을 치우지 못했다');
    }
  }

  /** 아직 공개되지 않은 오픈 시각이 지났으면 422. 지급대행 읽기와 잠금을 기다리는 사이 오픈 시각이 될 수 있어, 잠금 안에서 시계를 새로 읽는다 */
  private assertOpens(st: SaleState): void {
    try {
      assertOpensAhead(st, new Date(this.clock.now()));
    } catch (err) {
      throw saleReviewProblem(err);
    }
  }

  /** 아티스트·공연장 연결 검사. support가 참이면 존재·사용 가능도 본다(잠금 밖 1차). 도메인 오류는 ProblemError로 바꾼다 */
  private async checkLinks(st: SaleState, q: ApproveSaleReviewInput, withSupport: boolean): Promise<{ artistId: string; sortOrder: number }[]> {
    try {
      const support =
        withSupport && this.catalog
          ? await (async () => {
              const ids = q.artists?.map((a) => a.artistId) ?? [];
              const [existing, placeUsable] = await Promise.all([
                this.catalog!.existingArtistIds(ids),
                q.placeId === undefined ? Promise.resolve(true) : this.catalog!.placeUsable(q.placeId),
              ]);
              return { existingArtists: new Set(existing), placeUsable };
            })()
          : undefined;
      return checkLinkage(st, q, support);
    } catch (err) {
      const p = linkageProblemOf(err);
      if (p) throw new ProblemError(p);
      throw err;
    }
  }

  /** 회차마다 승인 뒤 쓸 결제사의 채널이 켜져 있어야 한다(R-T19, payment §2.2, ADR-0062 결정 33) */
  private assertPgChannels(st: SaleState, registration: PayoutRegistrationView): void {
    if (this.pgDefaults === undefined) return;
    const isOn = { TOSS: registration.tossEnabled, PORTONE: registration.portoneEnabled };
    if ([...approvedPgsOf(st, this.pgDefaults)].some((pg) => !isOn[pg])) {
      throw new ProblemError({ type: 'sale-review-pg-unavailable', status: 422, title: '기본 결제사 채널이 꺼져 있어 승인할 수 없습니다' });
    }
  }

  /** 지급대행 조건을 보고 판매자 확인을 쓴다. 실패면 던지고 승인 트랜잭션을 열지 않는다. 읽은 등록을 돌려준다 */
  private async checkPayout(st: SaleState, tenantId: string): Promise<PayoutRegistrationView> {
    const productionId = st.production.id;
    const unavailable = () => new ProblemError({ type: 'payout-dependency-unavailable', status: 503, title: '지급 서비스에 연결하지 못했습니다' });
    let view: PayoutRegistrationView;
    try {
      view = await this.payout.read(tenantId);
    } catch (err) {
      this.logger?.warn({ event: 'sale_review_payout_read_failed', productionId, err: err instanceof ProblemError ? err.slug : (err as Error).name }, '판매 승인 전에 지급대행 등록을 읽지 못해 승인하지 않았다');
      throw unavailable();
    }
    const missing = missingPayoutConditions(view);
    if (missing.length > 0) {
      throw new ProblemError({ type: 'sale-review-payout-registration-incomplete', status: 409, title: '지급대행 등록이 끝나지 않아 승인할 수 없습니다', extensions: { missing } });
    }
    this.assertPgChannels(st, view);
    const detail = await this.store.opsReviewDetail(productionId);
    if (!detail) throw notFound();
    // 승인 대기·반려 공연만 승인한다. 그 밖은 아래 잠금 안의 상태 검사가 409로 닫으므로 판매자 확인을 쓰지 않는다
    if (detail.status !== 'SUBMITTED' && detail.status !== 'REJECTED') return view;
    const representative = detail.seller?.representative;
    if (!detail.seller || !representative) {
      // 판매자 정보가 없으면 판매 승인 요청 전이다. 아래 상태 검사가 409로 닫는다
      this.logger?.warn({ event: 'sale_review_seller_missing', productionId }, '판매자 정보가 없어 판매자 확인을 payment에 쓰지 않았다');
      return view;
    }
    try {
      await this.payout.verifySeller(tenantId, { legalName: detail.seller.legalName, representative, verifiedAt: detail.verifiedAt ?? new Date(this.clock.now()) });
    } catch (err) {
      this.logger?.warn({ event: 'sale_review_seller_verify_failed', productionId, err: err instanceof ProblemError ? err.slug : (err as Error).name }, '판매자 확인을 payment에 쓰지 못해 승인하지 않았다');
      throw unavailable();
    }
    return view;
  }
}
