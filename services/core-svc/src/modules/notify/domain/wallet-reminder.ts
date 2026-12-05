// F-06-1-wallet N-T19 ⑳~㉓: 월렛 열기 안내 예약 생산자의 슬롯·후보·원천·가드 타입.
// 정본: docs/features/notify.md §4.15, docs/design/d5-screen-blueprint.md §9.1, ADR-0438, 계획 §15.
import type { NotificationJob } from './fan-notify-records.js';

/** 안내 세 갈래. D-1은 전날 18:00, DAY는 당일 아침, 24H는 입장 24시간 전 키 미등록이다 */
export type WalletReminderSlot = 'D-1' | 'DAY' | '24H';

export const WALLET_REMINDER_SLOTS: readonly WalletReminderSlot[] = ['D-1', 'DAY', '24H'];

/** 생산자가 대상으로 삼는 티켓 상태. 나머지 상태는 원천에서 와도 거른다 */
export type WalletReminderStatus = 'ISSUED' | 'ACTIVE';

/**
 * ticket-svc `TicketService.ListWalletReminderCandidates`가 주는 한 표.
 * 이메일·전화번호·결제자·좌석·회차 시각은 계약에 없다(ADR-0438 결정 8).
 */
export interface WalletReminderCandidate {
  ticketId: string;
  eventId: string;
  accountId: string;
  keyRegistered: boolean;
  status: WalletReminderStatus;
}

/** ticket-svc 후보 조회의 한 쪽. `nextCursor`가 null이면 마지막 쪽이다 */
export interface WalletReminderSource {
  list(eventId: string, cursor: string | null, limit: number): Promise<{
    candidates: readonly WalletReminderCandidate[];
    nextCursor: string | null;
  }>;
}

/** 발송 직전 재확인이 거절한 까닭. 로그·지표에는 `wallet-` 접두어를 붙인다 */
export type WalletReminderGuardReason = 'event-changed' | 'event-cancelled' | 'ticket-changed' | 'key-registered';

export type WalletReminderGuardResult = { allowed: true } | { allowed: false; reason: WalletReminderGuardReason };

/** 워커가 `WALLET_OPEN_REMINDER` 작업을 보내기 전에 부르는 재확인 포트 */
export interface WalletReminderGuard {
  recheck(job: NotificationJob, now: Date): Promise<WalletReminderGuardResult>;
}

/** 후보 조회 한 쪽의 최대 건수 [가정](ADR-0438 결정 8) */
export const WALLET_REMINDER_PAGE_LIMIT = 1_000;

/** 한 바퀴에 회차마다 읽는 최대 쪽 수 [가정](ADR-0438 결정 8) */
export const WALLET_REMINDER_MAX_PAGES = 20;

/** 생산자가 미리 보는 기간. `now..now+28시간` [가정](계획 §15.2) */
export const WALLET_REMINDER_WINDOW_MS = 28 * 60 * 60 * 1_000;

/** 슬롯이 이보다 이르면 지난 안내로 보고 건너뛴다 [가정](계획 §15.2) */
export const WALLET_REMINDER_GRACE_MS = 10 * 60 * 1_000;

/** 기본 주기 5분 [가정](계획 §15.2) */
export const WALLET_REMINDER_EVERY_MS = 300_000;
