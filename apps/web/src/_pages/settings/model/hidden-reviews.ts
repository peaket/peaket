// 내 가려진 후기의 화면 규칙(openapi GET /v1/reviews?status=HIDDEN, POL-024·044, SCR-017, ADR-0591).

export type HiddenReason = 'NOTICE' | 'SAME_CONTENT' | 'SAME_AUTHOR' | 'FILMING_HOLD' | 'RIGHTS_TEMP' | 'POLICY';

const REASON_TEXT: Readonly<Record<HiddenReason, string>> = {
  NOTICE: '관계 기관의 통보를 받아 가렸습니다',
  SAME_CONTENT: '기관이 통보한 글과 내용이 같아 가렸습니다',
  SAME_AUTHOR: '통보를 받은 글과 같은 공연에 쓴 글이라 가렸습니다. 담당자가 확인합니다',
  FILMING_HOLD: '불법 촬영물 신고가 들어와 확인하는 동안 가렸습니다',
  RIGHTS_TEMP: '권리 침해 신고로 임시로 가렸습니다',
  POLICY: '운영정책에 따라 가렸습니다',
};

export interface HiddenReviewLike {
  reviewId?: string;
  productionTitle?: string;
  body?: string;
  hiddenReason?: string;
  noticeUntil?: string;
}

/** 가린 까닭의 글. 모르는 값이면 까닭을 지어내지 않고 문의로 안내한다 */
export const hiddenReasonText = (reason: string | undefined): string =>
  reason !== undefined && Object.hasOwn(REASON_TEXT, reason) ? REASON_TEXT[reason as HiddenReason] : '가린 까닭은 고객 문의로 확인해 주세요';

/** 임시조치가 끝나는 날(한국 날짜). 없거나 틀리면 없음 */
export function hiddenUntilText(iso: string | undefined): string | undefined {
  const at = iso === undefined ? Number.NaN : Date.parse(iso);
  if (Number.isNaN(at)) return undefined;
  const kst = new Date(at + 9 * 3_600_000);
  return `${kst.getUTCMonth() + 1}월 ${kst.getUTCDate()}일`;
}
