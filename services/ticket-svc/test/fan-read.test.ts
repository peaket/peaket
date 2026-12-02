// F-06-5 ticket 팬 읽기의 닉네임 가림·양도 방향 검사. 실제 개인정보가 아닌 가짜 계정만 쓴다.
import { describe, expect, test } from 'vitest';
import { FanTicketQuery, maskFanNickname, type FanTicketReads } from '../src/modules/ticket/index.js';

const A = '0194f065-0000-7000-8000-0000000000a1';
const B = '0194f065-0000-7000-8000-0000000000b1';

describe('F-06-5 ticket 팬 읽기', () => {
  test('양도 상대 닉네임은 첫 글자만 남긴다', () => {
    expect(maskFanNickname('받는사람')).toBe('받***');
    expect(maskFanNickname('')).toBeNull();
    expect(maskFanNickname(null)).toBeNull();
  });

  test('보낸·받은 양도를 가르고 상대 닉네임을 붙인다', async () => {
    const reads: FanTicketReads = {
      listTickets: async () => ({ items: [], nextCursor: null }),
      listTransfers: async (_ids, q) => ({
        items: [
          { offerId: 'offer-1', ticketId: 'ticket-1', direction: 'SENT', counterpartAccountId: B, status: 'OFFERED', createdAtMs: 2_000, closedAtMs: null, counterpartNicknameMasked: null },
          { offerId: 'offer-2', ticketId: 'ticket-2', direction: 'RECEIVED', counterpartAccountId: B, status: 'ACCEPTED', createdAtMs: 1_000, closedAtMs: 1_500, counterpartNicknameMasked: null },
        ],
        nextCursor: null,
      }),
    };
    const q = new FanTicketQuery({ reads, directory: { resolveMemberCode: async () => undefined, resolveNicknames: async () => new Map([[B, '받는사람']]) } });
    const page = await q.transfers([A], { after: null, limit: 10 });
    expect(page.items[0]).toMatchObject({ offerId: 'offer-1', direction: 'SENT', counterpartNicknameMasked: '받***' });
    expect(page.items[1]).toMatchObject({ offerId: 'offer-2', direction: 'RECEIVED', counterpartNicknameMasked: '받***' });
  });
});
