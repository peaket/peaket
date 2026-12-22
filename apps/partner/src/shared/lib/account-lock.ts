// 잠긴 계정의 글(d5 §6.1 '잠김', auth-controls §3.2). 로그인·잠금 풀기·비밀번호 바꾸기가 같은 글을 쓴다.
// 보호 잠금은 원인을 알리지 않고 재초대만 안내한다.

/** 시간 잠금(TIMED)과 보호 잠금(PROTECT). openapi admin-account-locked의 lock */
export type AccountLock = { lock: 'TIMED' | 'PROTECT'; retryAfterSeconds: number | null };

/** 423의 확장 칸에서 읽는다. lock이 없으면 서버 계약의 기본(시간 잠금)으로 본다 */
export function accountLockOf(extensions: Record<string, unknown> | undefined): AccountLock {
  const seconds = extensions?.retryAfterSeconds;
  return { lock: extensions?.lock === 'PROTECT' ? 'PROTECT' : 'TIMED', retryAfterSeconds: typeof seconds === 'number' && Number.isFinite(seconds) ? seconds : null };
}

/** 시간 잠금 남은 분(초를 분으로 올림). 서버 값이 없으면 숫자를 지어내지 않는다 */
export function lockMinutesOf({ retryAfterSeconds }: AccountLock): number | null {
  return retryAfterSeconds === null ? null : Math.max(1, Math.ceil(retryAfterSeconds / 60));
}

export function lockTitleOf(lock: AccountLock): string {
  if (lock.lock === 'PROTECT') return '보안을 위해 계정을 잠갔습니다.';
  const minutes = lockMinutesOf(lock);
  return minutes === null ? '계정이 잠겼습니다.' : `계정이 ${minutes}분 동안 잠겼습니다.`;
}

export function lockBodyOf({ lock }: AccountLock): string {
  return lock === 'PROTECT' ? '운영자 확인 후 재초대됩니다' : '업무 이메일로 보낸 링크에서 인증 앱 코드를 넣으면 바로 풀립니다';
}
