// 로그인이 필요한 화면의 문지기(마이페이지·계정 설정·고객센터 문의, 소유자 피드백 2026-12-21).
// 서버는 쿠키로 로그인 여부를 정하지 않는다(다른 사이트에서 온 첫 이동은 SameSite=Strict 쿠키가 없다, ADR-0065 결정 8).
// 그래서 화면 스크립트가 팬 계정 요약(useFanSession)으로 정한다. 프레임워크를 모르는 순수 함수만 둔다(node --test).
import type { FanSession } from './session-model';

/** show: 그린다 · wait: 확인 중이라 숨긴다 · login: 로그인 화면으로 보낸다 */
export type MemberGate = 'show' | 'wait' | 'login';

/**
 * - 팬 API 출처가 없는 실행(퍼블리싱 미리보기 빌드)과 ?state= 미리보기는 늘 그린다(목업 화면).
 * - 회원이면 그리고, 비로그인이면 로그인 화면으로 보낸다.
 * - 받는 중이면 숨긴다(비로그인에게 화면이 잠깐 보이지 않게).
 * - 모름(5xx·연결 실패)이면 그린다: 세션이 끝난 것으로 보지 않고 화면의 '잠시 뒤 다시' 안내를 따른다(docs/frontend.md §5 '401').
 */
export function memberGate(s: FanSession, o: { apiAvailable: boolean; preview: boolean }): MemberGate {
  if (!o.apiAvailable || o.preview) return 'show';
  if (s.status === 'guest') return 'login';
  if (s.status === 'loading') return 'wait';
  return 'show';
}
