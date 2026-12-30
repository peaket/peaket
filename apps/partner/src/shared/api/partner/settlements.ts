// 정산서·이의(SCR-023·027)와 정산 계좌(SCR-020).
import { asBlob, type DownloadedFile, filenameOf, load } from './files.ts';

export interface SettlementStatement {
  statementId?: string;
  kind?: 'EVENT' | 'PRODUCT';
  eventId?: string | null;
  pg?: 'TOSS' | 'PORTONE';
  /** STANDARD·ESCROW·ONSITE(매표소 단말기, 회차 정산서에만 있다, ADR-0648). 늘 수 있는 값이라 모르는 상점도 온다 */
  pgStore?: string;
  periodStart?: string;
  periodEnd?: string;
  grossAmount?: number;
  refundAmount?: number;
  commissionAmount?: number;
  commissionVat?: number;
  offsetAmount?: number;
  adjustmentAmount?: number;
  /** 환급액에서 뺀 반품 배송비의 합(상품 정산서). 지급액에 더해져 있다 */
  returnFeeAmount?: number;
  payoutAmount?: number;
  revision?: number;
  supersedesId?: string | null;
  status?:
    | 'CALCULATED'
    | 'NOTIFIED'
    | 'DISPUTED'
    | 'CONFIRMED'
    | 'HELD'
    | 'SCHEDULED'
    | 'FAILED'
    | 'PAID'
    | 'CARRIED_OVER'
    | 'SUPERSEDED';
  holdReason?: 'KYC' | 'ACCOUNT_CHANGE' | 'BALANCE' | 'ACCOUNT_MISMATCH' | 'SALE_SUSPENDED' | 'RECALCULATION';
  disputeDueAt?: string;
  payoutDate?: string;
  payoutBankCode?: string;
  payoutAccountLast4?: string;
  /** 토스페이먼츠 정산서의 KYC 예고(파트너 응답만, 포트원은 늘 false, ADR-0370 결정 9) */
  kycNotice?: boolean;
  /** 대사가 끝나지 않아 이번 계산에서 뺀 결제 */
  excludedPayments?: string[];
  /** 마지막에 낸 이의(회차 정산서만). 기각이면 까닭이 있다 */
  lastDispute?: { reasonCode: string; submittedAt: string; result: 'ADJUSTED' | 'DISMISSED' | 'SUPERSEDED' | null; resolutionNote: string | null; resolvedAt: string | null } | null;
  /** 상계한 까닭마다의 합(회차 정산서만) */
  offsets?: { cause: 'REFUND_AFTER_PAYOUT' | 'CHARGEBACK' | 'COMPENSATION_ADVANCE' | 'NEGATIVE_STATEMENT'; count: number; amount: number }[];
}

/** GET /v1/partner/events/{eventId}/settlement-compensation 200. 배상이 없으면 모두 0이다 */
export interface CompensationSummary {
  count: number;
  totalAmount: number;
  offsetAmount: number;
  guaranteeAmount: number;
  collectedAmount: number;
  billedAmount: number;
  remainingAmount: number;
}

/** GET /v1/partner/payout-account 200(계좌번호 전체는 없다, ADR-0370 결정 5) */
export interface PartnerPayoutAccount {
  bankCode: string | null;
  payoutAccountLast4: string | null;
  holderVerified: boolean;
  holdUntil: string | null;
  agencySyncPending: boolean;
  version: number;
}

/** PUT /v1/partner/payout-account 본문(계좌번호는 저장하지 않고 결제사 요청에 바로 넘긴다) */
export interface PayoutAccountChangeBody {
  bankCode: string;
  accountNumber: string;
  holderName: string;
}

export interface ProductSettlementPage {
  items: SettlementStatement[];
  nextCursor: string | null;
  /** 정산서에 들지 않은 금액. 서버가 세지 못했거나 커서로 이어 읽은 쪽이면 null */
  awaitingSettlementAmount?: number | null;
}

export async function listProductSettlements(
  query: { from?: string; to?: string; pgStore?: 'STANDARD' | 'ESCROW'; cursor?: string; limit?: number } = {},
  signal?: AbortSignal,
): Promise<ProductSettlementPage> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<ProductSettlementPage>(OPERATIONS.listPartnerProductSettlements, { query, signal });
}

export async function createSettlementDispute(
  statementId: string,
  body: { reasonCode: 'GROSS_AMOUNT' | 'REFUND_AMOUNT' | 'COMMISSION' | 'OFFSET' | 'OTHER'; detail?: string },
  idempotencyKey: string,
): Promise<void> {
  const { partnerApi, OPERATIONS } = await load();
  await partnerApi().request(OPERATIONS.createPartnerSettlementDispute, {
    params: { statementId },
    body,
    idempotencyKey,
  });
}

export async function getPayoutAccount(signal?: AbortSignal): Promise<PartnerPayoutAccount> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<PartnerPayoutAccount>(OPERATIONS.getPartnerPayoutAccount, { signal });
}

/** If-Match는 GET 응답의 판, 재인증 토큰은 X-Reauth-Token 머리로만 보낸다(본문·주소에 싣지 않음). */
export async function putPayoutAccount(
  body: PayoutAccountChangeBody,
  opts: { ifMatch: string; reauthToken: string },
): Promise<PartnerPayoutAccount> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<PartnerPayoutAccount>(OPERATIONS.putPartnerPayoutAccount, {
    body,
    ifMatch: opts.ifMatch,
    headers: { 'X-Reauth-Token': opts.reauthToken },
    timeoutMs: 30_000,
  });
}

export async function listEventSettlements(eventId: string, signal?: AbortSignal): Promise<SettlementStatement[]> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<SettlementStatement[]>(OPERATIONS.getPartnerEventSettlements, { params: { eventId }, signal });
}

export async function getEventCompensation(eventId: string, signal?: AbortSignal): Promise<CompensationSummary> {
  const { partnerApi, OPERATIONS } = await load();
  return partnerApi().request<CompensationSummary>(OPERATIONS.getPartnerEventCompensationSummary, { params: { eventId }, signal });
}

export type StatementFileFormat = 'CSV' | 'XLSX' | 'PDF';

/** 회차의 결제사별 정산서 내려받기 */
export async function downloadEventStatements(eventId: string, format: StatementFileFormat): Promise<DownloadedFile> {
  const { partnerApi, OPERATIONS } = await load();
  const r = await partnerApi().send<Blob | string>(OPERATIONS.createPartnerEventSettlementExport, { params: { eventId }, body: { format }, timeoutMs: 60_000 });
  return { blob: asBlob(r.data, r.headers), filename: filenameOf(r.headers, `회차정산서.${format.toLowerCase()}`) };
}

/** 정산서 하나 내려받기(상품 정산서) */
export async function downloadStatement(statementId: string, format: StatementFileFormat): Promise<DownloadedFile> {
  const { partnerApi, OPERATIONS } = await load();
  const r = await partnerApi().send<Blob | string>(OPERATIONS.createPartnerSettlementExport, { params: { statementId }, body: { format }, timeoutMs: 60_000 });
  return { blob: asBlob(r.data, r.headers), filename: filenameOf(r.headers, `정산서.${format.toLowerCase()}`) };
}
