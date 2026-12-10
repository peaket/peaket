// F-06-1-wallet N-T19 ㉔: ticket-svc 월렛 안내 후보 조회.
// 정본: docs/features/notify.md §4.15, ADR-0438 결정 8, 계획 docs/review/plans/F-06-1-wallet.md §15.4.
// 가짜는 경계인 WalletReminderCandidateRepository 하나뿐이다. 실제 PostgreSQL의 회차·상태·키 조건은
// 계획 §15.5대로 CI 통합 잡이 본다.
import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';

interface WalletReminderTicket {
  ticketId: string;
  accountId: string;
  keyRegistered: boolean;
  status: 'ISSUED' | 'ACTIVE';
}

interface RepoPage {
  tickets: readonly WalletReminderTicket[];
  nextCursor: string | null;
}

type RepoCall = { eventId: string; afterTicketId: string | null; limit: number };

/** 후보 저장소 대역(다른 계층 경계). 시험이 정한 쪽만 돌려주고 받은 인자를 그대로 남긴다 */
class FakeCandidateRepository {
  readonly calls: RepoCall[] = [];
  readonly pages = new Map<string, RepoPage>();

  put(eventId: string, afterTicketId: string | null, page: RepoPage): void {
    this.pages.set(`${eventId}|${afterTicketId ?? ''}`, page);
  }

  async list(eventId: string, afterTicketId: string | null, limit: number): Promise<RepoPage> {
    this.calls.push({ eventId, afterTicketId, limit });
    return this.pages.get(`${eventId}|${afterTicketId ?? ''}`) ?? { tickets: [], nextCursor: null };
  }
}

interface CandidateList {
  candidates: readonly WalletReminderTicket[];
  nextCursor: string | null;
}

type CandidateQuery = {
  list(input: { eventId: string; cursor: string | null; limit: number }): Promise<CandidateList>;
};

/** 구현 전 트리에는 후보 조회 모듈이 없다. 동적 가져오기라 수집이 아니라 시험 실행에서 까닭이 드러난다 */
async function loadQuery(): Promise<new (repo: FakeCandidateRepository) => CandidateQuery> {
  const url = new URL('../src/modules/ticket/application/wallet-reminder-candidates.ts', import.meta.url).href;
  let mod: Record<string, unknown>;
  try {
    mod = (await import(/* @vite-ignore */ url)) as Record<string, unknown>;
  } catch (e) {
    throw new Error(`월렛 안내 후보 조회 모듈이 아직 없다: ${e instanceof Error ? e.message : String(e)}`);
  }
  expect(mod.ListWalletReminderCandidates, '월렛 안내 후보 조회 모듈이 아직 없다').toBeTypeOf('function');
  return mod.ListWalletReminderCandidates as new (repo: FakeCandidateRepository) => CandidateQuery;
}

describe('N-T19 ㉔ ticket-svc 월렛 안내 후보 조회', () => {
  test('N-T19 ㉔ 회차 필터·커서·현재 보유자·키 유무·ISSUED/ACTIVE를 그대로 넘기고 limit 1,000을 쓴다', async () => {
    const Query = await loadQuery();
    const repo = new FakeCandidateRepository();
    const eventId = randomUUID();
    const holder = randomUUID();
    const issued = { ticketId: randomUUID(), accountId: holder, keyRegistered: true, status: 'ISSUED' as const };
    const active = { ticketId: randomUUID(), accountId: holder, keyRegistered: false, status: 'ACTIVE' as const };
    repo.put(eventId, null, { tickets: [issued, active], nextCursor: active.ticketId });
    repo.put(eventId, active.ticketId, { tickets: [], nextCursor: null });
    const query = new Query(repo);

    const first = await query.list({ eventId, cursor: null, limit: 1_000 });

    expect(repo.calls).toEqual([{ eventId, afterTicketId: null, limit: 1_000 }]);
    expect(first).toEqual({ candidates: [issued, active], nextCursor: active.ticketId });

    // 다음 쪽은 앞 쪽의 nextCursor를 afterTicketId로 넘긴다
    const second = await query.list({ eventId, cursor: active.ticketId, limit: 1_000 });
    expect(repo.calls[1]).toEqual({ eventId, afterTicketId: active.ticketId, limit: 1_000 });
    expect(second).toEqual({ candidates: [], nextCursor: null });
  });

  test('N-T19 ㉔ 후보 응답에 이메일·전화번호·결제자·좌석을 싣지 않는다', async () => {
    const Query = await loadQuery();
    const repo = new FakeCandidateRepository();
    const eventId = randomUUID();
    const holder = randomUUID();
    const payer = randomUUID();
    const leaky = {
      ticketId: randomUUID(),
      accountId: holder,
      keyRegistered: false,
      status: 'ACTIVE' as const,
      // 저장소가 실수로 더 실어도 응답 모양은 네 칸(ticketId·accountId·keyRegistered·status)뿐이다
      email: 'fan@example.com',
      phone: '+821012345678',
      payerAccountId: payer,
      seatLabel: 'A-12',
    };
    repo.put(eventId, null, { tickets: [leaky], nextCursor: null });
    const query = new Query(repo);

    const page = await query.list({ eventId, cursor: null, limit: 1_000 });

    expect(page.candidates).toEqual([{ ticketId: leaky.ticketId, accountId: holder, keyRegistered: false, status: 'ACTIVE' }]);
    const written = JSON.stringify(page);
    for (const pii of ['fan@example.com', '+821012345678', payer, 'A-12']) expect(written).not.toContain(pii);
  });
});
