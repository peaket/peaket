// 스캐너 세션이 끝난 까닭(d5 §8.1 '세션 끝'). 앱이 아는 것만 가르고, 모르면 '그 밖'이다.
export type SessionEnd = 'shift-over' | 'device-revoked' | 'other';

export const SESSION_END_TEXT: Record<SessionEnd, string> = {
  'shift-over': '근무 시간이 끝나 로그아웃되었습니다',
  'device-revoked': '이 기기가 폐기되었습니다',
  other: '세션이 끝나 로그아웃되었습니다',
};

/** validUntil은 그 세션의 역할 유효 끝이다. 옛 세션이라 모르면 '그 밖'이다 */
export function sessionEndOf(i: { deviceRevoked: boolean; validUntil: string | undefined; serverNowMs: number }): SessionEnd {
  if (i.deviceRevoked) return 'device-revoked';
  return i.validUntil !== undefined && Date.parse(i.validUntil) <= i.serverNowMs ? 'shift-over' : 'other';
}
