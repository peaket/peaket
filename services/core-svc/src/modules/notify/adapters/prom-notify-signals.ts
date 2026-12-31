// F-06-8 예매 확정 알림 지표. F-06-9가 다시 보내기·문자 대체·비용·예산을, GAT-252 T1이 제공자 지표 일곱을 더했다.
// 지표는 registers: []로 만들고 register(registry)로 붙인다(PromOrderSignals와 같은 꼴).
// 예산 비율·제공자 게이지는 원장을 읽은 값이 있을 때만 set하고, 없으면 remove한다(0을 만들지 않는다).
import { Counter, Gauge, type Registry } from '@peaket/platform';
import { CANCEL_PHASES, DELAYED_PHASES, EXTRA_OPEN_PHASES, OPEN_PHASES, type BroadcastPhase } from '../domain/broadcast.js';
import type { BroadcastStat } from '../domain/broadcast-ports.js';
import { ALIMTALK_ALLOWED_KINDS, FAN_NOTICE_KINDS } from '../domain/fan-notify.js';
import type { NotifySignals, TextSkipReason } from '../domain/fan-notify-ports.js';
import type { NotifyProviderGaugeValues } from '../domain/notify-usage.js';
import { NOTIFY_DEFAULT_KRW_PER_USD, notifyUnitCostKrw, type NotifyCostChannel } from '../domain/notify-cost.js';

/** core-svc와 웹훅 발송 전용 파드(webhook-dispatcher/main.ts)가 같은 지표를 낸다 */
export const webhookDeadCounter = (): Counter => new Counter({ name: 'webhook_delivery_dead_total', help: '재시도를 다 써 DEAD가 된 파트너 웹훅 발송 수(1건이면 SEV3)', registers: [] });

