// 가짜 API의 찜·알림 신청·내 예매 제한 경로. 모두 로그인한 팬만 부른다
import { http, HttpResponse } from 'msw';
import type { Feature } from '../shared/feature.ts';
import { badRequest, plainProblem, problemsFrom } from '../shared/problem.ts';
import { fanOnly, type IsSignedIn, readJson, withRequestOrigin } from '../shared/request.ts';
import { bookingRestriction, subscriptionPage, subscriptionState, wishPage } from './rules.ts';

export type InterestOptions = {
  /** none | active | overdue | fraud */
  restriction: string;
  /** normal | limit(422) | busy(429) | ended(취소표만 410) */
  subscribe: string;
};
export const INTEREST_DEFAULTS: InterestOptions = { restriction: 'none', subscribe: 'normal' };

/** 이 팬이 찜한 공연과 켜 둔 알림. 시연 목록은 제 값으로 채운다 */
export type Interests = { wished: Set<string>; openAlerts: Set<string>; cancellationAlerts: Set<string> };

const ID = /^[A-Za-z0-9-]{1,64}$/;
const LIST_MAX = 50;
const problem = problemsFrom({
  'too-many-requests': [429, '요청이 너무 많습니다', 5],
  'subscription-limit': [422, '알림 신청 한도를 넘었습니다'],
  'sale-ended': [410, '판매가 끝난 회차입니다'],
});
const notFound = () => plainProblem(404, 'Not Found');
const noContent = () => new HttpResponse(null, { status: 204 });

export function createInterestsMock({ now, options, interests, isSignedIn }: { now: () => number; options: InterestOptions; interests: Interests; isSignedIn: IsSignedIn }): Feature {
  const { wished, openAlerts, cancellationAlerts } = interests;
  const signedIn = fanOnly(isSignedIn);
  const idsOf = (request: Request, name: string) => new URL(request.url).searchParams.get(name)?.split(',').filter((id) => ID.test(id)).slice(0, LIST_MAX);

  const changeWish = (change: (productionId: string) => void) =>
    signedIn<{ productionId: string }>(({ params }) => {
      if (!ID.test(params.productionId)) return notFound();
      change(params.productionId);
      return noContent();
    });

  return {
    handlers: [
      http.get('/v1/wishes', signedIn(({ request }) => HttpResponse.json(withRequestOrigin(wishPage('{MOCK}', wished, idsOf(request, 'productionIds')), request)))),
      http.put('/v1/productions/:productionId/wish', changeWish((id) => wished.add(id))),
      http.delete('/v1/productions/:productionId/wish', changeWish((id) => wished.delete(id))),

      http.get('/v1/subscriptions', signedIn(({ request }) => HttpResponse.json(subscriptionPage(idsOf(request, 'eventIds') ?? [], openAlerts, cancellationAlerts)))),

      http.post('/v1/events/:eventId/subscriptions', signedIn<{ eventId: string }>(async ({ request, params }) => {
        const { eventId } = params;
        if (!ID.test(eventId)) return notFound();
        const kind = (await readJson(request))?.kind;
        if (kind !== 'OPEN' && kind !== 'CANCELLATION') return badRequest();
        if (options.subscribe === 'busy') return problem('too-many-requests');
        if (options.subscribe === 'limit') return problem('subscription-limit');
        if (options.subscribe === 'ended' && kind === 'CANCELLATION') return problem('sale-ended');

        const alerts = kind === 'OPEN' ? openAlerts : cancellationAlerts;
        const status = alerts.has(eventId) ? 200 : 201;
        alerts.add(eventId);
        return HttpResponse.json(subscriptionState(eventId, openAlerts, cancellationAlerts), { status });
      })),

      http.delete('/v1/events/:eventId/subscriptions', signedIn<{ eventId: string }>(({ request, params }) => {
        if (!ID.test(params.eventId)) return notFound();
        const kind = new URL(request.url).searchParams.get('kind');
        (kind === 'CANCELLATION' ? cancellationAlerts : openAlerts).delete(params.eventId);
        return noContent();
      })),

      http.get('/v1/booking-restrictions/me', signedIn(() => HttpResponse.json(bookingRestriction(options.restriction, now()), { headers: { 'cache-control': 'private, no-store' } }))),
    ],
  };
}
