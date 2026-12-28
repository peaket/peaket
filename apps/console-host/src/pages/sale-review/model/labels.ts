// SCR-048 서버 코드의 화면 글. 모르는 코드는 그대로 보이지 않고 확인하라고 적는다.
import { kstDateTime } from '@/shared/lib/kst';
import { openAtOf, startsAtOf, suspensionReasonLabel, type SaleReviewDetail, type SaleReviewEvent } from './sale-review';

const SHORTFALL_LABELS: Readonly<Record<string, string>> = {
  RELAXED_STANDARD: '공연장이 완화된 기준을 승인받았습니다',
  RECOMMENDED_FACILITY: '공연장이 휠체어석 설치 권장 시설입니다',
  NOT_USED_THIS_SHOW: '무대 설치 등으로 이 공연에서 쓸 수 없는 휠체어석이 있습니다',
  OTHER: '기타',
};
/** 휠체어석이 모자란 이유. 파트너가 고른 글과 같다(d5 §6.5) */
export const shortfallLabel = (reason: string): string => SHORTFALL_LABELS[reason] ?? '확인 필요';

const SELLER_STATUS_LABELS: Readonly<Record<string, string>> = {
  APPROVAL_REQUIRED: '승인 필요',
  PENDING: '심사 중',
  PARTIALLY_APPROVED: '일부 승인',
  KYC_REQUIRED: 'KYC 필요',
  APPROVED: '승인됨',
  REJECTED: '반려됨',
};
/** 토스페이먼츠 셀러 상태(settlement §3) */
export const sellerStatusLabel = (status: string | null): string => (status === null ? '등록 전' : (SELLER_STATUS_LABELS[status] ?? '확인 필요'));

/** 첫 큰 지급 때 KYC로 늦어질 수 있는 셀러가 있는가(settlement §6) */
export const mayNeedKyc = ({ pgRegistration }: Pick<SaleReviewDetail, 'pgRegistration'>): boolean =>
  pgRegistration?.tossSellers.some(({ status }) => status === 'PARTIALLY_APPROVED' || status === 'KYC_REQUIRED') ?? false;

/** 회차를 가리키는 글. 오픈 시각만으로는 어느 회차인지 알 수 없어 공연 시각을 먼저 적는다 */
export const eventTimesText = (e: SaleReviewEvent): string => `${kstDateTime(startsAtOf(e))} 공연(오픈 ${kstDateTime(openAtOf(e))})`;

/** 판매 중지 배너의 사유 */
export const suspensionText = ({ reasonCode, reason }: NonNullable<SaleReviewDetail['suspension']>): string => `${suspensionReasonLabel(reasonCode)} · ${reason}`;
