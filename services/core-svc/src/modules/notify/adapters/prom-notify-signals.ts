// F-06-8 예매 확정 알림 지표. F-06-9가 다시 보내기·문자 대체·비용·예산을 더했다.
// 지표는 registers: []로 만들고 register(registry)로 붙인다(PromOrderSignals와 같은 꼴).
import { Counter, Gauge, type Registry } from '@peaket/platform';
import type { NotifySignals } from '../domain/fan-notify-ports.js';
import { NOTIFY_DEFAULT_KRW_PER_USD, notifyMonthKeyKst, notifyUnitCostKrw, type NotifyCostChannel } from '../domain/notify-cost.js';

export interface PromNotifySignalsOptions {
  /** 월 예산(원). 0이면 예산 경보·차단을 하지 않는다(PEAKET_NOTIFY_MONTHLY_BUDGET_KRW) */
  monthlyBudgetKrw?: number;
  krwPerUsd?: number;
  clock?: () => number;
}

export class PromNotifySignals implements NotifySignals {
  readonly #dueBacklog = new Gauge({
    name: 'delivery_job_due_backlog',
    help: '보낼 때가 지난 낱건 발송 작업 수(정상이면 0에 가깝다)',
    labelNames: ['kind'] as const,
    registers: [],
  });
  readonly #emailSent = new Counter({ name: 'notify_email_send_total', help: '이메일 발송 성공 수(예매 확정)', registers: [] });
  readonly #emailFailed = new Counter({ name: 'notify_email_failures_total', help: '이메일 발송 실패 수(예매 확정)', registers: [] });
  readonly #templateMissing = new Counter({
    name: 'notify_template_missing_total',
    help: '그 언어의 문안이 없어 ko로 보낸 수(예매 확정)',
    labelNames: ['locale'] as const,
    registers: [],
  });
  readonly #latency = new Gauge({
    name: 'notify_delivery_latency_seconds',
    help: '확정 사건을 받은 뒤 실제로 보낸 지연(초, 마지막 값)',
    labelNames: ['kind', 'channel'] as const,
    registers: [],
  });
  readonly #slow = new Counter({
    name: 'notify_delivery_latency_over_5m_total',
    help: '확정 사건을 받은 뒤 5분 [가정]을 넘겨 보낸 수',
    labelNames: ['kind', 'channel'] as const,
    registers: [],
  });
  readonly #dead = new Counter({
    name: 'notify_dead_total',
    help: '끝내 보내지 못한(DEAD) 알림 수(1건이면 SEV3)',
    labelNames: ['kind'] as const,
    registers: [],
  });
  readonly #suppressed = new Counter({
    name: 'notify_suppressed_total',
    help: '보내지 않기로 한 알림 수(not_confirmed·not_allowed)',
    labelNames: ['reason'] as const,
    registers: [],
  });
  readonly #tierMissing = new Counter({ name: 'notify_tier_name_missing_total', help: '등급 이름이 없어 좌석 N매로 적은 수', registers: [] });
  readonly #bookingNoInvalid = new Counter({ name: 'notify_booking_number_invalid_total', help: '예매번호가 없거나 모양이 틀려 작업을 만들지 않은 수(SEV3)', registers: [] });
  readonly #resend = new Counter({ name: 'notify_resend_total', help: 'CS 다시 보내기 결과', labelNames: ['result'] as const, registers: [] });
  readonly #cost = new Counter({ name: 'notify_cost_krw_total', help: '알림 발송 비용(원)', labelNames: ['provider', 'channel'] as const, registers: [] });
  readonly #budgetRatio = new Gauge({ name: 'notify_budget_ratio', help: '월 알림 예산 대비 쓴 비율(1이면 100%)', registers: [] });
  readonly #textSkipped = new Counter({ name: 'notify_text_skipped_total', help: '알림톡·문자를 건너뛴 수', labelNames: ['reason'] as const, registers: [] });
  readonly #smsFallback = new Counter({ name: 'notify_sms_fallback_total', help: '알림톡이 같은 요청에서 문자로 대체된 수', registers: [] });
  readonly #templateFallback = new Counter({ name: 'notify_template_fallback_total', help: '활성 알림톡 판이 없어 문자·이메일·웹 푸시로 대체한 수(ADR-0391 결정 7)', labelNames: ['reason'] as const, registers: [] });
  readonly #alimtalk = new Counter({ name: 'notify_alimtalk_responses_total', help: '알림톡 응답', labelNames: ['provider', 'result'] as const, registers: [] });
  #month = '';
  #monthKrw = 0;

  constructor(private readonly o: PromNotifySignalsOptions = {}) {}

  register(registry: Registry): this {
    registry.registerMetric(this.#dueBacklog);
    registry.registerMetric(this.#emailSent);
    registry.registerMetric(this.#emailFailed);
    registry.registerMetric(this.#templateMissing);
    registry.registerMetric(this.#latency);
    registry.registerMetric(this.#slow);
    registry.registerMetric(this.#dead);
    registry.registerMetric(this.#suppressed);
    registry.registerMetric(this.#tierMissing);
    registry.registerMetric(this.#bookingNoInvalid);
    registry.registerMetric(this.#resend);
    registry.registerMetric(this.#cost);
    registry.registerMetric(this.#budgetRatio);
    registry.registerMetric(this.#textSkipped);
    registry.registerMetric(this.#smsFallback);
    registry.registerMetric(this.#templateFallback);
    registry.registerMetric(this.#alimtalk);
    this.#roll();
    return this;
  }

  dueBacklog(kind: string, count: number): void {
    this.#dueBacklog.set({ kind }, count);
  }
  deliveryLatency(kind: string, channel: string, seconds: number): void {
    this.#latency.set({ kind, channel }, seconds);
  }
  templateMissing(locale: string): void {
    this.#templateMissing.inc({ locale });
  }
  emailSent(): void {
    this.#emailSent.inc();
  }
  emailFailed(): void {
    this.#emailFailed.inc();
  }
  dead(kind: string): void {
    this.#dead.inc({ kind });
  }
  latencyOverTarget(kind: string, channel: string, seconds: number): void {
    this.#latency.set({ kind, channel }, seconds);
    this.#slow.inc({ kind, channel });
  }
  suppressed(reason: 'not_confirmed' | 'not_allowed' | 'night' | 'quiet_ad' | 'unsubscribed' | 'expired' | 'wallet-event-changed' | 'wallet-event-cancelled' | 'wallet-ticket-changed' | 'wallet-key-registered'): void {
    this.#suppressed.inc({ reason });
  }
  tierNameMissing(): void {
    this.#tierMissing.inc();
  }
  bookingNoInvalid(): void {
    this.#bookingNoInvalid.inc();
  }
  resend(result: 'created' | 'duplicate' | 'rejected' | 'rate_limited'): void {
    this.#resend.inc({ result });
  }
  textSkipped(reason: 'no_phone' | 'foreign' | 'budget' | 'not_allowed'): void {
    this.#textSkipped.inc({ reason });
  }
  smsFallback(): void {
    this.#smsFallback.inc();
  }
  templateFallback(reason: 'no_active'): void {
    this.#templateFallback.inc({ reason });
  }
  alimtalkResponse(result: 'accepted' | 'fallback' | 'rejected' | 'retry'): void {
    this.#alimtalk.inc({ provider: 'solapi', result });
  }
  cost(provider: 'ses' | 'solapi', channel: NotifyCostChannel): void {
    const krw = notifyUnitCostKrw(channel, this.o.krwPerUsd ?? NOTIFY_DEFAULT_KRW_PER_USD);
    this.#cost.inc({ provider, channel }, krw);
    this.#roll();
    this.#monthKrw += krw;
    this.#publishBudget();
  }
  budgetExhausted(): boolean {
    this.#roll();
    const budget = this.o.monthlyBudgetKrw ?? 0;
    return budget > 0 && this.#monthKrw >= budget;
  }
  /** 시험·보고용. 이번 달에 센 비용(원) */
  monthKrw(): number {
    this.#roll();
    return this.#monthKrw;
  }
  #roll(): void {
    const month = notifyMonthKeyKst((this.o.clock ?? Date.now)());
    if (month === this.#month) return;
    this.#month = month;
    this.#monthKrw = 0;
    this.#publishBudget();
  }
  #publishBudget(): void {
    const budget = this.o.monthlyBudgetKrw ?? 0;
    this.#budgetRatio.set(budget > 0 ? this.#monthKrw / budget : 0);
  }
}
