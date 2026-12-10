// SCR-042 예매 제한 소명의 실제 API 호출(openapi getMyBookingRestriction·createAppeal·listAppeals·getAppeal).
// gw-fan → core-svc support 모듈이 답한다. api-client 실행부는 늦게 가져온다(첫 화면 JS 예산, docs/frontend.md §5.8).
// 401은 withFanRefresh가 한 번 갱신하고 다시 보낸다(docs/frontend.md §4.1). 오류 문구는 model/restriction-live.ts가 만든다.
import { ensureBrowserApi, fanApiAvailable, withFanRefresh } from '@/shared/api';
import { isUnauthorizedError } from '@/shared/api/refresh';
import { createRestrictionAppealBody, mapAppeal, mapRestriction, type AppealLiveView, type BookingRestrictionLive } from '../model/restriction-live';

export interface AppealTargetData {
  restriction: BookingRestrictionLive;
  appeals: readonly AppealLiveView[];
}

/** 부를 수 없는 배선(API 주소 없음·서버 렌더)을 503 꼴로 만들어 화면이 '잠시 뒤'로 답하게 한다 */
function unavailable(): Error & { status: number; type: string } {
  return Object.assign(new Error('지금은 소명을 볼 수 없습니다'), {
    status: 503,
    type: 'https://peaket.example/problems/config-unavailable',
  });
}

function assertBrowserApi(): void {
  if (!ensureBrowserApi() || !fanApiAvailable()) throw unavailable();
}

/** 내 제한 상태와 내가 낸 소명 목록을 함께 읽는다. 주소의 id가 제한인지 소명인지 화면이 이것으로 고른다 */
export async function loadAppealTarget(nowMs: number = Date.now()): Promise<AppealTargetData> {
  assertBrowserApi();
  const support = await import('@peaket/api-client/endpoints/support');
  const [restriction, appeals] = await Promise.all([
    withFanRefresh(() => support.getMyBookingRestriction()),
    withFanRefresh(() => support.listAppeals({ limit: 100 })),
  ]);
  return {
    restriction: mapRestriction(restriction.data, nowMs),
    appeals: (appeals.data.items ?? []).map(mapAppeal),
  };
}

/**
 * 제한 소명을 낸다. 201 응답을 바로 쓰고, 이어서 GET /v1/appeals/{appealId}로 서버가 가진 상태를 다시 읽는다
 * (201과 조회가 다를 때 조회를 따른다). 조회가 일시 장애면 201 값으로 접수됨을 보인다.
 */
export async function submitRestrictionAppeal(targetId: string, text: string, idempotencyKey: string): Promise<AppealLiveView> {
  assertBrowserApi();
  const support = await import('@peaket/api-client/endpoints/support');
  const created = await withFanRefresh(() =>
    support.createAppeal(createRestrictionAppealBody(targetId, text), {
      headers: { 'idempotency-key': idempotencyKey },
    }),
  );
  const appeal = mapAppeal(created.data);
  try {
    const stored = await withFanRefresh(() => support.getAppeal(appeal.appealId));
    return mapAppeal(stored.data);
  } catch (e) {
    if (isUnauthorizedError(e)) throw e;
    return appeal;
  }
}
