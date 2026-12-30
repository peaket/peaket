// 정산 일꾼(A2-06, F-07-5 ADR-0368 결정 12). Lease로 뽑힌 리더 파드 하나가 돈다.
// - 30분 [가정] tick마다: 기한이 지난 NOTIFIED 자동 확정, CS 처리함 건을 열지 못한 이의 다시 보내기, 오래된 PENDING 조정 닫기.
// - 평일 06시(KST) 정기 tick: 회차가 끝난 다음 영업일에 core-svc에서 끝난 회차를 읽어 결제가 있는 결제사·상점만 정산서를 만든다.
//   지급일은 계산일이 아니라 회차 종료일 +5영업일이다(정본 §4.1·§5.1, A1V-02).
// - 그날이 주의 첫 영업일(KST 공휴일 달력)이면 06시에 지난주 월~일 상품 정산서를 계산·통지한다(settlement §4.5). 같은 주는 두 번 만들지 않는다.
//   계산하지 못한 주의 항목은 다음 주 정산서에 든다(ADR-0538).
// - 토스 지급(F-07-6 ADR-0369 결정 10~13): 30분마다 보내지 못한 지급 쪽 CS 건 다시 보내기·대사 없는 최근 묶음의 BATCH 잔액 대사·지급일 다음 영업일 12시 미완료 점검,
//   은행 영업일 09:00 KST 뒤 첫 tick에 다음 은행 영업일 지급분 토스 묶음(PREPARED) 미리 만들기(실패하면 다음 tick에 다시),
//   매월 마지막 은행 영업일 22:00 KST 뒤 첫 tick에 상점마다 월 잔액 대사. 토스 지급대행 전송이 조립되지 않았으면 하지 않는다.
// - 포트원 지급·사후 대사(F-07-7 ADR-0370 결정 7·8): 08:00 KST 뒤 하루 한 번 파트너 계좌 대조, 09:00 KST 뒤 첫 tick에 그날 실행 건,
//   15:00 KST 뒤 첫 tick에 실행 기록 없음 점검, 30분마다 지급 내역 동기화·출금 대사·대사 멈춤 점검, 월말 22:00 뒤 포트원 월 잔액 대사.
//   09시에 그날 정산 내역을 읽지 못했으면 다음 tick에 다시 한다. 30분마다 만들었는지 모르는 정산건을 알린다(ADR-0466).
//   감사·경보·CS 건 다시 보내기는 원인을 만든 일 뒤에 같은 tick에서 돈다. 포트원 플랫폼이 조립되지 않았으면 포트원 몫은 하지 않는다.
// - 회차 취소 정산(F-07-8 ADR-0380): 30분마다 다시 계산 다시 하기·계산 뒤 환급 미수금(회차, 상품은 ADR-0538)·대사 미완 결제 풀림의 조정 제안.
import { type Clock } from '@peaket/platform';
import type { Settlements } from './settlements.js';
import { dateOnly, PG_STORES } from '../domain/settlement.js';

export interface SettlementDueLeadership {
  isLeader(): boolean;
}

