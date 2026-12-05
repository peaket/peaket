// F-06-1-wallet N-T19 ㉔: ticket-svc 월렛 안내 후보 조회(회차 단위, ADR-0438 결정 8, notify §4.15).
// 현재 보유자(account_id)와 ISSUED·ACTIVE 표만, 유효 device_key가 있는지와 함께 커서로 준다.
// 응답은 ticketId·accountId·keyRegistered·status 네 칸뿐이다. 이메일·전화번호·결제자·좌석은 저장소가 더 실어도 버린다.
import { TicketInputError } from '../domain/ticket.js';
import {
  WALLET_REMINDER_CANDIDATE_LIMIT_MAX,
  type WalletReminderCandidateRepository,
  type WalletReminderTicket,
} from '../domain/wallet-reminder-candidates.js';

export { WALLET_REMINDER_CANDIDATE_LIMIT_MAX } from '../domain/wallet-reminder-candidates.js';
export type { WalletReminderCandidateRepository, WalletReminderTicket } from '../domain/wallet-reminder-candidates.js';

export interface WalletReminderCandidatePage {
  candidates: readonly WalletReminderTicket[];
  nextCursor: string | null;
}

export class ListWalletReminderCandidates {
  constructor(private readonly repo: WalletReminderCandidateRepository) {}

  async list(input: { eventId: string; cursor: string | null; limit: number }): Promise<WalletReminderCandidatePage> {
    if (typeof input.eventId !== 'string' || input.eventId.trim() === '') throw new TicketInputError('event_id가 필요합니다');
    if (!Number.isInteger(input.limit) || input.limit < 1 || input.limit > WALLET_REMINDER_CANDIDATE_LIMIT_MAX) {
      throw new TicketInputError(`limit은 1~${WALLET_REMINDER_CANDIDATE_LIMIT_MAX}이어야 합니다`);
    }
    const cursor = typeof input.cursor === 'string' && input.cursor !== '' ? input.cursor : null;
    const page = await this.repo.list(input.eventId, cursor, input.limit);
    return {
      // 저장소가 실수로 더 실어도 응답 모양은 네 칸뿐이다
      candidates: page.tickets.map((t) => ({ ticketId: t.ticketId, accountId: t.accountId, keyRegistered: t.keyRegistered, status: t.status })),
      nextCursor: page.nextCursor,
    };
  }
}
