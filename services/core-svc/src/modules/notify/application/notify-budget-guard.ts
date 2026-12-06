// F-06-9 GAT-252 T1: 알림 원장 기준 월 예산(notify §4.10.4, ADR-0389 결정 5, ADR-0418 결정 3).
// - 파드 메모리 누적이 아니라 notification_delivery의 KST 이번 달 SENT를 채널 단가로 더한다.
// - 원장 읽기 실패는 0으로 바꾸지 않는다. 성공 스냅샷이 없거나 마지막 성공이 60초 [가정]보다 오래되면 문자 대체만 멈춘다(fail-closed).
// - budgetExhausted()는 동기다(작업자의 호출 모양을 바꾸지 않는다). 게이지는 성공한 값만 set하고 없으면 remove한다.
import { NOTIFY_DEFAULT_KRW_PER_USD, notifyCostKrwOfCounts } from '../domain/notify-cost.js';
import { notifyUsageWindow, type NotifyUsageLedger } from '../domain/notify-usage.js';
import type { NotifySignals } from '../domain/fan-notify-ports.js';

/** 마지막 성공 읽기가 이만큼보다 오래되면 SMS 대체를 멈춘다 [가정] */
export const NOTIFY_BUDGET_STALE_MS = 60_000;
/** 발송 성공이 예산 갱신을 앞당길 수 있는 최소 간격 [가정] */
export const NOTIFY_BUDGET_SEND_REFRESH_MS = 10_000;
/** 원장 기준 예산을 다시 읽는 주기 [가정] */
export const NOTIFY_BUDGET_REFRESH_MS = 30_000;

export interface NotifyBudgetGuardDeps {
  readonly ledger: NotifyUsageLedger;
  /** 월 예산(원). 0 이하면 예산 기능을 끄고 차단하지 않는다(PEAKET_NOTIFY_MONTHLY_BUDGET_KRW) */
  readonly monthlyBudgetKrw: number;
  /** SES 이메일 원화 환산(PEAKET_NOTIFY_KRW_PER_USD, 기본 1,400) */
  readonly krwPerUsd?: number;
  readonly clock?: () => number;
  readonly signals?: Pick<NotifySignals, 'budgetRatio'>;
  readonly log?: (line: Record<string, unknown>) => void;
}

export class NotifyBudgetGuard {
  readonly #budget: number;
  readonly #krwPerUsd: number;
  readonly #clock: () => number;
  #ratio: number | undefined;
  #lastSuccessAtMs: number | undefined;
  #lastAttemptAtMs = Number.NEGATIVE_INFINITY;
  #inflight: Promise<void> | undefined;
  #timer: NodeJS.Timeout | undefined;

  constructor(private readonly d: NotifyBudgetGuardDeps) {
    if (!Number.isFinite(d.monthlyBudgetKrw) || d.monthlyBudgetKrw < 0) throw new Error('월 알림 예산은 0 이상 숫자여야 합니다');
    this.#budget = d.monthlyBudgetKrw;
    this.#krwPerUsd = d.krwPerUsd ?? NOTIFY_DEFAULT_KRW_PER_USD;
    this.#clock = d.clock ?? Date.now;
  }

  /** 30초마다 원장을 읽는다. 시작 때의 첫 읽기는 부르는 쪽이 await refresh()로 한다(실패해도 서비스는 뜬다) */
  start(intervalMs = NOTIFY_BUDGET_REFRESH_MS): void {
    if (this.#timer) return;
    this.#timer = setInterval(() => void this.refresh(), intervalMs);
    this.#timer.unref?.();
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = undefined;
  }

  /** 원장을 읽어 비율을 갱신한다. 실패하면 마지막 성공 값을 그대로 둔다(0을 쓰지 않는다) */
  refresh(): Promise<void> {
    if (this.#inflight) return this.#inflight;
    const nowMs = this.#clock();
    this.#lastAttemptAtMs = nowMs;
    // 예산 0은 기능을 끈 것이다. 원장을 읽지 않고 시계열도 만들지 않는다
    if (this.#budget <= 0) {
      this.#ratio = undefined;
      this.d.signals?.budgetRatio?.(undefined);
      return Promise.resolve();
    }
    this.#inflight = (async () => {
      try {
        const snapshot = await this.d.ledger.read(notifyUsageWindow(nowMs));
        const ratio = notifyCostKrwOfCounts(snapshot.monthByChannel, this.#krwPerUsd) / this.#budget;
        this.#ratio = ratio;
        this.#lastSuccessAtMs = nowMs;
        this.d.signals?.budgetRatio?.(ratio);
      } catch (e) {
        // 원장 실패는 새 지표를 만들지 않고 로그만 남긴다(notify §4.10.4)
        this.d.log?.({ level: 'warn', kind: 'notify-budget-ledger-failed', error: e instanceof Error ? e.message : String(e) });
      } finally {
        this.#inflight = undefined;
      }
    })();
    return this.#inflight;
  }

  /** 발송 성공마다 부른다. 마지막 시도에서 10초가 지나지 않았으면 건너뛴다(다음 30초 주기가 한다) */
  noteSend(): void {
    if (this.#budget <= 0 || this.#inflight) return;
    if (this.#clock() - this.#lastAttemptAtMs < NOTIFY_BUDGET_SEND_REFRESH_MS) return;
    void this.refresh();
  }

  /** 마지막 성공 스냅샷의 비율. 성공한 읽기가 없거나 예산 기능이 꺼졌으면 undefined다 */
  ratio(): number | undefined {
    return this.#budget > 0 ? this.#ratio : undefined;
  }

  /**
   * 동기 판정. 예산이 0 이하면 항상 거짓(기능 끔). 성공한 읽기가 없거나 마지막 성공이 60초보다 오래되면 참(fail-closed).
   * 정확히 60초는 아직 신선하다. 비율이 1 이상이면 참이다
   */
  budgetExhausted(): boolean {
    if (this.#budget <= 0) return false;
    if (this.#lastSuccessAtMs === undefined) return true;
    if (this.#clock() - this.#lastSuccessAtMs > NOTIFY_BUDGET_STALE_MS) return true;
    return this.#ratio !== undefined && this.#ratio >= 1;
  }
}
