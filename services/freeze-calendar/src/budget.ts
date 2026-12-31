// 28일 오류 예산을 다 쓰면 운영 승격을 잠그고, 회복하면 푼다(docs/devops.md §5.3 '운영 승격 필수 조건', docs/observability.md §4 POL-022 표, ADR-0078 결정 2, C-T44 ④).
// 판정은 Mimir가 계산한 남은 예산(slo:error_budget_remaining:ratio28d) 하나로 한다. 읽지 못하면 앞의 잠금 상태를 그대로 둔다.

/** 여정 이름 → 남은 예산 비율. 0 이하면 다 쓴 것이다 */
export type RemainingBudgets = Readonly<Record<string, number>>;

export interface BudgetSource {
  /** 15분 안에 계산한 값. 없거나 읽지 못하면 던진다 */
  read(nowMs: number): Promise<RemainingBudgets>;
}

export interface BudgetLock {
  readonly locked: boolean;
  /** 잠근 여정. 처음부터 값을 읽지 못해 잠갔으면 비어 있다 */
  readonly journeys: readonly string[];
  /** 지금 상태가 시작한 시각 */
  readonly since: string;
  /** 마지막으로 값을 읽은 시각. 한 번도 읽지 못했으면 null이다 */
  readonly checkedAt: string | null;
}

/**
 * 다음 잠금 상태.
 * - 하나라도 0 이하면 잠근다.
 * - 앞에서 잠근 여정은 그 여정의 값이 0보다 큰 것을 본 뒤에만 푼다(값이 사라진 것을 회복으로 읽지 않는다).
 * - 읽지 못했으면 앞의 상태 그대로다. 앞의 상태도 없으면 예산이 남았는지 모르므로 잠근다.
 */
export function nextBudgetLock(previous: BudgetLock | undefined, budgets: RemainingBudgets | undefined, nowMs: number): BudgetLock {
  const now = new Date(nowMs).toISOString();
  if (budgets === undefined) return previous ?? { locked: true, journeys: [], since: now, checkedAt: null };
  const exhausted = Object.keys(budgets).filter((j) => budgets[j]! <= 0);
  const unseen = (previous?.journeys ?? []).filter((j) => budgets[j] === undefined);
  const journeys = [...new Set([...exhausted, ...unseen])].sort();
  const locked = journeys.length > 0;
  return { locked, journeys, since: previous?.locked === locked ? previous.since : now, checkedAt: now };
}
