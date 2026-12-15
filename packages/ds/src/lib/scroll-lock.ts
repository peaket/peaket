// 겹침 창이 열린 동안 바탕 스크롤을 막는다. 스크롤 막대가 사라진 폭만큼 오른쪽을 채워 화면이 옆으로 밀리지 않게 한다.
// 창이 겹쳐 열려도 맨 처음 잠글 때와 마지막에 풀 때만 바꾼다.
let locks = 0;
let saved = { overflow: '', paddingRight: '' };

/** 잠그고, 푸는 함수를 돌려준다(두 번 불러도 한 번만 푼다) */
export function lockScroll(): () => void {
  const { style } = document.body;
  if (locks++ === 0) {
    saved = { overflow: style.overflow, paddingRight: style.paddingRight };
    const bar = window.innerWidth - document.documentElement.clientWidth;
    style.overflow = 'hidden';
    if (bar > 0) style.paddingRight = `${bar}px`;
  }
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    if (--locks === 0) Object.assign(style, saved);
  };
}
