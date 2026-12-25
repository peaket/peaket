// 탭을 떠났다 돌아온 것을 서버 값 캐시까지 알게 하는 시험 도우미(시험 전용). 브라우저의 visibilitychange는 문서에서 창으로 올라가고
// TanStack Query는 창에서 듣는데, 실행부의 문서와 창은 이어져 있지 않다. 정말 다시 묻게 하는지는 app/layout/shared-reads.test.mjs가 본다.
async function show(s, visible) {
  await s.show(visible);
  s.window.fire('visibilitychange', { type: 'visibilitychange' });
  await s.settle();
}
export const hideTab = (s) => show(s, false);
export const showTab = (s) => show(s, true);
export async function leaveAndReturn(s) {
  await hideTab(s);
  await showTab(s);
}
