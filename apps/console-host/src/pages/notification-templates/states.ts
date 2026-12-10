// SCR-073 디자인 보드 상태(d5 §7.20 그림). 실제 화면은 이 값을 쓰지 않고 ?state= 미리보기만 쓴다.
export const STATES = ['목록', '상세', '빈 화면', '권한 없음'] as const;
export type State = (typeof STATES)[number];
export const DEFAULT: State = '목록';
