// 공연 그림 조치의 글과 권한(SCR-048 ⑧, ADR-0582 결정 6).
import type { ConsoleRole } from '@peaket/ds/ConsoleShell';
import type { ImageTakedownBasis } from '@peaket/api-client/model';
import { failureOf } from '@/shared/api/ops-read';

export const BASIS_LABEL: Readonly<Record<ImageTakedownBasis, string>> = {
  LEGAL_REPORT: '법 위반 신고·기관 요청',
  RIGHTS: '권리 침해(저작권·초상권 등)',
  POLICY: '운영 기준 위반',
};
export const REASON_MAX = 500;

export const imageName = (i: { kind: 'POSTER' | 'DETAIL'; order: number }): string => (i.kind === 'POSTER' ? '포스터' : `상세 이미지 ${i.order + 1}`);

const STATUS_LABEL: Readonly<Record<string, string>> = { DRAFT: '등록 중', SUBMITTED: '승인 대기', APPROVED: '승인됨', REJECTED: '반려', SUSPENDED: '판매 중지' };
export const statusLabel = (status: string): string => STATUS_LABEL[status] ?? status;

const kst = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'medium', timeStyle: 'short' });
export const formatKst = (iso: string): string => `${kst.format(new Date(iso))} KST`;

/** 보기는 네 역할, 조치는 CS 두 역할이다. 휴대폰은 보기만 한다(d5 §3.9) */
export const canReadImages = (role: ConsoleRole): boolean => role !== 'viewer';
export const canModerateImages = (role: ConsoleRole, phone: boolean): boolean => !phone && (role === 'cs_agent' || role === 'cs_lead');

export function imageProblemText(e: unknown): string {
  const { status, type } = failureOf(e);
  if (type === 'production-image-not-taken-down') return '내린 적이 없는 그림이라 되돌릴 것이 없습니다.';
  if (status === 403) return '이 일을 할 수 있는 역할이 아닙니다.';
  if (status === 404) return '없는 공연이거나 파트너가 지운 그림입니다.';
  return '처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요.';
}
