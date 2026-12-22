// F-06-3-notice 파트너 알림 발송 워커. 팬 메일과 같은 스위치·간격·묶음 크기·임대·최대 시도·다시 보내는 간격·
// 메일 전송기 인스턴스를 쓴다(초당 한도가 둘로 갈라지지 않는다). 받는 주소는 보낼 때 판매자 정보에서 읽는다.
// 정본: docs/features/notify.md §4.16·§10, docs/security/asvs/notify.md 'F-06-3-notice', ADR-0468, ADR-0518.
import type { Clock } from '@peaket/platform';
import {
  NOTIFY_LEASE_BATCH,
  NOTIFY_LEASE_MS,
  NOTIFY_LOCAL_LIMIT_DEFER_MS,
  NOTIFY_MAX_ATTEMPTS,
  NOTIFY_ROUND_INTERVAL_MS,
  notificationRetryDelayMs,
} from '../domain/fan-notify.js';
import { isLocalRateLimited, MailTransportError, type MailTransport } from '../domain/fan-notify-ports.js';
import { partnerNoticeMessage, type PartnerNotice, type PartnerNoticeResult, type PartnerNoticeStore } from '../domain/partner-notice.js';

export interface PartnerNotificationWorkerDeps {
  readonly store: PartnerNoticeStore;
  readonly clock: Clock;
  readonly mail: MailTransport;
  readonly log?: (line: Record<string, unknown>) => void;
}

export class PartnerNotificationWorker {
  #timer: NodeJS.Timeout | undefined;
  #running = false;

  constructor(private readonly d: PartnerNotificationWorkerDeps) {}

  start(intervalMs = NOTIFY_ROUND_INTERVAL_MS): void {
    if (this.#timer) return;
    this.#timer = setInterval(() => {
      if (this.#running) return;
      this.#running = true;
      void this.processRound(new Date(this.d.clock.now()))
        .catch((e) => this.d.log?.({ kind: 'notify-partner-worker', error: errorNameOf(e) }))
        .finally(() => {
          this.#running = false;
        });
    }, intervalMs);
    this.#timer.unref?.();
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = undefined;
  }

  /** 보낼 때가 된 행을 50개씩 이어 집어 보낸다. 집은 행은 120초 임대로 다른 워커와 겹치지 않는다 */
  async processRound(now: Date): Promise<void> {
    // 긴급 공지는 한 번에 판매자 수만큼 쌓인다. 바퀴가 임대보다 길어져도 뒤 묶음의 임대·기한이 지난 시각으로 재이지 않게
    // 묶음마다 흐른 시간을 더한다(지난 임대를 주면 다른 파드가 같은 메일을 또 보낸다)
    const startedAtMs = this.d.clock.now();
    for (;;) {
      const at = new Date(now.getTime() + (this.d.clock.now() - startedAtMs));
      const due = await this.d.store.leaseDue(at, NOTIFY_LEASE_BATCH, NOTIFY_LEASE_MS);
      for (const row of due) await this.#one(row, at);
      if (due.length < NOTIFY_LEASE_BATCH) break;
    }
  }

  async #one(row: PartnerNotice, now: Date): Promise<void> {
    try {
      if (now.getTime() >= row.expiresAt.getTime()) {
        await this.#record(row, { status: 'EXPIRED', attempts: row.attempts, nextAttemptAt: row.nextAttemptAt, lastError: row.lastError, providerMessageId: null, finishedAt: now });
        this.d.log?.({ kind: 'notify-partner-dead', dedupKey: row.dedupKey, status: 'EXPIRED', reason: 'expired' });
        return;
      }
      const seller = await this.d.store.promoterEmail(row.promoterId);
      const email = seller?.email?.trim() ?? '';
      if (!email) {
        await this.#retry(row, now, 'no-email');
        return;
      }
      const msg = partnerNoticeMessage(row);
      try {
        const sent = await this.d.mail.send({
          to: email,
          subject: msg.subject,
          body: msg.body,
          headers: { 'content-type': 'text/plain; charset=utf-8' },
          messageKey: row.dedupKey,
        });
        await this.#record(row, { status: 'SENT', attempts: row.attempts + 1, nextAttemptAt: now, lastError: null, providerMessageId: sent.providerMessageId ?? null, finishedAt: now });
        this.d.log?.({ kind: 'notify-partner-sent', dedupKey: row.dedupKey, status: 'SENT' });
      } catch (e) {
        if (isLocalRateLimited(e)) {
          await this.#record(row, {
            status: row.status,
            attempts: row.attempts,
            nextAttemptAt: new Date(now.getTime() + NOTIFY_LOCAL_LIMIT_DEFER_MS),
            lastError: row.lastError,
            providerMessageId: null,
            finishedAt: null,
          });
          this.d.log?.({ kind: 'notify-partner-deferred', dedupKey: row.dedupKey, status: row.status });
          return;
        }
        const err = e instanceof MailTransportError ? e : new MailTransportError('RETRYABLE', 'transport-error');
        if (err.kind === 'PERMANENT') {
          const attempts = row.attempts + 1;
          await this.#record(row, { status: 'DEAD', attempts, nextAttemptAt: row.nextAttemptAt, lastError: 'permanent', providerMessageId: null, finishedAt: now });
          this.d.log?.({ kind: 'notify-partner-dead', dedupKey: row.dedupKey, status: 'DEAD', reason: 'permanent' });
          return;
        }
        await this.#retry(row, now, err.kind === 'UNKNOWN' ? 'unknown' : 'retryable', err.retryAfterMs);
      }
    } catch (e) {
      // 저장소·조립 오류의 원문은 로그에 남기지 않는다. 임대가 끝나면 다음 바퀴가 다시 집는다
      this.d.log?.({ kind: 'notify-partner-worker', dedupKey: row.dedupKey, error: errorNameOf(e) });
    }
  }

  async #retry(row: PartnerNotice, now: Date, reason: 'no-email' | 'retryable' | 'unknown', retryAfterMs?: number): Promise<void> {
    const attempt = row.attempts + 1;
    if (attempt >= NOTIFY_MAX_ATTEMPTS) {
      await this.#record(row, { status: 'DEAD', attempts: attempt, nextAttemptAt: row.nextAttemptAt, lastError: reason, providerMessageId: null, finishedAt: now });
      this.d.log?.({ kind: 'notify-partner-dead', dedupKey: row.dedupKey, status: 'DEAD', reason });
      return;
    }
    const delay = Math.max(notificationRetryDelayMs(attempt), retryAfterMs ?? 0);
    const next = new Date(now.getTime() + delay);
    if (next.getTime() >= row.expiresAt.getTime()) {
      await this.#record(row, { status: 'EXPIRED', attempts: attempt, nextAttemptAt: next, lastError: reason, providerMessageId: null, finishedAt: now });
      this.d.log?.({ kind: 'notify-partner-dead', dedupKey: row.dedupKey, status: 'EXPIRED', reason });
      return;
    }
    await this.#record(row, { status: 'RETRYING', attempts: attempt, nextAttemptAt: next, lastError: reason, providerMessageId: null, finishedAt: null });
    this.d.log?.({ kind: 'notify-partner-retry', dedupKey: row.dedupKey, status: 'RETRYING', attempt, reason });
  }

  async #record(row: PartnerNotice, result: PartnerNoticeResult): Promise<void> {
    await this.d.store.record(row, result);
  }
}

/** 로그에 남기는 오류 이름. 원문 메시지는 남기지 않는다 */
const errorNameOf = (e: unknown): string => {
  const raw = e instanceof Error ? e.name : 'unknown';
  return /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(raw) ? raw : 'unknown';
};
