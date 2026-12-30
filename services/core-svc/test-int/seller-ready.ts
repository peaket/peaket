// 굿즈를 게시할 준비가 끝난 판매자(ADR-0674 결정 1). 게시가 관심이 아닌 시험이 함께 쓴다.
import type { PayoutRegistrationPort } from '../src/modules/catalog/index.js';

export const READY_SELLER = {
  representative: '김대표',
  address: '서울특별시 마포구 어딘가 1',
  phone: '02-0000-0000',
  email: 'seller@example.test',
  businessRegNo: '123-45-67890',
  mailOrderReportNo: '2026-서울마포-0001',
  verifiedAt: new Date('2026-01-01T00:00:00.000Z'),
};

/** 지급대행이 꺼진 환경이라 정산 계좌를 요구하지 않는다 */
export const payoutAgenciesOff = {
  read: async () => ({ payoutAccount: null, agencySyncPending: false, tossEnabled: false, portoneEnabled: false, tossSellers: [], portonePartnerRegistered: false, complete: false }),
  verifySeller: async () => undefined,
} as unknown as PayoutRegistrationPort;
