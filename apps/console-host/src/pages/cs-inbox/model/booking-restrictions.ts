// SCR-045 예매 제한 중인 계정의 목록과 풀기(POL-038 ⑤, ADR-0679).
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import { infiniteQueryOptions, type QueryClient } from '@tanstack/react-query';
import { cursorParam, failureOf, nextCursorOf, readOps } from '@/shared/api/ops-read';

const RESTRICTIONS = '/v1/ops/booking-restrictions';

export function bookingRestrictionsQuery() {
  const query = { limit: 50 };
  return infiniteQueryOptions({
    queryKey: [...apiKey(RESTRICTIONS, { query }), 'pages'],
    queryFn: ({ pageParam, signal }) => readOps((ops) => ops.listOpsBookingRestrictions({ ...query, ...cursorParam(pageParam) }, { signal })),
    initialPageParam: null as string | null,
    getNextPageParam: nextCursorOf,
    select: ({ pages }) => pages.flatMap((p) => p.items),
    ...FRESHNESS.decision,
  });
}
export const bookingRestrictionsChanged = (client: QueryClient): Promise<void> => client.invalidateQueries({ queryKey: apiKey(RESTRICTIONS) });

export const RESTRICTION_REASONS: Readonly<Record<string, string>> = { ABUSE: '취소·양도 남용', FRAUD: '부정 예매' };

/** 풀기가 실패한 까닭을 사람이 할 일로 적는다 */
export function liftErrorOf(e: unknown): string {
  const { type, status } = failureOf(e);
  if (type === 'booking-restriction-ended') return '이미 끝났거나 다른 사람이 먼저 푼 제한입니다. 목록을 새로 불러왔습니다';
  if (type === 'booking-restriction-needs-case') return '부정 예매로 건 제한은 조사 사건에서 두 사람이 풉니다';
  if (type === 'reauth-required') return '다시 인증하고 한 번 더 눌러 주세요';
  if (status === 503) return '예매를 막는 서버에 닿지 못했습니다. 잠시 뒤 다시 누르면 이어서 풉니다';
  return '예매 제한을 풀지 못했습니다. 잠시 뒤 다시 시도해 주세요';
}
