// 탈퇴 뒤 다시 가입한 사람의 1인 한도 잇기의 값과 포트(ADR-0633, docs/features/seat-hold.md §4, POL-011).
// 프레임워크를 가져오지 않는다.

/** 앞 계정 하나가 그 회차에서 가진 좌석 수. 사람은 pid 전환 기간이면 둘일 수 있다 */
export interface PriorPurchase {
  readonly pid: string;
  readonly accountId: string;
  readonly used: number;
}

/** 한 사람이 산 회차 하나를 판매가 끝날 때까지 남기는 연결 */
export interface WithdrawnBuyerLink {
  readonly eventId: string;
  readonly deleteAtMs: number;
}

export interface WithdrawnBuyerStore {
  /** 그 계정이 지금 산 좌석이 남아 있는(used > 0) 회차 */
  eventsBoughtBy(accountId: string): Promise<string[]>;
  /** pid마다 회차 연결을 적는다. 이미 있으면 지울 시각만 맞춘다 */
  link(i: { accountId: string; pids: readonly string[]; events: readonly WithdrawnBuyerLink[] }): Promise<void>;
  /** 그 회차에 이어진 앞 계정들과 지금 산 수(used > 0만) */
  priorPurchasesOf(eventId: string): Promise<PriorPurchase[]>;
  /** 판매가 끝났거나 산 좌석이 남지 않은 연결을 지우고 지운 줄 수 */
  purge(nowMs: number): Promise<number>;
}

export const PRIOR_PURCHASES = Symbol('purchase.PriorPurchases');
/** 좌석을 잡기 전에 보는 앞 계정의 구매 수 */
export interface PriorPurchaseCounts {
  /** 그 회차에서 이 사람(지금 pid와 옛 pid)이 탈퇴한 계정으로 산 좌석 수. 모르면 0이다 */
  countOf(eventId: string, pids: readonly string[]): Promise<number>;
}

/** 같은 앞 계정이 지금 pid와 옛 pid로 두 번 나와도 한 번만 센다 */
export function priorSeatsOf(rows: readonly PriorPurchase[], pids: readonly string[]): number {
  const byAccount = new Map(rows.filter((r) => pids.includes(r.pid)).map((r) => [r.accountId, r.used]));
  return [...byAccount.values()].reduce((sum, used) => sum + used, 0);
}

/** 게이트웨이가 넘긴 사람 식별값(전환 기간이면 옛 값도) */
export const pidsOf = (me: { readonly pid?: string; readonly pidPrev?: string }): string[] => [me.pid, me.pidPrev].filter((v): v is string => v !== undefined && v !== '');
