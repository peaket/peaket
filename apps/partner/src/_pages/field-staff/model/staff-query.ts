// SCR-037 회차의 현장 스태프 배정 명단 읽기(GAT-360, openapi listPartnerEventStaff). 이메일·계정 ID는 응답에도 없다.
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import { queryOptions } from '@tanstack/react-query';
import { OPERATIONS, partnerApi } from '@/shared/api';
import { staffRowsOf } from './live';

/** 배정 명단 전체. 초대·해제를 이 상태로 정하고 닉네임이 들어, 열 때마다 새로 읽고 떠나면 버린다 */
export const staffQuery = (eventId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/partner/events/{eventId}/staff', { params: { eventId } }),
    queryFn: async ({ signal }) => {
      const items: unknown[] = [];
      let cursor: string | null = null;
      // 한 쪽은 100명이다. 끝까지 읽어 명단이 잘린 것을 전부로 보이지 않는다
      do {
        const r: { items: unknown[]; nextCursor?: string | null } = await partnerApi().request(OPERATIONS.listPartnerEventStaff, { params: { eventId }, query: { limit: 100, ...(cursor ? { cursor } : {}) }, signal });
        items.push(...r.items);
        cursor = r.nextCursor && r.nextCursor !== cursor ? r.nextCursor : null;
      } while (cursor);
      return { items };
    },
    select: staffRowsOf,
    ...FRESHNESS.decision,
  });