export interface SettlementDueTimer {
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

export interface SettlementDueLog {
  ticked?(o: { through: string; calculated: number }): void;
  failed?(e: unknown): void;
  /** 상품 정산서 주 계산을 건너뛰었다(원천 없음·실패) */
  productSkipped?(o: { periodStart: string; periodEnd: string; reason: string }): void;
}

export interface SettlementDueWorkerDeps {
  readonly settlements: Settlements;
  readonly leader: SettlementDueLeadership;
  readonly clock: Clock;
  readonly log?: SettlementDueLog;
  readonly intervalMs?: number;
  readonly limit?: number;
  readonly timer?: SettlementDueTimer;
}

const systemTimer: SettlementDueTimer = {
  setInterval: (fn, ms) => {
    const handle = setInterval(fn, ms);
    handle.unref?.();
    return handle;
  },
  clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
};

const DEFAULT_INTERVAL_MS = 30 * 60 * 1_000;
const KST_OFFSET_MS = 9 * 60 * 60 * 1_000;
const DAY_MS = 24 * 60 * 60 * 1_000;

export class SettlementDueWorker {
  #handle: unknown;
  #running = false;
  #tickPromise: Promise<void> | undefined;
  #lastRegularRunDay: string | undefined;
  #lastProductPeriod: string | undefined;
  /** force 실행이 원천(core-svc)에 닿지 못해 놓친 계산. 다음 06시를 기다리지 않고 다음 tick에 다시 한다 */
  #missed = { events: false, products: false };
  /** 09시 토스 묶음을 모두 만든 KST 날짜 */
  #preparedDay: string | undefined;
  /** 월 잔액 대사를 마친 달('YYYY-MM') */
  #reconciledMonth: string | undefined;
  /** 포트원 09시 실행 건·15시 점검·월 잔액 대사를 마친 날·달 */
  #portoneExecutedDay: string | undefined;
  #portonePendingDay: string | undefined;
  #portoneReconciledMonth: string | undefined;

  constructor(private readonly deps: SettlementDueWorkerDeps) {}

  start(): void {
    if (this.#handle !== undefined) return;
    // 첫 실행은 리더가 된 뒤 onChange가 force로 부른다(A1V-07). 정기 tick은 30분마다이고, 회차·상품 계산은 06시(KST)에만 한다.
    this.#handle = (this.deps.timer ?? systemTimer).setInterval(() => this.#schedule(), this.deps.intervalMs ?? DEFAULT_INTERVAL_MS);
  }

  async stop(): Promise<void> {
    if (this.#handle === undefined) return;
    (this.deps.timer ?? systemTimer).clearInterval(this.#handle);
    this.#handle = undefined;
    await this.#tickPromise;
  }

  /**
   * 수동·리더 전환 시에는 force로 모든 일을 바로 하고, 정기 타이머는 30분마다 확정·CS 건·조정 닫기를 하며
   * 회차 계산은 평일 06시(KST)에, 상품 계산은 주의 첫 영업일 06시(KST)에만 한다.
   */
  async tick(force = true): Promise<void> {
    if (this.#running || !this.deps.leader.isLeader()) return;
    const now = new Date(this.deps.clock.now());
    const kst = new Date(now.getTime() + KST_OFFSET_MS);
    const today = dateOnly(kst);
    const hour = kst.getUTCHours();
    const weekday = kst.getUTCDay() >= 1 && kst.getUTCDay() <= 5;
    this.#running = true;
    try {
      // 회차 종료 다음 영업일 06시에 계산하므로, 오늘 이전(KST)에 끝난 회차까지가 대상이다.
      const through = dateOnly(new Date(kst.getTime() - DAY_MS));
      let calculated = 0;
      // 자동 확정·CS 건 다시 보내기·오래된 조정 닫기는 30분마다 돌고 core-svc 원천 장애와 독립이다(A1V-08, ADR-0368 결정 12)
      await this.#attempt(async () => {
        const confirmed = await this.deps.settlements.confirmDueStatements(this.deps.limit ?? 100);
        calculated += confirmed.confirmed;
      });
      await this.#attempt(() => this.deps.settlements.retryDisputeCases());
      await this.#attempt(() => this.deps.settlements.voidStaleAdjustments());
      await this.#portone(today, hour);
      for (const job of this.#halfHourlyJobs()) await this.#attempt(job);
      await this.#prepareTossBatches(today, hour);
      await this.#monthlyReconciliation(today, hour);
      const regularDue = hour === 6 && weekday && this.#lastRegularRunDay !== today;
      if (force || regularDue || this.#missed.events) {
        const isDone = await this.#attempt(async () => {
          const out = await this.deps.settlements.calculateDueEvents(through, this.deps.limit ?? 100);
          calculated += out.calculated;
          // 정기 06시 tick이 성공했을 때만 그날 실행을 소비한다. force tick은 정기 실행을 막지 않는다(A1V-07).
          if (regularDue && !force) this.#lastRegularRunDay = today;
        });
        this.#missed.events = !isDone;
      }
      calculated += await this.#weeklyProducts(now, hour, force || this.#missed.products);
      this.deps.log?.ticked?.({ through, calculated });
    } finally {
      this.#running = false;
    }
  }

  /** 일 하나를 돌린다. 실패는 로그만 남기고 false다(하나의 실패가 나머지를 멈추지 않는다) */
  async #attempt(job: () => Promise<unknown>): Promise<boolean> {
    try {
      await job();
      return true;
    } catch (e) {
      this.deps.log?.failed?.(e);
      return false;
    }
  }

