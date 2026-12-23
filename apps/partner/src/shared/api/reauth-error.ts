// 재인증하고 명단을 내려받는 일(예매자 명단 SCR-027, 배송 명단 SCR-023)이 함께 쓰는 실패의 글
import { isProblem, isReauthRequired, isRetentionEnded } from './problem.ts';

export interface ReauthErrorView {
  kind: 'reauth-required' | 'retention-ended' | 'cancelled' | 'other';
  message: string;
}

/** 재인증·보유 기간·사용자 취소를 화면 문구로 가른다. */
export function reauthErrorView(e: unknown): ReauthErrorView {
  if (isReauthRequired(e)) {
    return { kind: 'reauth-required', message: '다시 인증하지 않아 내려받지 않았습니다. 비밀번호·인증 앱 코드와 패스키로 다시 확인해 주세요.' };
  }
  if (isRetentionEnded(e)) {
    return { kind: 'retention-ended', message: '회차가 끝나고 1개월이 지나 명단을 내려받을 수 없습니다.' };
  }
  if (e instanceof DOMException && e.name === 'NotAllowedError') {
    return { kind: 'cancelled', message: '패스키 확인을 취소해 내려받지 않았습니다.' };
  }
  if (isProblem(e) && e.status === 403) {
    return { kind: 'other', message: '파트너 관리자만 명단을 내려받을 수 있습니다.' };
  }
  return { kind: 'other', message: '명단을 내려받지 못했습니다. 잠시 뒤 다시 시도해 주세요.' };
}
