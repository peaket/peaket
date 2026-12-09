// 명령 9로 공연예술통합전산망 1일 전송을 멈추는 판정(ADR-0445 결정 1·3, docs/features/control-tower.md §3 명령 9 '배경 작업 멈춤의 대상 이름').
// 법정 전송이라 열린 쪽으로 실패한다: 값이 객체이고 enabled가 false일 때만 멈춘다. 값 없음·만료·지우는 표시·모양 틀림은 멈추지 않는다.
// 만료·지우는 표시는 설정 저장소가 '없는 값'으로 돌려주므로 여기서는 값 없음과 같다.
import type { KopisPause, KopisPauseVerdict } from './ports.js';

/** 멈춤 대상 메시지 키 '<범위>:<종류>:<대상>'(ADR-0445 결정 1) */
export const KOPIS_PAUSE_FLAG_KEY = 'PLATFORM:FEATURE_FLAG:kopis-report';

/** {enabled:false} 객체일 때만 참. undefined·{enabled:true}·모양 틀림은 거짓(순수 함수) */
export function kopisPausedBy(entry: { readonly value: unknown } | undefined): boolean {
  const value = entry?.value;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  return (value as { enabled?: unknown }).enabled === false;
}

/** 판 번호·명령 ID까지 주는 판정. verdict가 없는 옛 구현은 paused()만 써서 근거 없이 끝난다 */
export async function kopisPauseVerdictOf(pause: KopisPause, signal?: AbortSignal): Promise<KopisPauseVerdict> {
  if (pause.verdict) return pause.verdict(signal);
  return { paused: await pause.paused(signal) };
}
