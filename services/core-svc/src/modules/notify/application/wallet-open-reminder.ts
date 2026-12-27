// F-06-1-wallet N-T19 ⑳~㉒: 월렛 열기 안내를 미리 잡아 두는 생산자(ADR-0438 결정 1·5·6, ADR-0451, notify §4.15).
// 회차 일정은 core event만 보고(starts_at·entry_opens_at), 대상은 ticket-svc 후보 조회(현재 보유자·ISSUED/ACTIVE·키 유무)로 받는다.
// 시각을 잡는 안내라 `nextAttemptAt`에 슬롯 시각을 적고 `expiresAt`은 회차 시작이다. 같은 슬롯은 인테이크 중복 키가 막는다.
// 연기(POSTPONED)된 회차는 새 시작 시각으로 슬롯을 다시 계산해 새 작업을 만들고, 중복 키에 그 슬롯 시각을 더한다(ADR-0451).
import type { Clock } from '@peaket/platform';
import type { NotificationEventDirectory, NotifyEvent } from '../domain/fan-notify-ports.js';
import {
  WALLET_REMINDER_GRACE_MS,
  WALLET_REMINDER_SLOTS,
  WALLET_REMINDER_WINDOW_MS,
  type WalletReminderCandidate,
  type WalletReminderSlot,
  type WalletReminderSource,
} from '../domain/wallet-reminder.js';
import type { NotificationIntake } from './notification-intake.js';
import { readWalletReminderCandidates } from './wallet-reminder-source-read.js';
import { walletReminderSlotAt } from './wallet-reminder-slots.js';

export interface WalletOpenReminderProducerDeps {
  readonly events: Pick<NotificationEventDirectory, 'listStartingBetween'>;
  readonly source: WalletReminderSource;
  readonly intake: Pick<NotificationIntake, 'notice'>;
  readonly clock: Clock;
  readonly log?: (line: Record<string, unknown>) => void;
}

export interface WalletOpenReminderRunResult {
  /** 이번에 고려한 계정·슬롯 수 */
  planned: number;
  /** 실제로 만든 채널 작업 수 */
  created: number;
  /** 중복 키로 막힌 채널 작업 수 */
  duplicate: number;
  /** 유예 밖·대상 아님으로 건너뛴 계정·슬롯 수 */
  skipped: number;
}

/** 안내를 만들 수 있는 슬롯 시각의 범위: 유예 시작(포함)부터 창의 끝(제외)까지 */
interface SlotWindow {
  readonly floorMs: number;
  readonly untilMs: number;
}

/** 슬롯의 문안. 허용 변수는 title·body·url뿐이다(fan-notify.ts) */
const noticeVarsOf = (slot: WalletReminderSlot): Record<string, string> => {
  if (slot === '24H') {
    return {
      title: '입장용 휴대폰 키를 등록해 주세요',
      body: '입장 24시간 전입니다. 월렛에서 입장용 키를 등록해 주세요.',
      url: '/my/tickets',
    };
  }
  if (slot === 'DAY') {
    return { title: '공연 당일입니다', body: '월렛에서 티켓을 열어 두세요.', url: '/my/tickets' };
  }
  return { title: '공연이 내일입니다', body: '월렛에서 티켓을 열어 두세요.', url: '/my/tickets' };
};

/**
 * `now..now+28시간` 안에 시작하는 회차를 보고, 계정·슬롯마다 EMAIL·SMS 작업을 만든다.
 * 같은 계정·회차의 여러 표는 한 통으로 묶고, `24H`는 그 묶음에 유효 키가 하나도 없을 때만 만든다.
 */
export class WalletOpenReminderProducer {
  #timer: NodeJS.Timeout | undefined;
  #running = false;

  constructor(private readonly d: WalletOpenReminderProducerDeps) {}

