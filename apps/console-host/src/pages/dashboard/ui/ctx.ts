// 견본 보드(board-d·t·m)에 페이지가 넘기는 것(보드 vals 밖의 값). 실제 값 화면(ui/live)은 이 값을 쓰지 않는다.
import type { TabKey } from '../model/live-stage';

export interface DashCtx {
  /** 탭 링크 주소(그 탭의 대표 상태) */
  tabHref(tab: TabKey): string;
  /** 위젯 자리 상태(d5 §7.2 '위젯 로딩'·'위젯 오류'·'원격 위젯 적재 실패') */
  slot: 'normal' | 'loading' | 'error' | 'remote-fail';
  /** '자동 조치 최근 풀림'(걸린 것은 없고 10분 안에 풀린 것만 있다) */
  recentReleased: boolean;
}
