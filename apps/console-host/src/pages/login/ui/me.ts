// /me(SCR-028) 계정 칸에 그릴 값. 미리보기 보드는 BOARD_ME(디자인 캔버스의 사람)를 쓰고,
// 실제 경로는 server GET /v1/ops/auth/sessions/me의 역할·표시 이름·지정을 넣는다.
import { DESIGNATION_LABELS, isDesignation } from '@/entities/operator';

export interface MeView {
  name: string;
  /** 서버 /me는 이메일을 돌려주지 않는다. 로그인할 때 넣은 값을 쓰고, 새로 고침 뒤에는 빈 값이 된다 */
  email: string;
  role: string;
  designations?: readonly string[];
  /** 실제 서버 세션으로 그리는 화면인가(참이면 보드의 보안 설정·기기 견본을 그리지 않는다) */
  connected?: boolean;
}

/** 디자인 캔버스 SCR-028 보드의 사람(미리보기 전용) */
export const BOARD_ME: MeView = { name: '수진', email: 'sujin@ops.peaket.example', role: 'commander', designations: [] };

/** 서버 지정 코드를 화면 이름으로(모르는 코드는 그대로) */
export function designationNames(designations: readonly string[] | undefined): string[] {
  return (designations ?? []).map((d) => (isDesignation(d) ? DESIGNATION_LABELS[d] : d));
}
