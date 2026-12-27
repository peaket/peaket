// 이 화면의 관리자 전용 버튼. 실무자에게는 끈 채로 두고 화면 위 배너의 까닭을 가리킨다(d5 §3.2).
import { adminButtonProps } from '@/features/admin-only';

/** 까닭을 적은 배너의 id */
export const MEMBER_WHY = 'wh-live-role';

export const adminButton = (isMember: boolean, onClick: () => void, disabled = false) => adminButtonProps(isMember, MEMBER_WHY, { onClick, disabled });
