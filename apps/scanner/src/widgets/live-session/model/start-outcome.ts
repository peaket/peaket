// 근무 준비가 실패했을 때의 갈래(offline-gate §6.3 '받기 한도와 거절', d5 §8.2, ADR-0521 결정 4).
// 저장한 목록으로 이어 가는 것은 서버에 닿지 못했을 때(연결 끊김·5xx)뿐이고, 서버가 거절한 답이면 판정을 열지 않는다.
import { ScannerApiError } from '../../../shared/api/client.ts';
import { reloginRequired, type LiveSetupState } from '../../../shared/api/live.ts';
import type { PackageState } from '../../../entities/event-package/index.ts';

export type StartOutcome = { kind: 'relogin' } | { kind: 'offline' } | StartBlocked;
export interface StartBlocked {
  kind: 'blocked';
  setupState: LiveSetupState;
  retryAfterSec?: number;
}

export function startOutcomeOf(i: { error: unknown; stored: PackageState | undefined; sessionEventId: string | undefined }): StartOutcome {
  const { error } = i;
  if (!(error instanceof ScannerApiError) || error.status >= 500) {
    const sameEvent = i.stored !== undefined && i.stored.eventId === i.sessionEventId;
    return sameEvent ? { kind: 'offline' } : { kind: 'blocked', setupState: '준비 중' };
  }
  if (error.type === 'device-revoked' || error.type === 'device-unregistered') return { kind: 'blocked', setupState: '미등록·폐기 기기' };
  if (reloginRequired(error.status, error.type)) return { kind: 'relogin' };
  if (error.type === 'no-placement') return { kind: 'blocked', setupState: '배치 없음' };
  if (error.status === 429) {
    return { kind: 'blocked', setupState: '목록 받기 제한', ...(error.retryAfterSec !== undefined ? { retryAfterSec: error.retryAfterSec } : {}) };
  }
  return { kind: 'blocked', setupState: '목록 받기 거부' };
}
