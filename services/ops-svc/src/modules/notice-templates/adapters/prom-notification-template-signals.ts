// F-06-11 SCR-073 알림 템플릿 지표(ADR-0391 결정 9, notify §4.12.7).
// registers: []로 만들고 register(registry)로 서비스 레지스트리에 붙인다(PromCsCaseSignals와 같은 꼴).
// - notify_template_status_total{kind,locale,status}(게이지): 정합 한 바퀴가 센 판 수. 이름은 ADR-0391 결정 9 그대로다.
// - notify_template_review_age_hours{stage}(게이지): internal(DRAFT·IN_REVIEW)은 등록 뒤, provider(SUBMITTED)는 제출 뒤 가장 오래 기다린 시간.
// - notify_template_submit_total{result}(카운터), notify_template_rejected_total{reason}(카운터)
// - notify_template_reconcile_mismatch_total, notify_template_hash_mismatch_total(카운터)
// 계정·주문·전화번호 라벨은 쓰지 않는다.
import { Counter, Gauge, type Registry } from '@peaket/platform';
import type { NotificationTemplateSignals } from '../domain/notification-template-ports.js';

export class PromNotificationTemplateSignals implements NotificationTemplateSignals {
  readonly #status = new Gauge({
    name: 'notify_template_status_total',
    help: '알림 템플릿 판 수(종류·언어·상태별, ADR-0391 결정 9)',
    labelNames: ['kind', 'locale', 'status'] as const,
    registers: [],
  });
  readonly #reviewAge = new Gauge({
    name: 'notify_template_review_age_hours',
    help: '내부 검토·제공자 심사에서 가장 오래 기다린 판의 나이(시간, ADR-0391 결정 9)',
    labelNames: ['stage'] as const,
    registers: [],
  });
  readonly #submit = new Counter({
    name: 'notify_template_submit_total',
    help: '제공자 템플릿 제출 결과(submitted·approved·rejected·suspended·unknown·error)',
    labelNames: ['result'] as const,
    registers: [],
  });
  readonly #rejected = new Counter({
    name: 'notify_template_rejected_total',
    help: '제공자가 반려한 알림 템플릿 판 수(우리 사유 코드별)',
    labelNames: ['reason'] as const,
    registers: [],
  });
  readonly #reconcileMismatch = new Counter({
    name: 'notify_template_reconcile_mismatch_total',
    help: '장부와 제공자 상태가 달라 정합이 바로잡은 알림 템플릿 판 수',
    registers: [],
  });
  readonly #hashMismatch = new Counter({
    name: 'notify_template_hash_mismatch_total',
    help: '검토·제출·활성 때 지금 코드의 해시와 달랐던 수',
    registers: [],
  });

  statusCounts(counts: ReadonlyMap<string, number>): void {
    // 사라진 판·상태가 옛 표본으로 남지 않게 매 바퀴 지금 장부로 다시 세운다
    this.#status.reset();
    for (const [key, count] of counts) {
      const [kind = '', locale = '', status = ''] = key.split('|');
      this.#status.set({ kind, locale, status }, count);
    }
  }

  reviewAgeHours(input: { readonly internal: number; readonly provider: number }): void {
    this.#reviewAge.set({ stage: 'internal' }, input.internal);
    this.#reviewAge.set({ stage: 'provider' }, input.provider);
  }

  submitted(result: 'submitted' | 'approved' | 'rejected' | 'suspended' | 'unknown' | 'error'): void {
    this.#submit.inc({ result });
  }

  rejected(reason: string): void {
    this.#rejected.inc({ reason });
  }

  reconcileMismatch(): void {
    this.#reconcileMismatch.inc();
  }

  hashMismatch(): void {
    this.#hashMismatch.inc();
  }

  register(registry: Registry): this {
    registry.registerMetric(this.#status);
    registry.registerMetric(this.#reviewAge);
    registry.registerMetric(this.#submit);
    registry.registerMetric(this.#rejected);
    registry.registerMetric(this.#reconcileMismatch);
    registry.registerMetric(this.#hashMismatch);
    return this;
  }
}
