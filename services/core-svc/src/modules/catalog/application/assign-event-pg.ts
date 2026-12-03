// 유스케이스: 운영 명령 12(PG_ASSIGN)가 회차 결제사 지정 정본을 고친다(F-07-4, ADR-0349 결정 5, payment §2.2).
// ops-svc만 부르는 내부 경로다. 모르는 회차는 404, 모르는 결제사 값·기본과 같은 대체는 422로 닫고,
// 성공하면 회차·공연·바꾼 값을 감사 로그 한 줄로 남긴다(관리 계정 ID는 싣지 않는다).
import { Inject, Injectable, Optional } from '@nestjs/common';
import { CLOCK, type Clock, PLATFORM_LOGGER, type PlatformLogger, ProblemError } from '@peaket/platform';
import { notFound } from './problems.js';
import { EVENT_PG_ASSIGNMENT_STORE, eventPgNameOf, type EventPgAssignmentStore, type EventPgName } from '../domain/event-pg-assignment.js';

export interface AssignEventPgInput {
  readonly eventId: string;
  readonly primary: string;
  readonly fallback?: string;
  /** 운영 명령 ID(감사 로그의 추적 값). 없어도 된다 */
  readonly commandId?: string;
}

export interface AssignEventPgResult {
  readonly eventId: string;
  readonly primary: EventPgName;
  readonly fallback: EventPgName | null;
}

// payment-svc 지정 쓰기(internal-pg-assignments)와 같은 뜻이라 목록의 이름 하나를 쓴다(PRF-192). detail은 틀린 칸(primary·fallback)
const invalidPg = (detail: string): ProblemError =>
  new ProblemError({ type: 'pg-assignment-invalid', status: 422, title: '결제사 지정 입력이 올바르지 않습니다', detail });

@Injectable()
export class AssignEventPg {
  constructor(
    @Inject(EVENT_PG_ASSIGNMENT_STORE) private readonly store: EventPgAssignmentStore,
    @Inject(CLOCK) private readonly clock: Clock,
    @Optional() @Inject(PLATFORM_LOGGER) private readonly logger?: Pick<PlatformLogger, 'info' | 'warn'>,
  ) {}

  async run(q: AssignEventPgInput): Promise<AssignEventPgResult> {
    const primary = eventPgNameOf(q.primary);
    if (!primary) throw invalidPg('primary');
    const fallback = q.fallback === undefined ? undefined : eventPgNameOf(q.fallback);
    if (q.fallback !== undefined && (!fallback || fallback === primary)) throw invalidPg('fallback');
    const applied = await this.store.assign(
      {
        eventId: q.eventId,
        primary,
        ...(fallback !== undefined ? { fallback } : {}),
        ...(q.commandId !== undefined ? { commandId: q.commandId } : {}),
      },
      new Date(this.clock.now()),
    );
    if (!applied) throw notFound();
    this.logger?.info(
      {
        event: 'event_pg_assignment_updated',
        eventId: q.eventId,
        productionId: applied.productionId,
        primary: applied.primary,
        fallback: applied.fallback,
        ...(q.commandId !== undefined ? { commandId: q.commandId } : {}),
      },
      '운영 명령 12로 회차 결제사 지정을 바꿨다',
    );
    return { eventId: q.eventId, primary: applied.primary, fallback: applied.fallback };
  }
}
