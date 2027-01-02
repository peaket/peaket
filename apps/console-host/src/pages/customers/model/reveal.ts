// SCR-066 계정 요약 [열람]의 켜짐과 까닭(F-06-5 K2, d5 §7.14, d5 CMP-001 disabled-with-reason).
// 막은 단추는 까닭을 함께 보인다. 보존 끝(탈퇴·보존 기간이 끝나 값을 지움)은 서버 410(retention-ended)과 같은 글을 쓴다.
// 계약(OpsFanDetail)에 보존 끝 칸이 없어 status DELETED로 판단하고, 열람이 410을 받은 뒤에는(gone) 요약 응답이 살아 보여도 막는다.
import { problemText, type FanDetail } from '@/features/fan-desk';

export interface RevealState {
  /** [열람]을 누를 수 있다 */
  enabled: boolean;
  /** 막은 까닭(켜졌으면 null) */
  reason: string | null;
  /** 보존 끝(안내를 보인다) */
  retentionEnded: boolean;
}

const NOTHING_TO_OPEN = '열 수 있는 가린 값이 없습니다';

/** detail: 계정 요약, gone: 이 계정의 열람이 410(retention-ended)을 받았다 */
export function revealStateOf(detail: FanDetail, gone = false): RevealState {
  if (gone || detail.status === 'DELETED') return { enabled: false, reason: problemText(410, 'retention-ended'), retentionEnded: true };
  const hasMasked = Boolean(detail.nameMasked || detail.phoneMasked || detail.emailMasked);
  if (!hasMasked) return { enabled: false, reason: NOTHING_TO_OPEN, retentionEnded: false };
  return { enabled: true, reason: null, retentionEnded: false };
}
