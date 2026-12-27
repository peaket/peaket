// 유스케이스 층: 판매 승인이 좌석맵을 공개 판으로 정하는 부분(ADR-0610 결정 3~5, ADR-0260 결정 6·7·9).
// 차례: 잠금 밖에서 대기 판의 팬 파일을 회차마다 공개 위치에 쓴다(prepare) → 승인 트랜잭션이 같은 판인지 다시 보고 행으로 옮긴다(apply)
// → 커밋 뒤 준비 위치를 지운다(finish). 승인하지 않게 되면 공개 위치에 쓴 파일을 지운다(discard).
import { Inject, Injectable, Optional } from '@nestjs/common';
import { CLOCK, type Clock, deadlineExceeded, PLATFORM_LOGGER, type PlatformLogger, requestContext } from '@peaket/platform';
import type { ApprovalLayout, SaleState, SaleTx } from '../domain/sale-ports.js';
import { SaleReviewProblem } from '../domain/sale-review.js';
import { fanFile, fanFileBytes, fanFileKey, focusToSave, geometryChanges, geometryLocked, type LayoutDoc, publishBudget, PUBLISH_RETRY_AFTER_S, ROUNDS_CHANGED_RETRY_AFTER_S, sameTiers } from '../domain/seatmap-layout.js';
import { FanFilePublisher, PublishFailed } from './fan-file-publisher.js';
import { featureOff, saleReviewProblem, saleSettingLocked, seatmapGeometryLocked, seatmapPublishUnavailable } from './problems.js';

/** 오픈까지 이만큼 남지 않았으면 도형 변경을 승인하지 않는다 [가정]. 판을 읽는 파드들이 오픈 전에 같은 판이 되는 여유다 */
export const LAYOUT_SETTLE_MS = 5 * 60_000;

/** 공개 위치에 미리 쓴 대기 판 */
export interface PreparedLayout {
  productionId: string;
  version: number;
  rounds: string[];
}

const roundIds = (st: SaleState): string[] => [...st.events.map((e) => e.eventId), ...st.addedEvents.map((e) => e.eventId)];

/** 게시할 수 있는 좌석맵이 없으면 422. 이대로 승인하면 구매 서버가 좌석을 팔지 못한다 */
function assertSellable(layout: ApprovalLayout | undefined): asserts layout is ApprovalLayout {
  const ok = layout?.pending ? layout.pending.staged : layout !== undefined && layout.publishedVersion !== null;
  if (!ok) throw saleReviewProblem(new SaleReviewProblem('sale-review-seatmap-missing', 422, '판매할 좌석이 있는 좌석맵이 필요합니다'));
}

@Injectable()
export class PublishApprovedLayout {
  constructor(
    private readonly publisher: FanFilePublisher,
    @Inject(CLOCK) private readonly clock: Clock,
    @Optional() @Inject(PLATFORM_LOGGER) private readonly logger?: Pick<PlatformLogger, 'info' | 'warn'>,
  ) {}

