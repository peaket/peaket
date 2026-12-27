// SCR-042 소명의 실제 API 호출(openapi getMyBookingRestriction·listReclaimAppealRequests·createAppeal·listAppeals·getAppeal).
// gw-fan → core-svc support 모듈이 답한다. 이 파일을 쓰는 화면은 늦게 싣는다(첫 화면 JS 예산, docs/frontend.md §5.8).
// 401은 readFan이 한 번 갱신하고 다시 보낸다(docs/frontend.md §4.1). 오류 문구는 model/restriction-live.ts가 만든다.
import { apiKey } from '@peaket/api-client/query/key';
import { FRESHNESS } from '@peaket/api-client/query';
import { createAppeal, createFraudAppealRequestReceipt, getAppeal, getMyBookingRestriction, listAppeals, listFraudAppealRequests, listReclaimAppealRequests } from '@peaket/api-client/endpoints/support';
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { readFan } from '@/shared/api';
import { isUnauthorizedError } from '@/shared/api/refresh';
import { mapFraudLive } from '../model/fraud-live';
import { createAppealBody, mapAppeal, mapReclaimRequest, mapRestriction, type AppealLiveView, type AppealTarget, type BookingRestrictionLive, type ReclaimRequestLive } from '../model/restriction-live';

export interface AppealTargetData {
  restriction: BookingRestrictionLive;
  appeals: readonly AppealLiveView[];
  reclaims: readonly ReclaimRequestLive[];
}

/** 내 제한 상태·내가 낸 소명·받은 표의 회수 예고. 주소의 id가 무엇인지 화면이 이것으로 고르고, 기한이 걸려 있어 열 때마다 새로 묻는다 */
export const appealTargetQuery = queryOptions({
  queryKey: [...apiKey('/v1/booking-restrictions/me'), 'with-appeals'],
  queryFn: async ({ signal }): Promise<AppealTargetData> => {
    const [restriction, appeals, reclaims] = await Promise.all([
      readFan(() => getMyBookingRestriction({ signal })),
      readFan(() => listAppeals({ limit: 100 }, { signal })),
      readFan(() => listReclaimAppealRequests({ signal })),
    ]);
    const nowMs = Date.now();
    return { restriction: mapRestriction(restriction, nowMs), appeals: (appeals.items ?? []).map(mapAppeal), reclaims: reclaims.items.map((r) => mapReclaimRequest(r, nowMs)) };
  },
  ...FRESHNESS.decision,
});

/** 소명을 냈다. appeal은 서버가 가진 상태다 */
export const appealSubmitted = (client: QueryClient, appeal: AppealLiveView): void =>
  void client.setQueryData(appealTargetQuery.queryKey, (old) => old && { ...old, appeals: [appeal, ...old.appeals.filter((a) => a.appealId !== appeal.appealId)] });

/** 부정 예매 확인 요청 하나. 이 계정의 것이 아니면 null이다 */
export const fraudAppealQuery = (caseId: string) =>
  queryOptions({
    queryKey: [...apiKey('/v1/fraud-appeal-requests', { query: { limit: 100 } }), caseId],
    queryFn: async ({ signal }) => {
      const { items } = await readFan(() => listFraudAppealRequests({ limit: 100 }, { signal }));
      const found = (items as unknown as Record<string, unknown>[]).find((x) => x.caseId === caseId);
      return found ? mapFraudLive(found, Date.now()) : null;
    },
    ...FRESHNESS.decision,
  });

/** 요청을 실제로 보였다는 기록이다(ADR-0558). 남기지 못해도 화면은 그대로 쓰고, 다음에 열 때 다시 남긴다 */
export const recordFraudAppealSeen = (caseId: string): Promise<unknown> => readFan(() => createFraudAppealRequestReceipt(caseId)).catch(() => undefined);

/**
 * 소명을 낸다. 201 응답을 바로 쓰고, 이어서 GET /v1/appeals/{appealId}로 서버가 가진 상태를 다시 읽는다
 * (201과 조회가 다를 때 조회를 따른다). 조회가 일시 장애면 201 값으로 접수됨을 보인다.
 */
export async function submitAppeal(target: AppealTarget, text: string, idempotencyKey: string): Promise<AppealLiveView> {
  const appeal = mapAppeal(
    await readFan(() =>
      createAppeal(createAppealBody(target, text), {
        headers: { 'idempotency-key': idempotencyKey },
      }),
    ),
  );
  try {
    return mapAppeal(await readFan(() => getAppeal(appeal.appealId)));
  } catch (e) {
    if (isUnauthorizedError(e)) throw e;
    return appeal;
  }
}
