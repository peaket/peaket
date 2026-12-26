// 초안 하나는 한 탭만 고친다(ADR-0607 결정 2). 탭이 닫히거나 죽으면 브라우저가 잠금을 푼다.
// 두 탭이 같은 초안을 등록해 공연이 둘이 되는 것과, 옛 탭이 새 내용을 덮는 것을 막는다.

/** 잠금이 풀리기를 기다리는 시간. 새로고침한 앞 문서나 방금 닫은 화면이 놓는 데 걸리는 틈이다 */
const LOCK_WAIT_MS = 500;

/** 잠금을 잡으면 푸는 함수, 다른 탭이 쥐고 있으면 null. 잠금이 없는 브라우저에서는 잡은 것으로 본다 */
export function lockDraft(key: string): Promise<(() => void) | null> {
  const locks = globalThis.navigator?.locks;
  if (!locks) return Promise.resolve(() => {});
  return new Promise((resolve) => {
    locks
      .request(`peaket-partner-draft:${key}`, { signal: AbortSignal.timeout(LOCK_WAIT_MS) }, () => new Promise<void>((release) => resolve(release)))
      .catch(() => resolve(null));
  });
}