  /** 대기 판이 있으면 그 팬 파일을 공개 위치에 쓴다. 대기 판이 없거나 승인할 수 없는 판이면 아무것도 쓰지 않는다(apply가 까닭을 답한다) */
  async prepare(st: SaleState, layout: ApprovalLayout | undefined): Promise<PreparedLayout | undefined> {
    const pending = layout?.pending;
    const file = pending?.staged ? fanFile(pending.doc, pending.version) : undefined;
    if (!pending || !file) return undefined;
    const prepared: PreparedLayout = { productionId: st.production.id, version: pending.version, rounds: roundIds(st) };
    const budgetMs = publishBudget(requestContext()?.deadline.remainingMs() ?? Number.POSITIVE_INFINITY);
    if (budgetMs === undefined) throw deadlineExceeded();
    try {
      await this.publisher.publish(keysOf(prepared, 'public'), fanFileBytes(file), { budgetMs, onLeftover: (count) => this.#leftover(prepared, count) });
    } catch (e) {
      if (!(e instanceof PublishFailed)) throw e;
      this.logger?.warn({ event: 'seatmap_publish_failed', productionId: prepared.productionId, version: prepared.version, failed: e.failed, reason: e.reason, rounds: prepared.rounds.length }, '좌석맵 팬 파일을 공개 위치에 쓰지 못해 승인하지 않았다');
      throw e.reason === 'off' ? featureOff() : seatmapPublishUnavailable(PUBLISH_RETRY_AFTER_S);
    }
    return prepared;
  }

  /** 승인 트랜잭션 안(공연 행 잠금)에서 부른다. 게시한 판인지, 미리 쓴 판과 회차가 그대로인지, 오픈이 가까운지 보고 대기 판을 행으로 옮긴다 */
  async apply(tx: SaleTx, st: SaleState, prepared: PreparedLayout | undefined): Promise<void> {
    const layout = await tx.approvalLayout();
    assertSellable(layout);
    const { pending } = layout;
    const covered = new Set(prepared?.rounds);
    if (pending?.version !== prepared?.version || (pending && roundIds(st).some((id) => !covered.has(id)))) {
      // 파트너가 그 사이 좌석맵을 다시 저장했거나 회차를 더했다. 운영자가 본 내용이 아니므로 승인하지 않는다
      throw seatmapPublishUnavailable(ROUNDS_CHANGED_RETRY_AFTER_S);
    }
    if (pending) await tx.publishPendingLayout(await this.#lockedDoc(tx, st, pending.doc), pending.version);
  }

  /** 커밋한 뒤: 준비 위치를 지운다. 실패는 기록만 한다 */
  async finish(prepared: PreparedLayout): Promise<void> {
    const left = await this.publisher.remove(keysOf(prepared, 'staging'));
    if (left > 0) this.#leftover(prepared, left);
    this.logger?.info({ event: 'seatmap_pending_published', productionId: prepared.productionId, version: prepared.version, rounds: prepared.rounds.length }, '재승인한 좌석맵을 공개 판으로 옮겼다');
  }

  /**
   * 승인하지 않게 됐다: 공개 위치에 쓴 파일을 지운다. 같은 판을 다른 운영자의 승인이 먼저 공개했으면 그 파일이라 지우지 않는다.
   * now는 승인끼리 한 줄로 서는 잠금 안에서 읽은 값이어야 한다(읽은 뒤 지우기 전에 다른 승인이 커밋하지 않게)
   */
  async discard(prepared: PreparedLayout, now: ApprovalLayout | undefined): Promise<void> {
    if (now?.publishedVersion === prepared.version) return;
    const left = await this.publisher.remove(keysOf(prepared, 'public'));
    if (left > 0) this.#leftover(prepared, left);
  }

  /** 변경 취소 뒤: 버린 대기 판의 준비 위치 파일을 지운다 */
  async removeStaged(st: SaleState, version: number): Promise<void> {
    const dropped: PreparedLayout = { productionId: st.production.id, version, rounds: roundIds(st) };
    const left = await this.publisher.remove(keysOf(dropped, 'staging'));
    if (left > 0) this.#leftover(dropped, left);
  }

  /** 오픈이 가깝거나 지났으면 도형·좌석·가격 등급이 바뀐 판을 막고(409), 자동 배정 기준점은 승인된 판의 것을 이어 쓴다(ADR-0608 결정 4) */
  async #lockedDoc(tx: SaleTx, st: SaleState, doc: LayoutDoc): Promise<LayoutDoc> {
    // 이번 승인이 오픈 시각도 옮기면 옮기기 전과 뒤 가운데 이른 쪽으로 본다
    const rounds = st.events.map((e) => {
      const next = st.eventChanges[e.eventId]?.openAt;
      return { eventId: e.eventId, cancelled: e.status === 'CANCELLED', openAt: next && next < e.openAt ? next : e.openAt };
    });
    const now = new Date(this.clock.now() + LAYOUT_SETTLE_MS);
    if (!geometryLocked({ saleApprovedAt: st.production.saleApprovedAt, rounds, now })) return doc;
    const approved = await tx.approvedLayout();
    if (!approved) return doc;
    const changes = geometryChanges(approved, doc);
    if (changes.length > 0) {
      this.logger?.warn({ kind: 'security', event: 'seatmap_locked_attempt', productionId: st.production.id, tenantId: st.production.promoterId, changes, action: 'approve' }, '오픈이 가깝거나 지난 배치본의 변경을 승인하려 했다');
      throw seatmapGeometryLocked();
    }
    if (!sameTiers(approved.priceTiers, doc.priceTiers)) throw saleSettingLocked();
    const { autoAssignFocus: _sent, ...rest } = doc;
    const focus = focusToSave(undefined, doc, approved);
    return focus ? { ...rest, autoAssignFocus: focus } : rest;
  }

  #leftover(p: PreparedLayout, count: number): void {
    this.logger?.warn({ event: 'seatmap_file_leftover', productionId: p.productionId, version: p.version, count }, '지우지 못한 팬 좌석맵 파일이 남았다');
  }
}

const keysOf = (p: PreparedLayout, where: 'public' | 'staging'): string[] => p.rounds.map((id) => fanFileKey(id, p.version, where));
