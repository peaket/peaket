// /me(SCR-028) 계정 칸에 그릴 값. 미리보기 보드는 BOARD_ME(디자인 캔버스의 사람)를 쓰고,
// 실제 경로는 server GET /v1/ops/auth/sessions/me의 역할·표시 이름·지정을 넣는다.
import { DESIGNATION_LABELS, isDesignation } from '@/entities/operator';

export interface MeView {
  name: string;
  /** 서버가 가린 업무 이메일 */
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

/** 역할마다 쓸 수 있는 일 한 줄(d5 §7.1, 권한의 정본은 docs/planning/03 §3) */
const JOBS: Record<string, string> = {
  viewer: '대시보드·명령 목록·감사 기록·정산 보기(읽기만)',
  operator: '대시보드 읽기 · 1인 명령 실행과 2인 명령의 재개 승인 · 법정 조치 등록 · 판매 승인 · 스캐너 기기 관리 · 파트너 계정 초대와 세션 강제 종료',
  commander: '대시보드 읽기·결정 기록 · 판매 일시정지·자동화 정지 1인 실행 · 2인 명령 요청과 승인 · 법정 조치 실행과 보안 사고 판단 · 승인 업무 2인 승인 · 회차 취소 판정',
  cs_agent: '대시보드 읽기 · CS 처리함과 고객 문의 답변 · 팬 조회 · 승인 업무 요청 · 봇 표본 검토',
  cs_lead: '대시보드 읽기 · CS 처리함 · 팬 조회 · 승인 업무 요청과 승인 · 예매 제한과 해제 · 봇 표본 검토',
};

export const jobsOf = (role: string): string | null => JOBS[role] ?? null;
