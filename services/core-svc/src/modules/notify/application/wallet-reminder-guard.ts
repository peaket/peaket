// F-06-1-wallet N-T19 ㉓: `WALLET_OPEN_REMINDER`를 보내기 직전에 다시 보는 가드(ADR-0438 결정 7·9, notify §4.15).
// 회차 상태·시작 시각·슬롯(첫 시도만), 현재 보유자·티켓 상태, 24H의 키 등록을 원천에서 다시 읽는다. 거절은 워커가 EXPIRED로 끝낸다.
// 생성자 입력은 `{ source, events, clock }` 하나다(계획 §15.3). 가드는 작업을 지우거나 바꾸지 않는다.
import type { Clock } from '@peaket/platform';
import type { NotificationEventDirectory } from '../domain/fan-notify-ports.js';
import type { NotificationJob } from '../domain/fan-notify-records.js';
import { WALLET_REMINDER_SLOTS, type WalletReminderGuard as WalletReminderGuardPort, type WalletReminderGuardResult, type WalletReminderSlot, type WalletReminderSource } from '../domain/wallet-reminder.js';
import { readWalletReminderCandidates } from './wallet-reminder-source-read.js';
import { walletReminderSlotAt } from './wallet-reminder-slots.js';

export interface WalletReminderGuardDeps {
  readonly source: WalletReminderSource;
  readonly events: Pick<NotificationEventDirectory, 'find'>;
  readonly clock: Clock;
}

const slotOf = (value: string): WalletReminderSlot | undefined => (WALLET_REMINDER_SLOTS as readonly string[]).includes(value) ? (value as WalletReminderSlot) : undefined;

/** `{eventId}:{slot}`을 가른다. 모양이 틀리면 가드를 세울 수 없어 event-changed로 닫는다 */
const targetOf = (targetId: string): { eventId: string; slot: WalletReminderSlot } | undefined => {
  const at = targetId.lastIndexOf(':');
  if (at <= 0) return undefined;
  const slot = slotOf(targetId.slice(at + 1));
  return slot ? { eventId: targetId.slice(0, at), slot } : undefined;
};

export class WalletReminderGuard implements WalletReminderGuardPort {
  constructor(private readonly d: WalletReminderGuardDeps) {}

  async recheck(job: NotificationJob, now: Date): Promise<WalletReminderGuardResult> {
    const target = targetOf(job.targetId);
    if (!target) return { allowed: false, reason: 'event-changed' };

    const event = await this.d.events.find(target.eventId);
    if (!event) return { allowed: false, reason: 'event-cancelled' };
    if (event.status === 'CANCELLED') return { allowed: false, reason: 'event-cancelled' };
    // 연기(POSTPONED)는 새 일정으로 다시 계산한 슬롯이 작업과 다르다. 같은 날짜 안의 연기(20:00→21:00)도 expiresAt 비교로 잡는다.
    // 새 일정으로 다시 만든 작업은 expiresAt이 새 시작 시각이라 통과한다(ADR-0451)
    if (event.startsAt.getTime() !== job.expiresAt.getTime()) return { allowed: false, reason: 'event-changed' };

    // 슬롯 비교는 첫 시도에서만 한다. 일시 실패로 다시 집힌 작업은 next_attempt_at이 재시도 시각으로 옮겨져 있어
    // 슬롯과 다른 것이 일정 바뀜이 아니다. 재시도에서도 위의 회차 상태·시작 시각과 아래 보유자·티켓·키는 다시 본다(notify §4.15)
    if (job.attempts === 0) {
      const slotAt = walletReminderSlotAt(event, target.slot);
      if (slotAt.getTime() !== job.nextAttemptAt.getTime()) return { allowed: false, reason: 'event-changed' };
    }

    const read = await readWalletReminderCandidates(this.d.source, event.eventId);
    const tickets = read.candidates.filter((c) => c.eventId === event.eventId && c.accountId === job.accountId && (c.status === 'ISSUED' || c.status === 'ACTIVE'));
    // 보유자가 바뀌었거나 티켓이 유효 상태가 아니면 이 계정에게 보낼 작업이 아니다
    if (tickets.length === 0) return { allowed: false, reason: 'ticket-changed' };
    // 24H는 그 묶음의 모든 표에 키가 등록됐으면 보내지 않는다
    if (target.slot === '24H' && tickets.every((t) => t.keyRegistered)) return { allowed: false, reason: 'key-registered' };

    return { allowed: true };
  }
}
