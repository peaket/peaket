// 좌석 화면의 안내 → 화면 문구(docs/design/d5-screen-blueprint.md §5.10·§9.2). node --test가 바로 부르게 화면 부품과 나눠 둔다.
import type { BookingNotice } from './booking-machine';

export function noticeText(n: BookingNotice, limit: number): string {
  switch (n.kind) {
    case 'lost':
      return n.suggested.length > 0 ? `이 좌석은 방금 다른 분이 선택했습니다. 가까운 좌석: ${n.suggested.join(', ')}` : '이 좌석은 방금 다른 분이 선택했습니다';
    case 'recent':
      return n.availableAt ? `방금 놓은 좌석은 ${Math.max(1, Math.ceil((Date.parse(n.availableAt) - Date.now()) / 1000))}초 뒤에 다시 고를 수 있습니다` : '방금 놓은 좌석은 잠시 뒤에 다시 고를 수 있습니다';
    case 'limit':
      return `한 공연에서 최대 ${limit}매까지 구매할 수 있습니다`;
    case 'sale-policy':
      if (n.reason === 'PRESALE_ONLY') return '지금은 선예매 대상만 예매할 수 있습니다';
      if (n.reason === 'GRADE_NOT_ON_SALE') return '이 등급은 지금 예매할 수 없습니다. 다른 등급의 좌석을 골라 주세요';
      return '지금은 이 좌석을 예매할 수 없습니다. 다른 좌석을 골라 주세요';
    case 'expired':
      return '홀드 시간이 끝나 좌석이 풀렸습니다. 요금은 청구되지 않습니다';
    case 'released':
      return '좌석을 놓았습니다. 방금 놓은 좌석은 30초 뒤에 다시 고를 수 있습니다';
    case 'in-payment':
      return '결제가 진행 중이라 좌석을 놓거나 시간을 늘릴 수 없습니다';
    case 'recent-pick':
      return `방금 놓은 좌석은 ${Math.max(1, Math.ceil((n.until - Date.now()) / 1000))}초 뒤에 다시 고를 수 있습니다`;
    default:
      return '요청을 처리하지 못했습니다. 다시 시도해 주세요';
  }
}
