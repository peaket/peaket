// F-06-1-wallet 월렛 안내 후보 조회의 ticket DB 읽기(ADR-0438 결정 8).
// ticket을 유효 device_key(revoked_at IS NULL)와 왼쪽으로 잇고, 현재 보유자·ISSUED/ACTIVE·회차로 거른 뒤 ticket.id 오름차순 커서로 준다.
// 이메일·전화번호·결제자·좌석·회차 시각은 읽지 않는다. 회차 시각의 정본은 core event다.
// 인덱스: 이 질의에 쓸 색인은 지금 ticket_event_idx(event_id)뿐이다. 회차가 크면 (event_id, id) 색인이 도움이 된다(이 슬라이스에서는 마이그레이션을 만들지 않는다).
import type { Database } from '@peaket/platform';
import type { WalletReminderCandidateRepository, WalletReminderTicket } from '../../domain/wallet-reminder-candidates.js';

interface Row {
  ticket_id: string;
  account_id: string;
  key_registered: boolean;
  status: string;
}

const PAGE_SQL = `select t.id as ticket_id, t.account_id, (dk.id is not null) as key_registered, t.status
  from ticket t
  left join device_key dk on dk.ticket_id = t.id and dk.revoked_at is null
  where t.event_id = $1 and t.account_id is not null and t.paper_issued_at is null and t.status in ('ISSUED', 'ACTIVE')
    and ($2::uuid is null or t.id > $2::uuid)
  order by t.id limit $3`;

export class DrizzleWalletReminderCandidateRepository implements WalletReminderCandidateRepository {
  constructor(private readonly database: Database) {}

  async list(eventId: string, afterTicketId: string | null, limit: number): Promise<{ tickets: readonly WalletReminderTicket[]; nextCursor: string | null }> {
    // 다음 쪽이 있는지 알려고 한 건 더 읽는다
    const rows = (await this.database.pool.query(PAGE_SQL, [eventId, afterTicketId, limit + 1])).rows as Row[];
    const page = rows.slice(0, limit).map((r) => ({
      ticketId: r.ticket_id,
      accountId: r.account_id,
      keyRegistered: r.key_registered === true,
      status: r.status as WalletReminderTicket['status'],
    }));
    const last = page[page.length - 1];
    return { tickets: page, nextCursor: rows.length > limit && last ? last.ticketId : null };
  }
}
