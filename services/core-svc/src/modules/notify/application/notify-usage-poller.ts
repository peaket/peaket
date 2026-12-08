// F-06-9 GAT-252 T1: 제공자 계정 상태·알림 원장에서 SES·Solapi 게이지를 30초마다 낸다(notify §4.10.3·§11).
// - 지표 이름은 정본 그대로다. 값이 없는 지표는 remove해 0인 시계열을 만들지 않는다.
// - 원장 읽기가 실패하면 마지막 성공 값을 그대로 둔다. 첫 실패면 시계열이 없다. 새 실패 지표는 만들지 않고 로그만 남긴다.
// - 확인값(Solapi 잔액)이 24시간 [가정]보다 오래되면 잔액 시계열만 만들지 않는다.
// F-06-9-queue: 같은 주기에 CS 건 열기 대기열(notification_cs_case_job)의 처리 중 행 수·가장 오래된 행 나이를 낸다(notify §11).
// - 대기열 읽기가 실패하면 원장과 달리 마지막 값을 두지 않고 두 시계열을 지운다(0도 만들지 않는다). 원장 실패와 서로 막지 않는다.
import { notifyProviderGaugeValues, notifyUsageWindow, type NotifyProviderAccount, type NotifyUsageLedger } from '../domain/notify-usage.js';
import type { FanNotifyStore, NotifySignals } from '../domain/fan-notify-ports.js';

export const NOTIFY_USAGE_POLL_MS = 30_000;
/** Solapi 잔액 확인값의 신선도 [가정]. 넘으면 지표를 만들지 않는다 */
export const NOTIFY_SOLAPI_BALANCE_FRESH_MS = 24 * 60 * 60 * 1000;

export interface NotifyUsagePollerDeps {
  readonly ledger: NotifyUsageLedger;
  readonly account?: NotifyProviderAccount;
  readonly signals?: Pick<NotifySignals, 'providerUsage' | 'csCaseQueue'>;
  /** CS 건 열기 대기열. 표는 core_notify만 읽으므로 알림 연결로 만든 저장소를 넘긴다(0078). 없으면 대기열 게이지를 내지 않는다 */
  readonly csCaseQueue?: Pick<FanNotifyStore, 'csCaseQueueStats'>;
  readonly clock?: () => number;
  readonly log?: (line: Record<string, unknown>) => void;
}

export class NotifyUsagePoller {
  readonly #clock: () => number;
  #timer: NodeJS.Timeout | undefined;
  #inflight: Promise<void> | undefined;

  constructor(private readonly d: NotifyUsagePollerDeps) {
    this.#clock = d.clock ?? Date.now;
  }

  /** 시작 때 한 번 읽고 그 뒤 30초마다 읽는다 */
  start(intervalMs = NOTIFY_USAGE_POLL_MS): void {
    if (this.#timer) return;
    void this.pollOnce();
    this.#timer = setInterval(() => void this.pollOnce(), intervalMs);
    this.#timer.unref?.();
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = undefined;
  }

  /** 원장과 대기열을 한 번씩 읽어 게이지를 낸다. 원장 실패는 마지막 값 유지(첫 실패면 시계열 없음), 대기열 실패는 시계열을 지운다 */
  pollOnce(): Promise<void> {
    if (this.#inflight) return this.#inflight;
    const nowMs = this.#clock();
    this.#inflight = (async () => {
      try {
        await this.#pollLedger(nowMs);
        await this.#pollCsCaseQueue(nowMs);
      } finally {
        this.#inflight = undefined;
      }
    })();
    return this.#inflight;
  }

  async #pollLedger(nowMs: number): Promise<void> {
    try {
      const account = this.d.account ?? {};
      const balanceFresh = account.solapiBalanceAt !== undefined && nowMs - account.solapiBalanceAt.getTime() <= NOTIFY_SOLAPI_BALANCE_FRESH_MS;
      const snapshot = await this.d.ledger.read(notifyUsageWindow(nowMs, balanceFresh ? account.solapiBalanceAt : undefined));
      const values = notifyProviderGaugeValues(snapshot, balanceFresh ? account : { ...account, solapiBalanceMessages: undefined });
      this.d.signals?.providerUsage?.(values);
    } catch (e) {
      // 원장 실패는 새 지표를 만들지 않고 로그만 남긴다(notify §4.10.4). 마지막 성공 값은 건드리지 않는다
      this.d.log?.({ level: 'warn', kind: 'notify-usage-ledger-failed', error: e instanceof Error ? e.message : String(e) });
    }
  }

  /** 대기열 게이지 둘. 실패면 두 시계열을 지우고 로그만 남긴다(0을 만들지 않는다) */
  async #pollCsCaseQueue(nowMs: number): Promise<void> {
    if (!this.d.csCaseQueue) return;
    try {
      const stats = await this.d.csCaseQueue.csCaseQueueStats(new Date(nowMs));
      const oldestOpenSeconds = stats.oldestOpenCreatedAt === null ? null : Math.max(0, (nowMs - stats.oldestOpenCreatedAt.getTime()) / 1000);
      this.d.signals?.csCaseQueue?.({ open: stats.open, oldestOpenSeconds });
    } catch (e) {
      this.d.signals?.csCaseQueue?.(undefined);
      this.d.log?.({ level: 'warn', kind: 'notify-cs-case-queue-read-failed', error: e instanceof Error ? e.name : 'unknown' });
    }
  }
}