  /** 토스 지급 쪽 30분 일(ADR-0369 결정 10·11·12)과 ops로 보낼 행 다시 보내기(F-07-7). 적힌 차례대로 돈다 */
  #halfHourlyJobs(): readonly (() => Promise<unknown>)[] {
    return [
      // 사유가 풀린 보류를 다시 확정하고 놓친 지급일을 옮긴다. 09시 묶음보다 먼저 돌아야 그날 묶음에 든다(ADR-0673)
      () => this.deps.settlements.releaseResolvedHolds(),
      () => this.deps.settlements.movePastPayoutDates(),
      // 보류·옛 판 정산서에 남은 살아 있는 지급 건(ADR-0466 결정 6). 경보를 보내는 일보다 먼저 돌아 같은 tick에 나간다
      () => this.deps.settlements.checkPayoutOverlaps(),
      () => this.deps.settlements.retryPayoutCases(),
      () => this.deps.settlements.retrySettlementAlerts(),
      () => this.deps.settlements.retryPayoutAccountAudits(),
      // 계좌 변경 뒤 취소가 실패·무응답이었던 보류 기간 안 토스 예약지급을 다시 취소한다(F-07-7 C-10)
      () => this.deps.settlements.retryAccountChangeCancellations(),
      () => this.deps.settlements.reconcileRecentBatches(),
      () => this.deps.settlements.checkOverduePayouts(),
      // F-07-8(ADR-0380): 회차 취소 다시 계산의 다시 하기, 계산 뒤 환급 미수금, 대사 불일치로 뺀 결제가 풀린 뒤의 조정 제안.
      // 결과는 ticked 본문에 싣지 않는다(지표·저장소로 본다). 의존(결제 원천의 훑기 메서드 등)이 없으면 스스로 건너뛴다
      () => this.deps.settlements.retryEventRecalculations(),
      () => this.deps.settlements.recordRefundsAfterCalculation(),
      () => this.deps.settlements.recordProductRefundsAfterCalculation(),
      () => this.deps.settlements.resolveExcludedPayments(),
    ];
  }

  /** 주의 첫 영업일 06시(KST, force면 06시 이후 언제든) 지난주 월~일 상품 정산서. 성공한 주는 다시 부르지 않는다(저장소도 같은 주를 두 번 넣지 않는다) */
  async #weeklyProducts(now: Date, hour: number, force: boolean): Promise<number> {
    if (force ? hour < 6 : hour !== 6) return 0;
    let period: { periodStart: string; periodEnd: string } | undefined;
    try {
      period = this.deps.settlements.productPeriodFor(now);
      if (!period || this.#lastProductPeriod === period.periodStart) return 0;
      const out = await this.deps.settlements.calculateProduct(period);
      this.#lastProductPeriod = period.periodStart;
      this.#missed.products = false;
      return out.created;
    } catch (e) {
      // 상품 원천이 없거나 답하지 않으면 건너뛰고 로그만 남긴다. 다음 tick이 다시 본다
      this.#missed.products = true;
      this.deps.log?.productSkipped?.({ periodStart: period?.periodStart ?? '', periodEnd: period?.periodEnd ?? '', reason: e instanceof Error ? e.message.slice(0, 200) : 'unknown' });
      return 0;
    }
  }

