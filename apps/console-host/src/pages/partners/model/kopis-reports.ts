// SCR-065 [공연정보 전송]: 회차별 1일 전송 기록(FR-054, ADR-0679).
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import type { OpsKopisReport } from '@peaket/api-client/model';
import { infiniteQueryOptions } from '@tanstack/react-query';
import { cursorParam, nextCursorOf, readOps } from '@/shared/api/ops-read';

export function kopisReportsQuery(promoterId: string) {
  const query = { limit: 50 };
  return infiniteQueryOptions({
    queryKey: [...apiKey('/v1/ops/promoters/{promoterId}/kopis-reports', { params: { promoterId }, query }), 'pages'],
    queryFn: ({ pageParam, signal }) => readOps((ops) => ops.listOpsPromoterKopisReports(promoterId, { ...query, ...cursorParam(pageParam) }, { signal })),
    initialPageParam: null as string | null,
    getNextPageParam: nextCursorOf,
    select: ({ pages }) => pages.flatMap((p) => p.items),
    ...FRESHNESS.decision,
  });
}

export function reportStatusOf({ status, isLate }: Pick<OpsKopisReport, 'status' | 'isLate'>): { text: string; tone: string } {
  if (status === 'SENT') return isLate ? { text: '늦게 전송됨', tone: 'badge-warning' } : { text: '전송됨', tone: 'badge-success' };
  if (status === 'RETRYING') return { text: '다시 보내는 중', tone: 'badge-warning' };
  return { text: '하루 넘게 실패', tone: 'badge-danger' };
}

const FAILURES: Readonly<Record<string, string>> = {
  UNAVAILABLE: '전산망에 닿지 못함',
  TIMEOUT: '전산망이 제때 답하지 않음',
  REDIRECT: '전산망이 다른 주소로 돌림',
  REJECTED: '전산망이나 보내기 전 검사가 내용을 거절함',
  BAD_RESPONSE: '전산망의 답을 읽을 수 없음',
  NO_FACTS: '공연 정보에 꼭 필요한 항목이 없음',
};

export const failureTextOf = (code: string | null | undefined): string => (code ? (FAILURES[code] ?? '알 수 없는 까닭') : '');
