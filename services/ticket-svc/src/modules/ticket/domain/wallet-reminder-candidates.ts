// F-06-1-wallet ticket-svc 후보 조회의 포트·행 타입(domain). 유스케이스와 DB 어댑터가 이 파일만 본다.
// 응답 네 칸(ticketId·accountId·keyRegistered·status)에 이메일·전화번호·결제자·좌석은 없다(ADR-0438 결정 8).
export interface WalletReminderTicket {
  ticketId: string;
  accountId: string;
  keyRegistered: boolean;
  status: 'ISSUED' | 'ACTIVE';
}

export interface WalletReminderCandidateRepository {
  list(eventId: string, afterTicketId: string | null, limit: number): Promise<{
    tickets: readonly WalletReminderTicket[];
    nextCursor: string | null;
  }>;
}

/** 한 쪽의 최대 건수 [가정](ADR-0438 결정 8) */
export const WALLET_REMINDER_CANDIDATE_LIMIT_MAX = 1_000;