  /** 은행 영업일 09:00 KST 뒤 첫 tick에 다음 은행 영업일 지급분 토스 묶음(ADR-0369 결정 13). 한 상점이라도 실패하면 다음 tick에 다시 한다 */
  async #prepareTossBatches(today: string, hour: number): Promise<void> {
    const day = this.deps.settlements.bankDay(today);
    if (!this.deps.settlements.tossPayoutEnabled() || !day.isOpen || hour < 9 || this.#preparedDay === today) return;
    await this.#attempt(async () => {
      const out = await this.deps.settlements.runTossBatchPreparation(day.next);
      if (out.failedStores.length === 0) this.#preparedDay = today;
    });
  }

  /** 매월 마지막 은행 영업일 22:00 KST 뒤 첫 tick에 상점마다 월 잔액 대사(ADR-0369 결정 11). 지급대행 키가 없는 상점은 견줄 잔액이 없어 건너뛴다. 같은 달은 저장소 유일 인덱스도 막는다 */
  async #monthlyReconciliation(today: string, hour: number): Promise<void> {
    const month = today.slice(0, 7);
    if (!this.deps.settlements.tossReconciliationEnabled() || hour < 22 || this.#reconciledMonth === month) return;
    if (!this.#isLastBankDayOfMonth(today)) return;
    let allReconciled = true;
    for (const pgStore of PG_STORES) {
      const reconciled = await this.#attempt(() => this.deps.settlements.reconcileTossBalance({ pgStore, kind: 'MONTHLY', periodMonth: `${month}-01` }));
      allReconciled &&= reconciled;
    }
    if (allReconciled) this.#reconciledMonth = month;
  }

  #isLastBankDayOfMonth(today: string): boolean {
    const day = this.deps.settlements.bankDay(today);
    return day.isOpen && day.next.slice(0, 7) !== today.slice(0, 7);
  }

  /** 포트원 지급·사후 대사(F-07-7). 시각 몫(08·09·15·월말 22시)을 먼저, 30분 몫을 뒤에 한다. 하나의 실패가 나머지를 멈추지 않는다 */
  async #portone(today: string, hour: number): Promise<void> {
    const s = this.deps.settlements;
    if (!s.portonePayoutEnabled()) return;
    // 08:00 KST 뒤 하루 한 번(그날 이미 성공했으면 스스로 건너뛴다)
    await this.#attempt(() => s.runDailyPortonePartnerCheck());
    if (hour >= 9 && this.#portoneExecutedDay !== today) {
      await this.#attempt(async () => {
        const out = await s.preparePortoneExecution(today);
        if (!out.unread) this.#portoneExecutedDay = today;
      });
    }
    if (hour >= 15 && this.#portonePendingDay !== today && (await this.#attempt(() => s.checkPortoneExecutionPending(today)))) this.#portonePendingDay = today;
    const month = today.slice(0, 7);
    if (hour >= 22 && this.#portoneReconciledMonth !== month && this.#isLastBankDayOfMonth(today)) {
      if (await this.#attempt(() => s.reconcilePortoneBalance({ kind: 'MONTHLY', periodMonth: `${month}-01` }))) this.#portoneReconciledMonth = month;
    }
    await this.#attempt(() => s.checkPortoneUnconfirmed());
    await this.#attempt(() => s.syncPortonePayouts());
    await this.#attempt(() => s.reconcilePortoneTransfers());
    await this.#attempt(() => s.checkPortoneLedgerStale());
  }

  #schedule(): void {
    if (this.#tickPromise) return;
    this.#tickPromise = this.tick(false).finally(() => {
      this.#tickPromise = undefined;
    });
  }
}
