// SCR-065 결제사 등록 탭의 글(d5 §7.13, settlement §3·§6). 모르는 상태 코드는 그대로 보이지 않는다.
import type { PromoterDetail } from './promoter-queries';

const SELLER_STATUS_LABELS: Readonly<Record<string, string>> = {
  APPROVAL_REQUIRED: '승인 필요',
  PENDING: '심사 중',
  PARTIALLY_APPROVED: '일부 승인',
  KYC_REQUIRED: 'KYC 필요',
  APPROVED: '승인됨',
  REJECTED: '반려됨',
};

const SELLER_STATUS_TONE: Readonly<Record<string, string>> = { APPROVED: 'badge-success', PARTIALLY_APPROVED: 'badge-success', KYC_REQUIRED: 'badge-warning', APPROVAL_REQUIRED: 'badge-warning', REJECTED: 'badge-danger' };

export interface SellerLine {
  store: string;
  status: string;
  tone: string;
}

type Registration = PromoterDetail['pgRegistration'];

const SELLER_STORE_NAMES: Readonly<Record<string, string>> = { STANDARD: '일반 상점', ESCROW: '에스크로 상점(굿즈 택배)', ONSITE: '현장 단말기 상점(매표소)' };

/** 토스페이먼츠 셀러는 결제 상점마다 따로 등록한다 */
export const sellerLines = ({ tossSellers = [] }: Registration): SellerLine[] =>
  tossSellers.map(({ pgStore, status }) => ({
    store: SELLER_STORE_NAMES[pgStore ?? ''] ?? '알 수 없는 상점',
    status: status ? (SELLER_STATUS_LABELS[status] ?? '확인 필요') : '등록 전',
    tone: SELLER_STATUS_TONE[status ?? ''] ?? '',
  }));

export const needsKyc = ({ tossSellers = [] }: Registration): boolean => tossSellers.some((s) => s.status === 'KYC_REQUIRED');
