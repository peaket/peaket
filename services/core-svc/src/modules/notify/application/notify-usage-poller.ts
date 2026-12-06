// F-06-9 GAT-252 T1: 제공자 계정 상태·알림 원장에서 SES·Solapi 게이지를 30초마다 낸다(notify §4.10.3·§11).
// - 지표 이름은 정본 그대로다. 값이 없는 지표는 remove해 0인 시계열을 만들지 않는다.
// - 원장 읽기가 실패하면 마지막 성공 값을 그대로 둔다. 첫 실패면 시계열이 없다. 새 실패 지표는 만들지 않고 로그만 남긴다.
// - 확인값(Solapi 잔액)이 24시간 [가정]보다 오래되면 잔액 시계열만 만들지 않는다.
import { notifyProviderGaugeValues, notifyUsageWindow, type NotifyProviderAccount, type NotifyUsageLedger } from '../domain/notify-usage.js';
import type { NotifySignals } from '../domain/fan-notify-ports.js';

export const NOTIFY_USAGE_POLL_MS = 30_000;
/** Solapi 잔액 확인값의 신선도 [가정]. 넘으면 지표를 만들지 않는다 */
export const NOTIFY_SOLAPI_BALANCE_FRESH_MS = 24 * 60 * 60 * 1000;

export interface NotifyUsagePollerDeps {
  readonly ledger: NotifyUsageLedger;
  readonly account?: NotifyProviderAccount;
  readonly signals?: Pick<NotifySignals, 'providerUsage'>;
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

  /** 원장을 한 번 읽어 게이지를 낸다. 실패는 0이 아니라 마지막 값 유지(첫 실패면 시계열 없음) */
  pollOnce(): Promise<void> {
    if (this.#inflight) return this.#inflight;
    const nowMs = this.#clock();
    this.#inflight = (async () => {
      try {
        const account = this.d.account ?? {};
        const balanceFresh = account.solapiBalanceAt !== undefined && nowMs - account.solapiBalanceAt.getTime() <= NOTIFY_SOLAPI_BALANCE_FRESH_MS;
        const snapshot = await this.d.ledger.read(notifyUsageWindow(nowMs, balanceFresh ? account.solapiBalanceAt : undefined));
        const values = notifyProviderGaugeValues(snapshot, balanceFresh ? account : { ...account, solapiBalanceMessages: undefined });
        this.d.signals?.providerUsage?.(values);
      } catch (e) {
        // 원장 실패는 새 지표를 만들지 않고 로그만 남긴다(notify §4.10.4). 마지막 성공 값은 건드리지 않는다
        this.d.log?.({ level: 'warn', kind: 'notify-usage-ledger-failed', error: e instanceof Error ? e.message : String(e) });
      } finally {
        this.#inflight = undefined;
      }
    })();
    return this.#inflight;
  }
}
