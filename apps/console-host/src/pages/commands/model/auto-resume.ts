// 자동 조절 복귀 안내(C-T31 ③, F-03-7).
// 정본: docs/features/control-tower.md §6의 6 — 입력 없음이 풀려도 자동 증액은 저절로 다시 시작하지 않는다.
// 복귀를 확인하는 서버 경로가 없어, 화면은 대신 할 수 있는 일(명령 1로 목표를 직접 정하기)로 잇는다.
export function shouldPromptResume(prevKind: string, nextKind: string): boolean {
  return prevKind === 'no-input' && (nextKind === 'ok' || nextKind === 'paused');
}
