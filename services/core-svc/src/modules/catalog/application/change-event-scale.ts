// 유스케이스: 판매 승인 뒤 회차 규모 올리기(openapi POST /v1/ops/events/{eventId}/scale-changes, ADR-0078 결정 1).
// 간격 예외는 commander의 재인증을 잠금 전에 먼저 본다. 그다음 공연 행 잠금 안에서 판매 승인·T-30분·올리기 방향·대형 간격을 다시 보고, 규모와 판을 쓴다.
import { Inject, Injectable, Optional } from '@nestjs/common';
import { CLOCK, type Clock, ProblemError, uuidv7 } from '@peaket/platform';
import { checkScaleChange, LARGE_INTERVAL_MS } from '../domain/scale-change.js';
import { OPS_SALE_STORE, type SaleStore } from '../domain/sale-ports.js';
import { SCALE_CHANGE_REAUTH, type ScaleChangeReauth } from '../domain/scale-change-reauth.js';
import { notFound } from './problems.js';
import { ScaleChangeAudits } from './scale-change-audits.js';

export interface ScaleChangeInput {
  eventId: string;
  scale: 'LARGE' | 'MEDIUM';
  reason: string;
  intervalException: boolean;
  role: string | undefined;
  accountId: string;
  sessionId: string;
  /** X-Reauth-Token. 간격 예외일 때만 본다 */
  reauthToken: string | undefined;
}

@Injectable()
export class ChangeEventScale {
  constructor(
    @Inject(OPS_SALE_STORE) private readonly sales: SaleStore,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(SCALE_CHANGE_REAUTH) private readonly reauth: ScaleChangeReauth,
    @Optional() private readonly audits?: ScaleChangeAudits,
  ) {}

  async run(input: ScaleChangeInput): Promise<{ applied: true }> {
    const id = input.eventId.toLowerCase();
    const owner = await this.sales.eventOwner(id);
    if (!owner) throw notFound();
    // 공개키 묶음 읽기가 잠금을 붙들지 않게 잠금 전에 한 번만 본다. commander가 아니면 아래 규칙이 commander-required로 막는다
    if (input.intervalException && input.role === 'commander') await this.#requireReauth(input);
    const now = new Date(this.clock.now());
    const out = await this.sales.withScaleChangeLock(owner.tenantId, () =>
      this.sales.withLockedProduction(owner.productionId, owner.tenantId, async (tx) => {
        const state = await tx.state();
        const event = state.events.find((e) => e.eventId === id);
        if (!event) throw notFound();
        const otherLargeOpenAt = await tx.largeOpenTimes(new Date(event.openAt.getTime() - LARGE_INTERVAL_MS), new Date(event.openAt.getTime() + LARGE_INTERVAL_MS), owner.productionId);
        const check = checkScaleChange({
          saleReview: state.production.saleReview,
          currentScale: event.scale,
          openAt: event.openAt,
          now,
          newScale: input.scale,
          intervalException: input.intervalException,
          role: input.role,
          otherLargeOpenAt,
        });
        if (!check.ok) throw new ProblemError(check.problem);
        await tx.setEventScale(event.eventId, input.scale, event.version + 1);
        await tx.recordScaleChange({
          id: uuidv7(this.clock),
          eventId: event.eventId,
          promoterId: owner.tenantId,
          fromScale: event.scale ?? null,
          toScale: input.scale,
          reason: input.reason,
          intervalException: input.intervalException,
          changedBy: input.accountId,
          changedByRole: input.role === 'commander' ? 'commander' : 'operator',
          changedAt: now,
        });
        return { applied: true as const };
      }),
    );
    if (out === 'not-found') throw notFound();
    // 커밋된 뒤 관제 감사 기록으로 보낸다. 보내지 못해도 규모는 그대로이고 relay의 고리가 다시 보낸다
    await this.audits?.tick(1);
    return out;
  }

  /** 거절은 403 reauth-required, 확인하지 못하면 503 reauth-unavailable이다. 어느 쪽이든 규모는 그대로다 */
  async #requireReauth(input: ScaleChangeInput): Promise<void> {
    let passed: boolean;
    try {
      passed = await this.reauth.verify(input.reauthToken, { accountId: input.accountId, sessionId: input.sessionId });
    } catch (cause) {
      throw new ProblemError({ type: 'reauth-unavailable', status: 503, title: '재인증 검증기를 쓸 수 없습니다', retryAfterSeconds: 5, cause });
    }
    if (!passed) throw new ProblemError({ type: 'reauth-required', status: 403, title: '다시 인증해 주세요' });
  }
}
