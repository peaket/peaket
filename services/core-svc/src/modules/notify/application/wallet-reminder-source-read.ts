// F-06-1-wallet ticket-svc 후보 조회를 쪽 단위로 읽는 공통 반복(생산자·가드가 같은 상한을 본다).
// 회차마다 1,000개 [가정]씩 20쪽 [가정]까지 읽고, 남으면 잘렸다고 알린다(ADR-0438 결정 8, 계획 §15.2).
import { WALLET_REMINDER_MAX_PAGES, WALLET_REMINDER_PAGE_LIMIT, type WalletReminderCandidate, type WalletReminderSource } from '../domain/wallet-reminder.js';

export interface WalletReminderCandidateRead {
  candidates: WalletReminderCandidate[];
  /** 20쪽을 읽고도 다음 커서가 남았다. 다음 바퀴에 이어 읽는다 */
  truncated: boolean;
}

export async function readWalletReminderCandidates(source: WalletReminderSource, eventId: string): Promise<WalletReminderCandidateRead> {
  const candidates: WalletReminderCandidate[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < WALLET_REMINDER_MAX_PAGES; page += 1) {
    const r = await source.list(eventId, cursor, WALLET_REMINDER_PAGE_LIMIT);
    candidates.push(...r.candidates);
    cursor = r.nextCursor;
    if (cursor === null) return { candidates, truncated: false };
  }
  return { candidates, truncated: true };
}
