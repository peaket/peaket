// 첫 화면이 다 그려진(load) 뒤에 무거운 조각을 받는다(BAT-177, docs/frontend.md §5.8).
// 부르는 곳은 useEffect 안이다. SSR에는 window·document가 없으므로 아무것도 하지 않는다.
// load가 이미 지났으면 다음 작업에서 부른다: 화면을 붙이는 작업 안에서 바로 부르면 조각을 받기 시작하는 일이 그 작업을 늘린다(next-task.ts).
// 정리 함수는 아직 부르기 전이면 부르지 않게 한다.
export function afterLoad(run: () => void): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {};
  if (document.readyState === 'complete') {
    const timer = setTimeout(run);
    return () => clearTimeout(timer);
  }
  window.addEventListener('load', run, { once: true });
  return () => window.removeEventListener('load', run);
}
