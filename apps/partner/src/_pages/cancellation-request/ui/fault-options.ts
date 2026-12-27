// SCR-044 귀책 의견의 선택지. 고르는 칸과 확인 창이 같은 이름을 보인다.
import type { FaultChoice } from '../model/live';

export const FAULT_OPTIONS: readonly { value: FaultChoice; label: string }[] = [
  { value: 'NONE', label: '의견 없음' },
  { value: 'ORGANIZER', label: '주최 측 귀책' },
  { value: 'FORCE_MAJEURE', label: '불가항력' },
  { value: 'CONTENT_CHANGE', label: '공연 내용 변경' },
];
