// 회차 준비 상태(GET /v1/ops/events/{eventId}/readiness): 단계·판매와 입장 시각·점검 항목.
// 셸(1분), 대시보드 입장 탭(30초), T-30분 점검(처음 값)이 한 질의를 나눠 쓴다. 저마다 주기를 걸어도 한 곳이 받으면 모두의 시계가
// 다시 시작하므로, 요청은 지금 열린 화면 가운데 가장 잦은 주기로만 나간다(docs/frontend.md §3.1.1).
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import { queryOptions } from '@tanstack/react-query';
import { readOps } from './ops-read';

export const readinessQuery = (eventId: string) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/events/{eventId}/readiness', { params: { eventId } }),
    queryFn: ({ signal }) => readOps((ops) => ops.getOpsEventReadiness(eventId, { signal })),
    ...FRESHNESS.account,
  });
