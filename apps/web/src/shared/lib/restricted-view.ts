// 시야 제한석을 알리는 글(ADR-0720 결정 1). 좌석 화면부터 예매 확인서까지 같은 글을 쓴다.
export interface SeatWithView {
  label?: string;
  /** 시야 제한 좌석에만 있다 */
  restrictedView?: boolean;
}

/** 시야 제한 좌석이 없으면 null */
export function restrictedViewNotice(seats: readonly SeatWithView[]): string | null {
  const labels = seats.filter((s) => s.restrictedView).map((s) => s.label);
  return labels.length > 0 ? `시야 제한 좌석: ${labels.join(', ')}. 무대 일부가 보이지 않을 수 있습니다` : null;
}