export interface PromNotifySignalsOptions {
  /** SES 이메일 원화 환산에만 쓴다(PEAKET_NOTIFY_KRW_PER_USD, 기본 1,400) */
  krwPerUsd?: number;
  /** 예전 조립과 시험의 호환용. 지금 예산 판단은 NotifyBudgetGuard가 원장으로 한다 */
  clock?: () => number;
  /** 워커의 budgetExhausted()가 읽는 가드. 없으면 예산 차단 없음(false) */
  budget?: { budgetExhausted(): boolean };
  /** 발송 성공마다 예산 갱신을 앞당긴다(NotifyBudgetGuard.noteSend) */
  onSend?: () => void;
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
  readonly #webhookDead = webhookDeadCounter();
  readonly #suppressed = new Counter({
    name: 'notify_suppressed_total',
    help: '보내지 않기로 한 알림 수(not_confirmed·not_allowed)',
    labelNames: ['reason'] as const,
    registers: [],
  });
  readonly #adQuietHours = new Counter({ name: 'notify_ad_sent_quiet_hours_total', help: '21:00~08:00 KST에 나간 광고 수(늘 0이어야 한다)', registers: [] });
  readonly #tierMissing = new Counter({ name: 'notify_tier_name_missing_total', help: '등급 이름이 없어 좌석 N매로 적은 수', registers: [] });
  readonly #bookingNoInvalid = new Counter({ name: 'notify_booking_number_invalid_total', help: '예매번호가 없거나 모양이 틀려 작업을 만들지 않은 수(SEV3)', registers: [] });
  readonly #resend = new Counter({ name: 'notify_resend_total', help: 'CS 다시 보내기 결과', labelNames: ['result'] as const, registers: [] });
  readonly #cost = new Counter({ name: 'notify_cost_krw_total', help: '알림 발송 비용(원)', labelNames: ['provider', 'channel'] as const, registers: [] });
  readonly #budgetRatio = new Gauge({ name: 'notify_budget_ratio', help: '월 알림 예산 대비 쓴 비율(1이면 100%)', registers: [] });
  readonly #textSkipped = new Counter({ name: 'notify_text_skipped_total', help: '알림톡·문자를 건너뛴 수', labelNames: ['reason'] as const, registers: [] });
  readonly #smsFallback = new Counter({ name: 'notify_sms_fallback_total', help: '알림톡이 같은 요청에서 문자로 대체된 수', registers: [] });
  readonly #templateFallback = new Counter({ name: 'notify_template_fallback_total', help: '활성 알림톡 판이 없어 문자·이메일·웹 푸시로 대체한 수(ADR-0391 결정 7)', labelNames: ['reason'] as const, registers: [] });
  readonly #templateMappingMismatch = new Counter({
    name: 'notify_template_mapping_mismatch_total',
    help: '관제 장부와 서버 설정(PEAKET_SOLAPI_TEMPLATE_IDS)의 알림톡 템플릿 번호가 다른 수. 장부의 번호로 보낸다(ADR-0394 결정 4)',
    labelNames: ['kind', 'locale', 'reason'] as const,
    registers: [],
  });
  readonly #alimtalk = new Counter({ name: 'notify_alimtalk_responses_total', help: '알림톡 응답', labelNames: ['provider', 'result'] as const, registers: [] });
  // F-06-9 GAT-252 T1 제공자 지표 일곱(notify §11 '내는 곳이 아직 없는 지표'). 라벨은 없다
  readonly #sesQuotaUsedRatio = new Gauge({ name: 'notify_ses_quota_used_ratio', help: 'SES UTC 하루 보내기 쿼터 사용 비율', registers: [] });
  readonly #sesBounceRatio = new Gauge({ name: 'notify_ses_bounce_ratio', help: 'SES 최근 24시간 반송률', registers: [] });
  readonly #sesComplaintRatio = new Gauge({ name: 'notify_ses_complaint_ratio', help: 'SES 최근 24시간 스팸 신고율', registers: [] });
  readonly #solapiDailyQuotaRatio = new Gauge({ name: 'notify_solapi_daily_quota_ratio', help: 'Solapi KST 하루 보내기 한도 사용 비율', registers: [] });
  readonly #solapiBalanceMessages = new Gauge({ name: 'notify_solapi_balance_messages', help: 'Solapi에서 남아 보낼 수 있는 건수', registers: [] });
  readonly #solapiTemplateRejected = new Counter({ name: 'notify_solapi_template_rejected_total', help: 'Solapi 템플릿 반려·휴면으로 거절된 수', registers: [] });
  readonly #solapiIpDenied = new Counter({ name: 'notify_solapi_ip_denied_total', help: 'Solapi가 허용 IP 밖이라 거절한 수', registers: [] });
  readonly #solapiBalanceDenied = new Counter({ name: 'notify_solapi_balance_denied_total', help: 'Solapi가 잔액이 모자라 거절한 수(1건이면 SEV2)', registers: [] });
  // F-06-9-queue 알림 실패 CS 건 열기 대기열(notify §11 'CS 건 열기가 밀리지 않는다'). 게이지는 라벨 없음, 계수는 reason 하나
  readonly #csCaseOpen = new Gauge({ name: 'notify_cs_case_job_open', help: 'CS 건 열기 대기열의 처리 중(PENDING·RETRYING) 행 수', registers: [] });
  readonly #csCaseOldestOpen = new Gauge({ name: 'notify_cs_case_job_oldest_open_seconds', help: 'CS 건 열기 대기열에서 가장 오래된 처리 중 행의 나이(초, 만든 때부터)', registers: [] });
  readonly #csCaseDead = new Counter({ name: 'notify_cs_case_job_dead_total', help: 'CS 건 열기 대기열 행을 DEAD로 바꾼 수(1건이면 SEV3)', labelNames: ['reason'] as const, registers: [] });

  // 대량 발송(notify §11, ADR-0557)
  readonly #broadcastBehind = new Gauge({ name: 'notify_broadcast_behind_seconds', help: '보낼 때가 지났는데 맡지 않은 가장 오래된 조각의 나이(초)', labelNames: ['phase', 'event_id'] as const, registers: [] });
  readonly #broadcastProgress = new Gauge({ name: 'notify_broadcast_progress_ratio', help: '대량 발송에서 끝난 조각의 비율', labelNames: ['phase', 'event_id'] as const, registers: [] });
  readonly #broadcastExpired = new Counter({ name: 'notify_broadcast_expired_total', help: '쓸모 기한이 지나 보내지 못한 신청 수(1건이면 SEV3)', labelNames: ['phase'] as const, registers: [] });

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
    registry.registerMetric(this.#templateMappingMismatch);
    registry.registerMetric(this.#alimtalk);
    registry.registerMetric(this.#sesQuotaUsedRatio);
    registry.registerMetric(this.#sesBounceRatio);
    registry.registerMetric(this.#sesComplaintRatio);
    registry.registerMetric(this.#solapiDailyQuotaRatio);
    registry.registerMetric(this.#solapiBalanceMessages);
    registry.registerMetric(this.#solapiTemplateRejected);
    registry.registerMetric(this.#solapiIpDenied);
    registry.registerMetric(this.#solapiBalanceDenied);
    registry.registerMetric(this.#csCaseOpen);
    registry.registerMetric(this.#csCaseOldestOpen);
    registry.registerMetric(this.#csCaseDead);
    registry.registerMetric(this.#adQuietHours);
    registry.registerMetric(this.#webhookDead);
    registry.registerMetric(this.#broadcastBehind);
    registry.registerMetric(this.#broadcastProgress);
    registry.registerMetric(this.#broadcastExpired);
    for (const phase of [...OPEN_PHASES, 'OPEN_CANCELLED_EMAIL', ...DELAYED_PHASES, ...EXTRA_OPEN_PHASES, ...CANCEL_PHASES] as const) this.#broadcastExpired.inc({ phase }, 0);
    // 라벨 있는 계수는 처음 셀 때 1인 채로 나타나 increase()가 0이 된다. 0부터 내야 첫 DEAD 한 건에 경보가 울린다
    for (const kind of FAN_NOTICE_KINDS) this.#dead.inc({ kind }, 0);
    for (const kind of ALIMTALK_ALLOWED_KINDS) for (const reason of ['different', 'stopped'] as const) this.#templateMappingMismatch.inc({ kind, locale: 'ko', reason }, 0);
    for (const reason of ['max_attempts', 'rejected'] as const) this.#csCaseDead.inc({ reason }, 0);
    // 게이지는 만들기만 하면 0으로 보인다. 성공한 읽기가 있을 때만 시계열을 만들도록 지운다(0을 만들지 않는다)
    this.#budgetRatio.remove();
    this.#sesQuotaUsedRatio.remove();
    this.#sesBounceRatio.remove();
    this.#sesComplaintRatio.remove();
    this.#solapiDailyQuotaRatio.remove();
    this.#solapiBalanceMessages.remove();
    this.#csCaseOpen.remove();
    this.#csCaseOldestOpen.remove();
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
  webhookDead(): void {
    this.#webhookDead.inc();
  }
  latencyOverTarget(kind: string, channel: string, seconds: number): void {
    this.#latency.set({ kind, channel }, seconds);
    this.#slow.inc({ kind, channel });
  }
  suppressed(reason: 'not_confirmed' | 'deposit_settled' | 'not_allowed' | 'night' | 'channel' | 'event-changed' | 'quiet_ad' | 'no_ad_consent' | 'unsubscribed' | 'expired' | 'wallet-event-changed' | 'wallet-event-cancelled' | 'wallet-ticket-changed' | 'wallet-key-registered'): void {
    this.#suppressed.inc({ reason });
  }
  /** 끝난 발송의 값이 남지 않게 읽을 때마다 새로 적는다. 모든 파드가 같은 표를 읽어 같은 값을 낸다(경보는 max) */
  broadcastStats(stats: readonly BroadcastStat[]): void {
    this.#broadcastBehind.reset();
    this.#broadcastProgress.reset();
    for (const s of stats) {
      this.#broadcastBehind.set({ phase: s.phase, event_id: s.eventId }, s.behindSeconds);
      this.#broadcastProgress.set({ phase: s.phase, event_id: s.eventId }, s.progress);
    }
  }
  broadcastExpired(phase: BroadcastPhase, count: number): void {
    this.#broadcastExpired.inc({ phase }, count);
  }
  adSentQuietHours(): void {
    this.#adQuietHours.inc();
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
  textSkipped(reason: TextSkipReason): void {
    this.#textSkipped.inc({ reason });
  }
  smsFallback(): void {
    this.#smsFallback.inc();
  }
  templateFallback(reason: 'no_active'): void {
    this.#templateFallback.inc({ reason });
  }
  templateMappingMismatch(label: { readonly kind: string; readonly locale: string; readonly reason: 'different' | 'stopped' }): void {
    this.#templateMappingMismatch.inc(label);
  }
  alimtalkResponse(result: 'accepted' | 'fallback' | 'rejected' | 'retry'): void {
    this.#alimtalk.inc({ provider: 'solapi', result });
  }
  cost(provider: 'ses' | 'solapi', channel: NotifyCostChannel): void {
    this.#cost.inc({ provider, channel }, notifyUnitCostKrw(channel, this.o.krwPerUsd ?? NOTIFY_DEFAULT_KRW_PER_USD));
    this.o.onSend?.();
  }
  /** 결과 보고로 대체가 확정됐을 때 실제 채널 단가와 이미 센 알림톡 단가의 차액만 더한다 */
  costFallback(from: 'ALIMTALK', to: 'SMS' | 'LMS'): void {
    const krwPerUsd = this.o.krwPerUsd ?? NOTIFY_DEFAULT_KRW_PER_USD;
    const diff = notifyUnitCostKrw(to, krwPerUsd) - notifyUnitCostKrw(from, krwPerUsd);
    if (diff > 0) this.#cost.inc({ provider: 'solapi', channel: to }, diff);
    this.o.onSend?.();
  }
  /** 성공한 원장 스냅샷의 비율만 set한다. undefined(예산 끔·첫 실패)면 시계열을 지운다 */
  budgetRatio(value: number | undefined): void {
    if (value === undefined) this.#budgetRatio.remove();
    else this.#budgetRatio.set(value);
  }
  /** 제공자 게이지. 값이 없는 지표는 remove해 0인 시계열을 만들지 않는다 */
  providerUsage(values: NotifyProviderGaugeValues): void {
    this.#setOrRemove(this.#sesQuotaUsedRatio, values.sesQuotaUsedRatio);
    this.#sesBounceRatio.set(values.sesBounceRatio);
    this.#sesComplaintRatio.set(values.sesComplaintRatio);
    this.#setOrRemove(this.#solapiDailyQuotaRatio, values.solapiDailyQuotaRatio);
    this.#setOrRemove(this.#solapiBalanceMessages, values.solapiBalanceMessages);
  }
  solapiReject(kind: 'template' | 'ip' | 'balance'): void {
    if (kind === 'template') this.#solapiTemplateRejected.inc();
    else if (kind === 'balance') this.#solapiBalanceDenied.inc();
    else this.#solapiIpDenied.inc();
  }
  /** 대기열 게이지. undefined(읽기 실패)면 두 시계열을 지우고, 처리 중 행이 없으면(나이 null) 나이 시계열만 지운다 */
  csCaseQueue(stats: { open: number; oldestOpenSeconds: number | null } | undefined): void {
    if (stats === undefined) {
      this.#csCaseOpen.remove();
      this.#csCaseOldestOpen.remove();
      return;
    }
    this.#csCaseOpen.set(stats.open);
    this.#setOrRemove(this.#csCaseOldestOpen, stats.oldestOpenSeconds ?? undefined);
  }
  csCaseDead(reason: 'max_attempts' | 'rejected'): void {
    this.#csCaseDead.inc({ reason });
  }
  budgetExhausted(): boolean {
    return this.o.budget?.budgetExhausted() ?? false;
  }
  #setOrRemove(gauge: Gauge, value: number | undefined): void {
    if (value === undefined) gauge.remove();
    else gauge.set(value);
  }
}
