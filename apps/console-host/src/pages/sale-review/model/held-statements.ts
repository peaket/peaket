// SCR-048 판매 중지된 공연의 '정산 보류 n건'(ADR-0123, d5 §7.9). 정산서 목록에서 이 공연의 회차만 센다.
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import type * as OpsEndpoints from '@peaket/api-client/endpoints/ops';
import { queryOptions } from '@tanstack/react-query';
import { readOps } from '@/shared/api/ops-read';

type SettlementPage = Pick<Awaited<ReturnType<typeof OpsEndpoints.listOpsSettlements>>['data'], 'items' | 'nextCursor'>;

const query = { kind: 'EVENT', status: 'HELD', limit: 100 } as const;

export const heldStatementsQuery = queryOptions({
  queryKey: apiKey('/v1/ops/settlements', { query }),
  queryFn: ({ signal }) => readOps((ops) => ops.listOpsSettlements(query, { signal })),
  ...FRESHNESS.decision,
});

/** 서버가 준 만큼에서 센다. 뒤에 더 있으면 '이상'을 붙인다. 아직 모르거나 하나도 없으면 null */
export function heldStatementsText(page: SettlementPage | undefined, eventIds: readonly string[]): string | null {
  const held = (page?.items ?? []).filter((s) => s.holdReason === 'SALE_SUSPENDED' && s.eventId !== undefined && eventIds.includes(s.eventId)).length;
  if (held === 0) return null;
  return `지금 보류한 정산서 ${held}건${page?.nextCursor ? ' 이상' : ''}`;
}
