// 굿즈를 처음 게시할 때의 판매자 준비(ADR-0674 결정 1·2): 판매자 정보 7항목, 사업자 확인, 정산 계좌와 결제사 등록.
// 사업자 확인 시각은 core_partner가 읽지 못하는 칸이라 앱 역할(core_app)로 로그인한 파트너의 행만 읽는다. 정산 쪽은 payment-svc 내부 경로를 거친다(catalog의 PayoutRegistrationPort).
import type { Database } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import type { PayoutRegistrationPort } from '../../../catalog/index.js';
import type { SellerMissing, SellerReadiness } from '../../domain/ports.js';
import { publicSellerOf, type SellerRecord } from '../../domain/shop-product.js';

type PromoterRow = {
  legal_name: string;
  representative: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  business_reg_no: string | null;
  mail_order_report_no: string | null;
  exemption_basis: string | null;
  verified_at: Date | string | null;
};

const sellerOf = (promoterId: string, r: PromoterRow): SellerRecord => ({
  promoterId,
  legalName: r.legal_name,
  representative: r.representative,
  address: r.address,
  phone: r.phone,
  email: r.email,
  businessRegNo: r.business_reg_no,
  mailOrderReportNo: r.mail_order_report_no,
  exemptionBasis: r.exemption_basis,
});

export class DrizzleSellerReadiness implements SellerReadiness {
  constructor(
    private readonly database: Database,
    private readonly payout: Pick<PayoutRegistrationPort, 'read' | 'verifySeller'>,
  ) {}

  async prepareToSell(promoterId: string): Promise<readonly SellerMissing[]> {
    const [row, registration] = await Promise.all([this.#promoter(promoterId), this.payout.read(promoterId)]);
    const seller = row && publicSellerOf(sellerOf(promoterId, row));
    const verifiedAt = row?.verified_at ? new Date(row.verified_at) : undefined;
    const missing: SellerMissing[] = [];
    if (!seller) missing.push('SELLER_INFO');
    if (!verifiedAt) missing.push('BUSINESS_VERIFICATION');
    // 지급대행이 모두 꺼진 환경에는 등록할 곳이 없다(판매 승인 조건과 같은 예외, settlement §3)
    const hasAgency = registration.tossEnabled || registration.portoneEnabled;
    if (hasAgency && !registration.complete) missing.push('PAYOUT_ACCOUNT');
    if (seller && verifiedAt && missing.length === 0) await this.payout.verifySeller(promoterId, { legalName: seller.legalName, representative: seller.representative, verifiedAt });
    return missing;
  }

  async #promoter(promoterId: string): Promise<PromoterRow | undefined> {
    const r = await this.database.db.execute(sql`
      select legal_name, representative, address, phone, email, business_reg_no, mail_order_report_no, exemption_basis, verified_at
      from promoter where id = ${promoterId}::uuid`);
    return r.rows[0] as PromoterRow | undefined;
  }
}
