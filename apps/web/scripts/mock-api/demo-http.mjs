// 시연 목록의 처리기들이 함께 쓰는 도우미(로컬 전용)
import { HttpResponse } from 'msw';
import { answeringRejections, problemsFrom } from './shared/problem.ts';
import { withRequestOrigin } from './shared/request.ts';

const problem = problemsFrom({
  'already-reported': [409, '이미 신고한 후기입니다'],
  'cancel-deadline-passed': [409, '취소할 수 있는 때가 지났습니다'],
  'consent-required': [422, '배송 정보 제공 동의가 필요합니다'],
  'consent-version-outdated': [422, '동의 문안이 바뀌었습니다'],
  'contact-required': [422, '연락처를 등록해 주세요'],
  forbidden: [403, '본인이 쓴 글이나 산 표에만 할 수 있습니다'],
  'inquiry-body-invalid': [422, '제목과 내용의 길이를 확인해 주세요'],
  'inquiry-closed': [409, '닫힌 문의입니다'],
  'invalid-request': [400, '금액이 맞지 않습니다'],
  'merch-options-invalid': [422, '사이즈를 골라 주세요'],
  'merch-product-unavailable': [422, '주문할 수 없는 상품이 있습니다'],
  'merch-quantity-limit-exceeded': [422, '계정당 살 수 있는 수량을 넘었습니다'],
  'merch-sold-out': [409, '남은 수량이 모자랍니다'],
  'not-found': [404, '찾을 수 없습니다'],
  'order-expired': [409, '주문이 끝났습니다'],
  'payment-already-accepted': [409, '이미 접수했습니다'],
  'payment-attempt-mismatch': [409, '결제 시도가 맞지 않습니다'],
  'payment-not-accepted': [409, '결제를 접수하지 않았습니다'],
  'pickup-slot-unavailable': [422, '고를 수 없는 수령 시간대입니다'],
  'review-already-exists': [409, '이 회차의 후기를 이미 썼습니다'],
  'review-image-rejected': [422, '사진을 올릴 수 없습니다'],
  'review-invalid': [422, '별점과 10~1,000자의 내용을 확인해 주세요'],
  'review-not-eligible': [403, '공연이 끝난 뒤 이 회차를 예매하신 분만 후기를 쓸 수 있습니다'],
  'validation-failed': [400, '요청 값이 맞지 않습니다'],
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
