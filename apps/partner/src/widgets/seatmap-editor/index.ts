export { DraftSeatmapEditor, LiveSeatmapEditor } from './ui/LiveSeatmapEditor';
/** 등록할 때 좌석맵을 검사하고 저장하는 코드. 에디터를 열지 않은 화면의 첫 JS에 실리지 않게 늦게 싣는다 */
export const loadSeatmapRegistration = () => import('./model/register');
export type { SeatmapSaved } from './model/register';
