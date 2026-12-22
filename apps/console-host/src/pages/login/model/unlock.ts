// 시간 잠금 해제와 해제 링크 다시 받기의 화면 모델(d5 §6.1·§7.1, openapi createOpsAuthUnlock·createOpsAuthUnlockLink, auth-controls §3.3).
export type UnlockResult = { kind: 'done' } | { kind: 'code'; text: string } | { kind: 'ended'; title: string; text: string } | { kind: 'retry'; text: string };

const partsOf = (e: unknown) => {
  const p = (typeof e === 'object' && e !== null ? e : {}) as { status?: unknown; type?: unknown; extensions?: Record<string, unknown>; retryAfter?: unknown };
  return { status: typeof p.status === 'number' ? p.status : 0, type: typeof p.type === 'string' ? (p.type.split('/').pop() ?? '') : '', ext: p.extensions ?? {}, retryAfter: p.retryAfter };
};

export function unlockProblem(e: unknown): UnlockResult {
  const { status, ext } = partsOf(e);
  if (status === 422) {
    const left = ext.remainingAttempts;
    return { kind: 'code', text: `코드가 맞지 않습니다${typeof left === 'number' ? `. 이 링크로 ${left}번 더 시도할 수 있습니다` : '. 다시 확인해 주세요'}` };
  }
  if (status === 410) return { kind: 'ended', title: '이 링크는 더 쓸 수 없습니다', text: '로그인 화면에서 [해제 링크 다시 받기]를 누르세요' };
  if (status === 423) return { kind: 'ended', title: '이 링크로는 풀 수 없습니다', text: '보안을 위해 계정을 잠갔습니다. 운영자에게 재초대를 요청하세요' };
  if (status === 400) return { kind: 'code', text: '인증 앱의 6자리 코드나 복구 코드를 넣어 주세요' };
  if (status === 429) return { kind: 'retry', text: '다른 요청을 처리하고 있습니다. 잠시 뒤 다시 시도해 주세요' };
  if (status === 503) return { kind: 'retry', text: '지금은 잠금을 풀 수 없습니다. 잠시 뒤 다시 시도해 주세요' };
  return { kind: 'retry', text: '서버에 닿지 못했습니다. 연결을 확인한 뒤 다시 시도해 주세요' };
}

/** 해제 링크 다시 받기 실패(1시간에 3번 [가정], 다음 가능 시각은 KST) */
export function unlockLinkProblem(e: unknown, nowMs: number): string {
  const { status, type, retryAfter } = partsOf(e);
  if (status === 429 && type === 'unlock-link-resend-limit') {
    const wait = typeof retryAfter === 'string' && /^\d+$/.test(retryAfter) ? Number(retryAfter) : null;
    const when = wait === null ? '잠시' : `${new Date(nowMs + wait * 1000).toLocaleTimeString('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false })} KST`;
    return `해제 링크는 1시간에 3번까지 다시 받을 수 있습니다. ${when} 뒤에 다시 시도하세요`;
  }
  if (status === 429) return '요청이 많습니다. 잠시 뒤 다시 시도해 주세요';
  if (status === 503) return '지금은 링크를 보낼 수 없습니다. 잠시 뒤 다시 시도해 주세요';
  return '링크를 요청하지 못했습니다. 연결을 확인한 뒤 다시 시도해 주세요';
}
