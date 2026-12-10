// F-06-11 SCR-073 알림 템플릿 15분 [가정] 정합 작업(ADR-0391 결정 7, notify §4.12.4).
// ACTIVE·SUBMITTED 판의 제공자 상태를 읽어 승인·반려·정지·삭제를 장부에 반영한다.
// 한 판이 실패해도 다음 바퀴에 다시 하고, 한 바퀴가 통째로 실패해도 작업은 멈추지 않는다.
import type { PlatformLogger } from '@peaket/platform';
import type { NotificationTemplateReconcileResult } from '../modules/notice-templates/application/notification-templates.js';

export const NOTIFICATION_TEMPLATE_RECONCILE_INTERVAL_MS = 15 * 60 * 1_000;

export interface NotificationTemplateReconciler {
  reconcile(): Promise<NotificationTemplateReconcileResult>;
}

export class NotificationTemplateReconcileJob {
  #timer: ReturnType<typeof setInterval> | undefined;

  constructor(
    private readonly templates: NotificationTemplateReconciler,
    private readonly logger: Pick<PlatformLogger, 'warn'>,
    private readonly intervalMs = NOTIFICATION_TEMPLATE_RECONCILE_INTERVAL_MS,
  ) {}

  start(): void {
    if (this.#timer) return;
    this.#timer = setInterval(() => {
      void this.runOnce().catch((err: unknown) => this.logger.warn({ err }, '알림 템플릿 정합 한 바퀴가 실패했습니다'));
    }, this.intervalMs);
    this.#timer.unref?.();
  }

  /** 시험·수동 실행. 실패한 판이 있으면 경고만 남기고 결과를 돌려준다 */
  async runOnce(): Promise<NotificationTemplateReconcileResult> {
    const result = await this.templates.reconcile();
    if (result.failed > 0 || result.suspended > 0 || result.mismatched > 0) {
      this.logger.warn(
        { checked: result.checked, changed: result.changed, mismatched: result.mismatched, suspended: result.suspended, rejected: result.rejected, failed: result.failed },
        '알림 템플릿 정합이 제공자와 다른 판을 찾았습니다',
      );
    }
    return result;
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = undefined;
  }
}
