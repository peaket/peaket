// 파트너 홈 할 일 카드의 원천 셋을 함께 부르고 칸마다 실패를 null로 접는다(F-07-12-todo, ADR-0506 결정 1~4).
// - 세 원천(payment·identity·ticket)은 함께(병렬로) 부른다. 원천마다 상한 PARTNER_TODO_SOURCE_LIMIT_MS [가정 1초]을 전역 setTimeout으로 잰다.
// - 실패(거부)·모르는 답은 error, 상한을 넘으면 timeout이고 그 칸만 null이다. 응답은 늘 200이다(AC-05·AC-06).
// - 이상 표시는 그 테넌트의 대상 회차 목록으로만 센다. 0개면 부르지 않고 0, 상한을 넘으면 부르지 않고 null·too_many_events다(AC-10).
// - 지표 partner_todo_source_total{source,result}(계획 §3.2 운영 확인). 원천 값·파트너 ID는 로그·지표에 싣지 않는다.
import { Counter, type Registry } from '@peaket/platform';
import {
  isTodoCount,
  PARTNER_TODO_EVENT_IDS_MAX,
  PARTNER_TODO_SOURCE_LIMIT_MS,
  type PartnerTodoSource,
  type PartnerTodoSourceResult,
  type PartnerTodoSources,
} from '../domain/partner-todo-sources.js';

export class PartnerTodoMetrics {
  readonly #sources = new Counter({
    name: 'partner_todo_source_total',
    help: '파트너 홈 할 일 카드 원천 호출 결과(source: payment·identity·ticket, result: ok·error·timeout·too_many_events). ok 밖이면 그 칸이 null이다',
    labelNames: ['source', 'result'] as const,
    registers: [],
  });

  register(registry: Registry): this {
    registry.registerMetric(this.#sources);
    return this;
  }

  count(source: PartnerTodoSource, result: PartnerTodoSourceResult): void {
    this.#sources.inc({ source, result });
  }
}

/** 원천 셋이 채우는 칸(PartnerTodoSummary의 세 칸, null은 '확인할 수 없음') */
export interface PartnerTodoSourceFields {
  settlementDisputeDueCount: number | null;
  settlementDisputeEarliestDueAt: Date | null;
  openGateFlagCount: number | null;
  pendingStaffInvitationCount: number | null;
}

type Outcome<T> = { result: 'ok'; value: T } | { result: 'error' | 'timeout' };

/** 원천 한 번을 상한 안에서 기다리고, 값이 쓸 만한지 본다. 전역 setTimeout·clearTimeout으로 잰다(계획 §7.1) */
function settle<T>(call: () => Promise<T>, accept: (v: T) => boolean, limitMs: number): Promise<Outcome<T>> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ result: 'timeout' }), limitMs);
    let started: Promise<T>;
    try {
      started = call();
    } catch {
      started = Promise.reject(new Error('원천 호출이 바로 실패했다'));
    }
    started.then(
      (value) => {
        clearTimeout(timer);
        resolve(accept(value) ? { result: 'ok', value } : { result: 'error' });
      },
      () => {
        clearTimeout(timer);
        resolve({ result: 'error' });
      },
    );
  });
}

/** 정산 답: 개수가 0 이상 정수이고, 1건 이상이면 기한이 있고 0건이면 기한이 없다 */
const acceptSettlement = (v: { dueCount: number; earliestDueAt: Date | null }): boolean =>
  typeof v === 'object' &&
  v !== null &&
  isTodoCount(v.dueCount) &&
  (v.dueCount === 0 ? v.earliestDueAt === null : v.earliestDueAt instanceof Date && !Number.isNaN(v.earliestDueAt.getTime()));

/**
 * 세 칸을 채운다. eventIds는 그 테넌트의 대상 회차 목록(읽기 실패는 거부)이고, 세 원천과 함께 시작한다.
 * 결과마다 지표를 한 번 센다(대상 회차 0개는 부르지 않아 세지 않는다)
 */
export async function collectPartnerTodo(
  sources: PartnerTodoSources,
  tenantId: string,
  eventIds: Promise<string[]>,
  metrics: PartnerTodoMetrics,
  limitMs: number = PARTNER_TODO_SOURCE_LIMIT_MS,
): Promise<PartnerTodoSourceFields> {
  const payment = settle(() => sources.settlementDisputeSummary(tenantId), acceptSettlement, limitMs);
  const identity = settle(() => sources.pendingStaffInvitationCount(tenantId), isTodoCount, limitMs);
  const ticket = eventIds.then(
    (ids): Promise<Outcome<number> | { result: 'too_many_events' } | { result: 'none' }> => {
      if (ids.length === 0) return Promise.resolve({ result: 'none' });
      if (ids.length > PARTNER_TODO_EVENT_IDS_MAX) return Promise.resolve({ result: 'too_many_events' });
      return settle(() => sources.openGateFlagCount(ids), isTodoCount, limitMs);
    },
    (): Outcome<number> => ({ result: 'error' }),
  );
  const [p, i, t] = await Promise.all([payment, identity, ticket]);
  metrics.count('payment', p.result);
  metrics.count('identity', i.result);
  if (t.result !== 'none') metrics.count('ticket', t.result);
  return {
    settlementDisputeDueCount: p.result === 'ok' ? p.value.dueCount : null,
    settlementDisputeEarliestDueAt: p.result === 'ok' ? p.value.earliestDueAt : null,
    pendingStaffInvitationCount: i.result === 'ok' ? i.value : null,
    openGateFlagCount: t.result === 'ok' ? t.value : t.result === 'none' ? 0 : null,
  };
}
