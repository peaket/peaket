// 시연 목록의 처리기들이 함께 쓰는 도우미(로컬 전용)
import { HttpResponse } from 'msw';
import { answeringRejections, problemsFrom } from './shared/problem.ts';
import { withRequestOrigin } from './shared/request.ts';

const problem = problemsFrom({
  'already-reported': null,
  'cancel-deadline-passed': null,
  'consent-required': null,
  'consent-version-outdated': null,
  'contact-required': null,
  forbidden: null,
  'inquiry-body-invalid': null,
  'inquiry-closed': null,
  'invalid-request': null,
  'merch-options-invalid': null,
  'merch-product-unavailable': null,
  'merch-quantity-limit-exceeded': null,
  'merch-sold-out': null,
  'not-found': null,
  'order-expired': null,
  'payment-already-accepted': null,
  'payment-attempt-mismatch': null,
  'payment-not-accepted': null,
  'pickup-slot-unavailable': null,
  'review-already-written': null,
  'review-image-rejected': null,
  'review-invalid': null,
  'review-not-purchaser': null,
  'validation-failed': null,
});

/** 처리 함수가 준 값을 JSON으로 답하고(undefined면 204), 규칙이 던진 거절은 문제로 답한다. 함수가 Response를 주면 그대로 낸다 */
export const respond = (run, status = 200) =>
  answeringRejections(problem, async (info) => {
    const body = await run(info);
    if (body instanceof Response) return body;
    if (body === undefined) return new HttpResponse(null, { status: 204 });
    return HttpResponse.json(withRequestOrigin(body, info.request), { status });
  });

/** 목록 한 쪽(계약의 커서 목록). 커서는 다음 시작 자리를 감싼 불투명한 글이다 */
export function pageOf(request, items, defaultLimit, view = (x) => x) {
  const query = new URL(request.url).searchParams;
  const asked = Number(query.get('limit') ?? defaultLimit);
  const limit = Number.isInteger(asked) && asked >= 1 && asked <= 100 ? asked : defaultLimit;
  const from = Number(/^at:(\d+)$/.exec(Buffer.from(query.get('cursor') ?? '', 'base64url').toString('utf8'))?.[1] ?? 0);
  const next = from + limit;
  return { items: items.slice(from, next).map(view), nextCursor: next < items.length ? Buffer.from(`at:${next}`, 'utf8').toString('base64url') : null };
}
