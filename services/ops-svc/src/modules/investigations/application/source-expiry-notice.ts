// 조사 기록을 지우기 7일 전 콘솔 안내(계획서 §5의 11번, ADR-0700, FX-T27).
// 원래 IP를 없애는 때와 전부 지우는 때를 따로 알린다. 회차와 열린 사건 수만 싣고, 지운 뒤에는 안내를 내린다.
import type { SaleScheduleSource } from '../../readiness/index.js';
import type { FraudAlerts, InvestigationStore, SourceExpiryAlert } from '../domain/ports.js';
import { ipExpiresAt, sourceExpiresAt } from './case-schedule.js';
import { readAll } from './list-pages.js';

/** 미리 알리는 때 [가정] */
export const SOURCE_EXPIRY_NOTICE_MS = 7 * 86_400_000;
export const SOURCE_EXPIRY_TICK_MS = 3_600_000;

const OPEN_STATUSES = ['INVESTIGATING', 'APPEAL_PENDING', 'DECISION_PENDING', 'ACTIONED', 'OBJECTED'] as const;

export interface SourceExpiryNoticeDeps {
  readonly store: Pick<InvestigationStore, 'frozenEvents' | 'listCases'>;
  readonly schedule: Pick<SaleScheduleSource, 'get'>;
  readonly alerts: Pick<FraudAlerts, 'syncSourceExpiry'>;
  readonly keepReduced: boolean;
  readonly now: () => number;
}

const isDue = (expiresAtMs: number, nowMs: number): boolean => nowMs >= expiresAtMs - SOURCE_EXPIRY_NOTICE_MS && nowMs < expiresAtMs;

export class SourceExpiryNotice {
  constructor(private readonly d: SourceExpiryNoticeDeps) {}

  /** 일정을 읽지 못한 회차가 있으면 던진다. 모르는 채로 맞추면 떠 있던 안내를 내린다 */
  async runOnce(): Promise<number> {
    const nowMs = this.d.now();
    const alerts: SourceExpiryAlert[] = [];
    for (const eventId of await this.d.store.frozenEvents()) {
      const schedule = await this.d.schedule.get(eventId);
      if (!schedule) continue;
      const deadlines = [
        ...(this.d.keepReduced ? [{ scope: 'IP' as const, expiresAtMs: ipExpiresAt(schedule) }] : []),
        { scope: 'ALL' as const, expiresAtMs: sourceExpiresAt(schedule, this.d.keepReduced) },
      ].filter((x) => isDue(x.expiresAtMs, nowMs));
      if (deadlines.length === 0) continue;
      const open = await readAll((page) => this.d.store.listCases({ eventId, status: OPEN_STATUSES, ...page }));
      alerts.push(...deadlines.map((x) => ({ eventId, ...x, openCaseCount: open.length })));
    }
    await this.d.alerts.syncSourceExpiry?.(alerts);
    return alerts.length;
  }
}

export function startSourceExpiryNotice(o: { notice: Pick<SourceExpiryNotice, 'runOnce'>; onError: (e: unknown) => void }): { stop(): void } {
  const tick = (): void => void o.notice.runOnce().catch(o.onError);
  const timer = setInterval(tick, SOURCE_EXPIRY_TICK_MS);
  timer.unref?.();
  tick();
  return { stop: () => clearInterval(timer) };
}