  start(intervalMs: number): void {
    if (this.#timer) return;
    this.#timer = setInterval(() => {
      if (this.#running) return;
      this.#running = true;
      void this.runOnce(new Date(this.d.clock.now()))
        .catch((e) => this.d.log?.({ kind: 'wallet-reminder-error', error: e instanceof Error ? e.message : String(e) }))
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

  async runOnce(now: Date): Promise<WalletOpenReminderRunResult> {
    const until = new Date(now.getTime() + WALLET_REMINDER_WINDOW_MS);
    const floorMs = now.getTime() - WALLET_REMINDER_GRACE_MS;
    const events = await this.d.events.listStartingBetween(now, until);
    const out: WalletOpenReminderRunResult = { planned: 0, created: 0, duplicate: 0, skipped: 0 };
    let accounts = 0;

    for (const event of events) {
      if (!this.#eligible(event, now)) continue;
      const read = await readWalletReminderCandidates(this.d.source, event.eventId);
      if (read.truncated) this.d.log?.({ kind: 'wallet-reminder-page-limit', eventId: event.eventId });
      const groups = groupByAccount(this.#validCandidates(event, read.candidates));
      accounts += groups.size;

      for (const [accountId, tickets] of groups) await this.#remindAccount(event, accountId, tickets, { floorMs, untilMs: until.getTime() }, out);
    }

    this.d.log?.({ kind: 'wallet-reminder-run', events: events.length, accounts, ...out });
    return out;
  }

  /** 한 계정의 한 회차 표 묶음에서 때가 맞는 슬롯마다 안내를 만든다 */
  async #remindAccount(event: NotifyEvent, accountId: string, tickets: readonly WalletReminderCandidate[], window: SlotWindow, out: WalletOpenReminderRunResult): Promise<void> {
    for (const slot of WALLET_REMINDER_SLOTS) {
      out.planned += 1;
      const slotAt = walletReminderSlotAt(event, slot);
      const outsideWindow = slotAt.getTime() < window.floorMs || slotAt.getTime() >= window.untilMs;
      // 24H 키 미등록 안내는 그 계정의 그 회차 묶음에 유효 키가 하나도 없을 때만 만든다
      if (outsideWindow || (slot === '24H' && tickets.some((t) => t.keyRegistered))) {
        out.skipped += 1;
        continue;
      }
      for (const channel of ['EMAIL', 'SMS'] as const) {
        const r = await this.d.intake.notice({
          kind: 'WALLET_OPEN_REMINDER',
          targetId: `${event.eventId}:${slot}`,
          accountId,
          channel,
          vars: noticeVarsOf(slot),
          nextAttemptAt: slotAt,
          expiresAt: event.startsAt,
          // 연기된 회차는 새 일정 시각을 중복 키에 더해 새 작업으로 만든다. 같은 일정의 SCHEDULED 작업 키는 그대로 둬
          // 배포 때 모든 대기 작업이 다시 적재되지 않게 한다(ADR-0451, notify §4.15)
          ...(event.status === 'POSTPONED' ? { dedupSuffix: String(slotAt.getTime()) } : {}),
        });
        if (r === 'created') out.created += 1;
        else out.duplicate += 1;
      }
    }
  }

  #eligible(event: NotifyEvent, now: Date): boolean {
    // 취소된 회차는 만들지 않는다. 연기된 회차는 새 일정 시각으로 다음 바퀴에 새 작업을 만든다(ADR-0451)
    return (event.status === 'SCHEDULED' || event.status === 'POSTPONED') && event.startsAt.getTime() > now.getTime();
  }

  /** 원천 계약 밖 값(REFUNDED 등)이 섞여 와도 상태·회차를 다시 거른다. 계정이 빈 행도 대상이 아니다 */
  #validCandidates(event: NotifyEvent, candidates: readonly WalletReminderCandidate[]): WalletReminderCandidate[] {
    return candidates.filter((c) => c.accountId !== '' && c.eventId === event.eventId && (c.status === 'ISSUED' || c.status === 'ACTIVE'));
  }
}

const groupByAccount = (candidates: readonly WalletReminderCandidate[]): Map<string, WalletReminderCandidate[]> => {
  const groups = new Map<string, WalletReminderCandidate[]>();
  for (const c of candidates) {
    const list = groups.get(c.accountId);
    if (list) list.push(c);
    else groups.set(c.accountId, [c]);
  }
  return groups;
};
