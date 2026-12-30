// 공연예술통합전산망이 읽는 표 수의 purchase 쪽 유스케이스(R-T16 ⑮, F-07-16 G-1, ADR-0434 결정 6).
// reader가 회차별 판매/환급 표 수를 주고, 유스케이스는 두 목록을 eventId 오름차순으로 합친다.
// 날짜는 KST YYYY-MM-DD만 받는다. DB 세부(승인 주문·REFUNDED 전이)는 test-int가 본다.
import * as grpc from '@grpc/grpc-js';
import { describe, expect, test } from 'vitest';
import { GetDailyTicketCounts } from '../src/modules/booking/application/ticket-stats.js';
import type { InvitationCount, TicketStatsReader } from '../src/modules/booking/domain/ticket-stats.js';
import { ticketStatsHandlers } from '../src/modules/booking/inbound/ticket-stats.grpc.js';

const E1 = '0193a5f0-0000-7000-8000-0000000000e1';
const E2 = '0193a5f0-0000-7000-8000-0000000000e2';
const E3 = '0193a5f0-0000-7000-8000-0000000000e3';

class FakeReader implements TicketStatsReader {
  soldRows = new Map<string, number>();
  refundedRows = new Map<string, number>();
  invitationRows = new Map<string, InvitationCount>();
  asked: string[] = [];

  async sold(reportDate: string): Promise<ReadonlyMap<string, number>> {
    this.asked.push(`sold:${reportDate}`);
    return this.soldRows;
  }

  async refunded(reportDate: string): Promise<ReadonlyMap<string, number>> {
    this.asked.push(`refunded:${reportDate}`);
    return this.refundedRows;
  }

  async invitations(): Promise<ReadonlyMap<string, InvitationCount>> {
    return this.invitationRows;
  }
}

const make = () => {
  const reader = new FakeReader();
  return { reader, uc: new GetDailyTicketCounts({ reader }) };
};

describe('R-T16 ⑮ 표 수 조회의 purchase 쪽', () => {
  test('R-T16 ⑮ 판매·환급 표 수를 eventId 오름차순으로 합치고, 한쪽에 없는 회차는 0으로 채운다', async () => {
    const { reader, uc } = make();
    reader.soldRows = new Map([
      [E2, 2],
      [E1, 3],
    ]);
    reader.refundedRows = new Map([
      [E1, 1],
      [E2, 0],
      [E3, 2],
    ]);

    expect(await uc.execute({ reportDate: '2026-12-01' })).toEqual([
      { eventId: E1, soldCount: 3, refundedCount: 1 },
      { eventId: E2, soldCount: 2, refundedCount: 0 },
      { eventId: E3, soldCount: 0, refundedCount: 2 },
    ]);
    expect(reader.asked).toEqual(['sold:2026-12-01', 'refunded:2026-12-01']);
  });

  test('RS-T17 ② 초대권은 유료 표와 따로 싣고, 초대권만 나간 회차도 빠뜨리지 않는다', async () => {
    const { reader, uc } = make();
    reader.soldRows = new Map([[E1, 3]]);
    reader.invitationRows = new Map([
      [E1, { issued: 2, ended: 0 }],
      [E2, { issued: 0, ended: 1 }],
    ]);
    expect(await uc.execute({ reportDate: '2026-12-01' })).toEqual([
      { eventId: E1, soldCount: 3, refundedCount: 0, invitations: { issued: 2, ended: 0 } },
      { eventId: E2, soldCount: 0, refundedCount: 0, invitations: { issued: 0, ended: 1 } },
    ]);
  });

  test('R-T16 ⑮ 판매가 없던 날은 빈 목록이다', async () => {
    const { uc } = make();
    expect(await uc.execute({ reportDate: '2026-12-01' })).toEqual([]);
  });

  test('R-T16 ⑮ 판매만 있고 환급이 없으면 soldCount만 있고 refundedCount는 0이다', async () => {
    const { reader, uc } = make();
    reader.soldRows = new Map([[E2, 1]]);
    expect(await uc.execute({ reportDate: '2026-12-01' })).toEqual([{ eventId: E2, soldCount: 1, refundedCount: 0 }]);
  });

  test.each(['2026-12-01T00:00:00+09:00', '2026-2-01', '2026-02-30', ''])(
    'R-T16 ⑮ KST YYYY-MM-DD가 아닌 %j는 INVALID_ARGUMENT다',
    async (reportDate) => {
      const { reader, uc } = make();
      await expect(uc.execute({ reportDate })).rejects.toBeInstanceOf(RangeError);
      expect(reader.asked).toEqual([]);
    },
  );

  test('R-T16 ⑮ gRPC 처리기는 틀린 날짜를 INVALID_ARGUMENT로 답한다', async () => {
    let calls = 0;
    const handlers = ticketStatsHandlers(
      { getDaily: { execute: async () => { calls += 1; throw new RangeError('bad date'); } } },
      () => undefined,
    );
    const handler = handlers.GetDailyTicketCounts as unknown as (
      call: { request: Record<string, unknown> },
      cb: (e: { code?: number } | null) => void,
    ) => void;
    const error = await new Promise<{ code?: number } | null>((resolve) =>
      handler({ request: { report_date: '2026-2-01' } }, (e) => resolve(e)),
    );
    expect(error?.code).toBe(grpc.status.INVALID_ARGUMENT);
    expect(calls).toBe(1);
  });
});
