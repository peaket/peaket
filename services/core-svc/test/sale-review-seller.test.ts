// 판매 승인 요청의 판매자 정보를 저장된 값과 견주는 규칙(ADR-0665 결정 4, J-T54 ④).
import { describe, expect, test } from 'vitest';
import type { SellerRow } from '../src/modules/catalog/domain/event-detail.js';
import { planSaleReviewSeller } from '../src/modules/catalog/domain/sale-review-seller.js';
import type { SellerInfoInput } from '../src/modules/catalog/domain/sale-review.js';

const STORED: SellerRow = {
  legalName: '(주)피켓공연',
  representative: '김대표',
  address: '서울시 마포구 어딘가 1',
  phone: '02-0000-0001',
  email: 'seller@example.test',
  businessRegNo: '123-45-67890',
  mailOrderReportNo: '2026-서울-0001',
  exemptionBasis: null,
};
const SAME: SellerInfoInput = {
  legalName: '(주)피켓공연',
  representative: '김대표',
  address: '서울시 마포구 어딘가 1',
  phone: '02-0000-0001',
  email: 'seller@example.test',
  businessRegNo: '123-45-67890',
  mailOrderReportNo: '2026-서울-0001',
};
const { mailOrderReportNo: _number, ...WITHOUT_REPORT } = SAME;
const EXEMPT: SellerInfoInput = { ...WITHOUT_REPORT, exemptionBasis: '간이과세자' };
const EMPTY: SellerRow = { legalName: '(주)피켓공연', representative: null, address: null, phone: null, email: null, businessRegNo: null, mailOrderReportNo: null, exemptionBasis: null };
const inReview = (...items: { field: string; newValue: string }[]) => ({ items });

describe('J-T54 ④ 판매 승인 요청의 판매자 정보', () => {
  test('J-T54 ④ 저장된 값과 같으면 아무것도 쓰지 않는다. 공백과 번호의 하이픈만 달라도 같은 값이다', () => {
    const input = { ...SAME, legalName: ' (주)피켓공연 ', businessRegNo: '1234567890' };
    expect(planSaleReviewSeller({ seller: STORED, openChange: null }, input)).toEqual({ fill: {}, change: undefined, effective: STORED });
  });

  test('J-T54 ④ 비어 있던 칸은 바로 채우고 변경 요청을 만들지 않는다. 번호는 000-00-00000 꼴이다', () => {
    const plan = planSaleReviewSeller({ seller: EMPTY, openChange: null }, { ...SAME, businessRegNo: '1234567890' });
    expect(plan.change).toBeUndefined();
    expect(plan.effective).toEqual(STORED);
    expect(plan.fill).toEqual({ representative: '김대표', address: '서울시 마포구 어딘가 1', phone: '02-0000-0001', email: 'seller@example.test', businessRegNo: '123-45-67890', mailOrderReportNo: '2026-서울-0001' });
  });

  test('J-T54 ④ 이미 있는 값과 다르면 채우지 않고 변경 요청으로 만들며, 등록에는 저장된 값을 쓴다', () => {
    const plan = planSaleReviewSeller({ seller: { ...STORED, address: null }, openChange: null }, { ...SAME, legalName: '(주)새상호', businessRegNo: '1112233333', mailOrderReportNo: '2026-서울-9999' });
    expect(plan.fill).toEqual({ address: '서울시 마포구 어딘가 1' });
    expect(plan.change).toEqual({
      items: [
        { field: 'legalName', newValue: '(주)새상호' },
        { field: 'businessRegNo', newValue: '111-22-33333' },
        { field: 'mailOrderReportNo', newValue: '2026-서울-9999' },
      ],
    });
    expect(plan.effective).toEqual(STORED);
  });

  test('J-T54 ④ 같은 값이 이미 검토 중이면 새로 만들지 않고, 내용이 다른 요청이 검토 중이면 409다', () => {
    const input = { ...SAME, legalName: '(주)새상호' };
    const covered = inReview({ field: 'phone', newValue: '02-9999-9999' }, { field: 'legalName', newValue: '(주)새상호' });
    expect(planSaleReviewSeller({ seller: STORED, openChange: covered }, input).change).toBeUndefined();
    const other = inReview({ field: 'legalName', newValue: '(주)다른상호' });
    expect(() => planSaleReviewSeller({ seller: STORED, openChange: other }, input)).toThrow(expect.objectContaining({ type: 'seller-change-pending', status: 409 }));
    // 바꿀 것이 없으면 다른 요청이 검토 중이어도 막지 않는다
    expect(planSaleReviewSeller({ seller: STORED, openChange: other }, SAME)).toMatchObject({ fill: {}, change: undefined });
  });

  test('J-T54 ④ 번호가 숫자 10자리가 아니면 빈칸을 채울 때도 바꿀 때도 422다. 검산은 하지 않는다', () => {
    const wrong = { ...SAME, businessRegNo: '123-45-6789' };
    for (const seller of [EMPTY, STORED]) {
      expect(() => planSaleReviewSeller({ seller, openChange: null }, wrong)).toThrow(expect.objectContaining({ type: 'seller-change-invalid', status: 422 }));
    }
    expect(planSaleReviewSeller({ seller: EMPTY, openChange: null }, { ...SAME, businessRegNo: '000-00-00000' }).fill.businessRegNo).toBe('000-00-00000');
  });

  test('J-T54 ④ 필수 칸에 공백만 보내면 빈칸으로 두고 받지 않고 422다', () => {
    for (const seller of [EMPTY, STORED]) {
      expect(() => planSaleReviewSeller({ seller, openChange: null }, { ...SAME, representative: '  ' })).toThrow(expect.objectContaining({ type: 'seller-change-invalid', status: 422 }));
    }
  });

  test('J-T54 ④ 신고 면제는 변경 요청에 담을 수 없어 바로 쓰고 신고번호를 비운다. 면제에서 신고번호로 바꾸는 일은 검토한다', () => {
    expect(planSaleReviewSeller({ seller: STORED, openChange: null }, EXEMPT)).toMatchObject({ fill: { exemptionBasis: '간이과세자', mailOrderReportNo: null }, change: undefined });
    const exempted: SellerRow = { ...STORED, mailOrderReportNo: null, exemptionBasis: '간이과세자' };
    expect(planSaleReviewSeller({ seller: exempted, openChange: null }, EXEMPT)).toEqual({ fill: {}, change: undefined, effective: exempted });
    expect(planSaleReviewSeller({ seller: exempted, openChange: null }, SAME)).toEqual({ fill: {}, change: { items: [{ field: 'mailOrderReportNo', newValue: '2026-서울-0001' }] }, effective: exempted });
  });
});
