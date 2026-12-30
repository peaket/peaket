// 정산 계좌·지급대행 등록·판매자 확인(settlement §6, ADR-0370 결정 1·3·4·5, F-07-7 I-04).
// 계좌번호 전체는 결제사 요청에만 넘기고 저장·로그·응답·예외 메시지에 남기지 않는다(ASVS 16.2.5).
import { dependencyUnavailable, ProblemError, uuidv7 } from '@peaket/platform';
import { REFUND_BANK_CODES } from '@peaket/validation/refund-account';
import { z } from 'zod';
import type { VerifiedReauth } from '../domain/ports.js';
import { addBusinessDays } from '../domain/business-calendar.js';
import {
  accountLast4,
  type KycRecord,
  type KycStatus,
  type PayoutAccountChangeRecord,
  type PayoutAccountRecord,
  type PayoutAgency,
  type PayoutAgencyResults,
  PG_STORES,
  type PgStore,
  SettlementProblem,
  type TossSellerStatus,
} from '../domain/settlement.js';
import { tossPayoutStoresOf } from '../domain/toss-seller.js';
import { PayoutAgencies, type PayoutAgencySyncInput, type PayoutAgencySyncResult } from './payout-agencies.js';
import { kstDateOf } from './portone-payouts.js';
import type { ScheduledTossCancellation } from './scheduled-toss-cancellation.js';
import type { SettlementDeps } from './settlement-deps.js';
import { errorReason, guard } from './settlement-problems.js';
import { holidaysOf } from './statement-transitions.js';

const parseIfMatch = (value: string | undefined): number => {
  if (value === undefined) throw new ProblemError({ type: 'precondition-required', status: 428, title: '고칠 판(If-Match)을 보내 주세요' });
  const m = /^"(\d+)"$/.exec(value.trim());
  if (!m) throw new ProblemError({ type: 'precondition-failed', status: 412, title: '다른 사람이 먼저 고쳤습니다' });
  return Number(m[1]);
};

/** 정산 계좌 변경 본문(F-07-7, 계약 PayoutAccountChange). 은행 코드는 packages/validation 두 자리 표, 계좌번호 숫자 6~20자리 */
const PayoutAccountChangeBody = z.strictObject({
  bankCode: z.string().refine((v) => /^[0-9]{2}$/.test(v) && REFUND_BANK_CODES.has(v)),
  accountNumber: z.string().regex(/^[0-9]{6,20}$/),
  holderName: z.string().min(1).max(100),
});
const parsePayoutAccountChange = (body: unknown): void => {
  if (!PayoutAccountChangeBody.safeParse(body).success) throw new ProblemError({ type: 'invalid-body', status: 400, title: '요청 본문이 올바르지 않습니다' });
};
const failedAgencies = (agencies: PayoutAgencyResults): PayoutAgency[] => (['TOSS_STANDARD', 'TOSS_ESCROW', 'TOSS_ONSITE', 'PORTONE'] as const).filter((a) => agencies[a] === 'FAILED');
const payoutAccountOut = (a: PayoutAccountRecord) => ({
  bankCode: a.bankCode,
  payoutAccountLast4: a.accountLast4,
  holderVerified: a.holderVerified,
  holdUntil: a.holdUntil.toISOString(),
  agencySyncPending: a.agencySyncPending ?? false,
  version: a.version,
});

/** 등록 읽기(core 내부, ADR-0370 결정 4) */
export interface PayoutRegistrationView {
  payoutAccount: { bankCode: string; last4: string; holdUntil: string | null; holderVerified: boolean } | null;
  agencySyncPending: boolean;
  tossEnabled: boolean;
  portoneEnabled: boolean;
  tossSellers: { pgStore: PgStore; status: TossSellerStatus }[];
  portonePartnerRegistered: boolean;
  /** 계좌가 있고 켜진 결제사마다 등록이 끝났는가. 참이면 판매 승인을 다시 요청할 때 계좌를 받지 않는다(ADR-0673) */
  complete: boolean;
}

export type PayoutAccountsDeps = Pick<SettlementDeps, 'payoutAccountNotices' | 'store' | 'reauth' | 'clock' | 'log' | 'tossTransport' | 'signals' | 'portone' | 'portoneConfig' | 'holidays' | 'sellerCompanies'>;

const sellerUnverified = () => new SettlementProblem('payout-seller-unverified', 409, '판매자 확인이 끝나지 않아 정산 계좌를 받을 수 없습니다');

/** 계좌를 바꾼 뒤 지급을 멈추는 영업일(settlement §6) */
const HOLD_BUSINESS_DAYS = 3;

export class PayoutAccounts {
  constructor(
    private readonly d: PayoutAccountsDeps,
    private readonly cancellation: Pick<ScheduledTossCancellation, 'cancelScheduledTossPayouts'>,
  ) {}

  #now(): Date {
    return new Date(this.d.clock.now());
  }

  /**
   * 정산 계좌 등록과 변경(F-07-7 I-04, ADR-0674 결정 3, ADR-0370 결정 5, settlement §6). 차례: 재인증 → If-Match → 본문 → 지금 판매자 정보 읽기 → 예금주 조회·이름 비교 → 세 곳 수정.
   * 예금주는 core의 지금 상호·대표자와 견준다. 관제가 이름 변경을 승인하면 새 이름의 계좌만 받고, 그때 여기 판매자 확인의 이름도 함께 바꾼다(ADR-0673).
   * 불일치는 계좌를 그대로 두고 HOLDER_MISMATCH 행과 422, 모두 성공(또는 꺼짐으로 건너뜀)이면 판 조건부 갱신·3영업일 보류·ACCEPTED 행과 200,
   * 한 곳이라도 실패하면 같은 쓰기에 수정 대기(agency_sync_pending)·AGENCY_FAILED 행과 502다. 계좌번호는 결제사 요청에만 넘긴다.
   * 받은 변경(ACCEPTED·AGENCY_FAILED)은 보류 끝 날짜까지의 토스 REQUESTED 예약지급을 취소한다(I-06).
   */
  async putPayoutAccount(
    promoterId: string,
    sessionId: string,
    body: { bankCode: string; accountNumber: string; holderName: string },
    ifMatch: string | undefined,
    reauthToken: string | undefined,
  ): Promise<{ bankCode: string; payoutAccountLast4: string; holderVerified: boolean; holdUntil: string; agencySyncPending: boolean; version: number }> {
    return guard(async () => {
      let reauth: VerifiedReauth;
      try {
        reauth = await this.d.reauth.verify(reauthToken, { sessionId, act: 'PAYOUT_ACCOUNT' });
      } catch (e) {
        // 보안 로그: 파트너와 사유 종류만(토큰·계좌 없음, ASVS 16.3.3)
        this.d.log?.payoutAccountReauthRejected?.({ promoterId, reason: reauthToken === undefined ? 'missing' : 'invalid', at: this.#now() });
        throw e;
      }
      const expected = parseIfMatch(ifMatch);
      const current = await this.d.store.findPayoutAccount(promoterId);
      if ((current?.version ?? 0) !== expected) throw new ProblemError({ type: 'precondition-failed', status: 412, title: '다른 사람이 먼저 고쳤습니다' });
      parsePayoutAccountChange(body);
      if (!this.d.sellerCompanies) throw dependencyUnavailable(1);
      const seller = await this.d.sellerCompanies.current(promoterId);
      if (!seller) throw sellerUnverified();
      const result = await this.#agencies().sync({ promoterId, mode: 'CHANGE', ...seller, account: body });
      const now = this.#now();
      const last4 = accountLast4(body.accountNumber);
      const change = (r: PayoutAccountChangeRecord['result'], holdUntil: Date | null): PayoutAccountChangeRecord => ({
        id: uuidv7(this.d.clock),
        promoterId,
        actorAccountId: reauth.accountId,
        reauthJti: reauth.jti,
        result: r,
        bankCode: body.bankCode,
        accountLast4: last4,
        holdUntil,
        agencyResults: result.agencies,
        reauthFactors: [...reauth.factors],
        createdAt: now,
        auditSentAt: null,
        auditRefusedCount: 0,
        auditFailedAt: null,
      });
      if (!result.holderMatched) {
        await this.d.store.insertPayoutAccountChange(change('HOLDER_MISMATCH', null));
        this.d.signals?.payoutAccountChange?.('HOLDER_MISMATCH');
        throw new SettlementProblem('payout-account-holder-mismatch', 422, '예금주가 판매자 상호나 대표자와 다릅니다');
      }
      const failed = failedAgencies(result.agencies);
      // 처음 등록에는 보류를 걸지 않는다. 가로챌 옛 계좌가 없다(ADR-0674 결정 3)
      const holdUntil = current ? addBusinessDays(now, HOLD_BUSINESS_DAYS, holidaysOf(this.d)) : now;
      const record: PayoutAccountRecord = { promoterId, bankCode: body.bankCode, accountLast4: last4, version: expected + 1, changedAt: now, holdUntil, holderVerified: true, agencySyncPending: failed.length > 0 };
      const outcome = failed.length > 0 ? 'AGENCY_FAILED' : 'ACCEPTED';
      const changed = change(outcome, holdUntil);
      const written = await this.d.store.writePayoutChanges({ payoutAccount: { record, expectedVersion: expected }, payoutAccountChange: changed });
      if (!written.ok) throw new ProblemError({ type: 'precondition-failed', status: 412, title: '다른 사람이 먼저 고쳤습니다' });
      await this.#copySellerNames(promoterId, seller.company, now);
      this.d.signals?.payoutAccountChange?.(outcome);
      await this.#tellPartner(changed, holdUntil);
      this.d.signals?.agencySyncPending?.(await this.d.store.countAgencySyncPending());
      // 보류 기간에 지급일이 오는 토스 예약지급을 취소한다(실패해도 변경은 남고, 묶음 판정·09시가 보류로 막는다)
      try {
        await this.cancellation.cancelScheduledTossPayouts({ promoterId, reason: 'ACCOUNT_CHANGE', payoutDateThrough: kstDateOf(holdUntil) });
      } catch (e) {
        this.d.log?.payoutJobFailed?.({ job: 'scheduled-payout-cancel', reason: errorReason(e), at: now });
      }
      if (failed.length > 0) throw new ProblemError({ type: 'payout-agency-update-failed', status: 502, title: '결제사에 정산 계좌를 반영하지 못했습니다', extensions: { failedAgencies: failed } });
      return payoutAccountOut(record);
    });
  }

  /** 계정을 빼앗겨 계좌가 바뀌었으면 보류 기간 안에 알아채야 하므로 바로 알린다. 실패하면 정산 일꾼이 다시 보낸다(ops-intake.ts) */
  async #tellPartner(change: PayoutAccountChangeRecord, holdUntil: Date): Promise<void> {
    try {
      await this.d.payoutAccountNotices?.changed({ changeId: change.id, promoterId: change.promoterId, changedAt: change.createdAt, holdUntil });
    } catch (e) {
      this.d.log?.payoutJobFailed?.({ job: 'payout-account-notice', reason: errorReason(e), at: this.#now() });
    }
  }

  /** 지금 정산 계좌(파트너 GET, ETag = 판). 계좌가 없으면 null 칸과 판 0 */
  async getPayoutAccount(promoterId: string): Promise<{ bankCode: string | null; payoutAccountLast4: string | null; holderVerified: boolean; holdUntil: string | null; agencySyncPending: boolean; version: number }> {
    const a = await this.d.store.findPayoutAccount(promoterId);
    if (!a) return { bankCode: null, payoutAccountLast4: null, holderVerified: false, holdUntil: null, agencySyncPending: false, version: 0 };
    return { ...payoutAccountOut(a), holdUntil: a.holdUntil.getTime() > this.d.clock.now() ? a.holdUntil.toISOString() : null };
  }

  #agencies(): PayoutAgencies {
    return new PayoutAgencies({ store: this.d.store, portone: this.d.portone, portoneConfig: this.d.portoneConfig, toss: this.d.tossTransport, clock: this.d.clock });
  }

  /**
   * 지급대행 등록(판매 승인 요청, core 내부 경로, ADR-0370 결정 1·3). 포트원 플랫폼이 꺼져 있으면 holderChecked false·모두 SKIPPED이고 아무것도 쓰지 않는다.
   * 맞으면 은행·끝 4자리(보류 없음)·판매자 확인(PENDING, 상호·대표자)을 남기고, 한 곳이라도 실패하면 502(성공한 곳은 남는다).
   * 이미 등록한 계좌는 여기서 바꾸지 않는다: 다른 계좌면 409이고, 같은 계좌면 끝나지 않은 결제사 등록만 이어 한다(ADR-0673).
   */
  async registerPayoutAgencies(input: Omit<PayoutAgencySyncInput, 'mode'>): Promise<{ bankCode: string; accountLast4: string; holderChecked: boolean; agencies: PayoutAgencySyncResult['agencies'] }> {
    return guard(async () => {
      const last4 = accountLast4(input.account.accountNumber);
      const current = await this.d.store.findPayoutAccount(input.promoterId);
      if (current && (current.bankCode !== input.account.bankCode || current.accountLast4 !== last4)) {
        throw new SettlementProblem('payout-account-already-registered', 409, '이미 등록한 정산 계좌가 있습니다. 정산 계좌 화면에서 바꿔 주세요');
      }
      const result = await this.#agencies().sync({ ...input, mode: 'REGISTER' });
      if (!result.holderChecked) return { bankCode: input.account.bankCode, accountLast4: last4, holderChecked: false, agencies: result.agencies };
      if (!result.holderMatched) throw new SettlementProblem('payout-account-holder-mismatch', 422, '예금주가 판매자 상호나 대표자와 다릅니다');
      const now = this.#now();
      if (!current) {
        await this.d.store.savePayoutAccount({ promoterId: input.promoterId, bankCode: input.account.bankCode, accountLast4: last4, version: 1, changedAt: now, holdUntil: now, holderVerified: true, agencySyncPending: false });
      }
      const kyc = await this.d.store.findKyc(input.promoterId);
      const sameSeller = kyc?.legalName === input.company.name && kyc?.representative === input.company.representativeName;
      if (!(kyc?.status === 'VERIFIED' && sameSeller)) {
        await this.d.store.saveKyc({
          promoterId: input.promoterId,
          status: 'PENDING',
          businessVerified: false,
          representativeVerified: false,
          legalName: input.company.name,
          representative: input.company.representativeName,
          verifiedAt: null,
          source: 'MANUAL',
          updatedAt: now,
        });
      }
      const failed = failedAgencies(result.agencies);
      if (failed.length > 0) throw new ProblemError({ type: 'payout-agency-update-failed', status: 502, title: '결제사에 정산 계좌를 반영하지 못했습니다', extensions: { failedAgencies: failed } });
      return { bankCode: input.account.bankCode, accountLast4: last4, holderChecked: true, agencies: result.agencies };
    });
  }

  /** 08시 계좌 대조와 정산서 화면이 쓰는 상호·대표자를 지금 값으로 맞춘다. 판매자 확인 상태는 그대로 둔다 */
  async #copySellerNames(promoterId: string, { name: legalName, representativeName: representative }: PayoutAgencySyncInput['company'], now: Date): Promise<void> {
    const kyc = await this.d.store.findKyc(promoterId);
    if (kyc?.legalName === legalName && kyc.representative === representative) return;
    const unverified = { promoterId, status: 'PENDING', businessVerified: false, representativeVerified: false, verifiedAt: null, source: 'MANUAL' } as const;
    await this.d.store.saveKyc({ ...(kyc ?? unverified), legalName, representative, updatedAt: now });
  }

  /** 등록 읽기(core 판매 승인 조건·관제 상세, ADR-0370 결정 4). 결제사의 셀러·파트너 ID 원문은 싣지 않는다 */
  async getPayoutRegistration(promoterId: string): Promise<PayoutRegistrationView> {
    const [account, partner] = await Promise.all([this.d.store.findPayoutAccount(promoterId), this.d.store.findPortonePartner(promoterId)]);
    const tossSellers: PayoutRegistrationView['tossSellers'] = [];
    for (const pgStore of PG_STORES) {
      const row = await this.d.store.findTossSeller(promoterId, pgStore);
      if (row) tossSellers.push({ pgStore, status: row.status });
    }
    const now = this.d.clock.now();
    const portoneEnabled = this.d.portone !== undefined && this.d.portoneConfig !== undefined;
    const tossRegistered = tossPayoutStoresOf(this.d.tossTransport).every((pgStore) => tossSellers.some((s) => s.pgStore === pgStore));
    return {
      complete: account !== undefined && (!portoneEnabled || partner !== undefined) && tossRegistered,
      payoutAccount: account ? { bankCode: account.bankCode, last4: account.accountLast4, holdUntil: account.holdUntil.getTime() > now ? account.holdUntil.toISOString() : null, holderVerified: account.holderVerified } : null,
      agencySyncPending: account?.agencySyncPending ?? false,
      tossEnabled: this.d.tossTransport !== undefined,
      portoneEnabled,
      tossSellers,
      portonePartnerRegistered: partner !== undefined,
    };
  }

  /** 판매 승인 때 판매자 확인을 쓴다(core 내부 경로, ADR-0370 결정 4). 같은 값이면 행을 그대로 둔다(멱등) */
  async verifySeller(promoterId: string, input: { legalName: string; representative: string; verifiedAt: Date }): Promise<{ status: 'VERIFIED' }> {
    const kyc = await this.d.store.findKyc(promoterId);
    const same =
      kyc?.status === 'VERIFIED' && kyc.businessVerified && kyc.representativeVerified && kyc.legalName === input.legalName && kyc.representative === input.representative && kyc.verifiedAt?.getTime() === input.verifiedAt.getTime();
    if (!same) {
      await this.d.store.saveKyc({
        source: 'MANUAL',
        ...kyc,
        promoterId,
        status: 'VERIFIED',
        businessVerified: true,
        representativeVerified: true,
        legalName: input.legalName,
        representative: input.representative,
        verifiedAt: input.verifiedAt,
        updatedAt: this.#now(),
      });
    }
    return { status: 'VERIFIED' };
  }

  async recordKyc(
    promoterId: string,
    status: KycStatus,
    o: {
      businessVerified?: boolean;
      representativeVerified?: boolean;
      legalName?: string;
      representative?: string;
      source?: string;
      tossSellerId?: string;
      tossSellerStatus?: TossSellerStatus;
    } = {},
  ): Promise<KycRecord> {
    const now = new Date(this.d.clock.now());
    const record: KycRecord = {
      promoterId,
      status,
      businessVerified: o.businessVerified ?? status === 'VERIFIED',
      representativeVerified: o.representativeVerified ?? status === 'VERIFIED',
      legalName: o.legalName ?? null,
      representative: o.representative ?? null,
      verifiedAt: status === 'VERIFIED' ? now : null,
      source: o.source ?? 'MANUAL',
      updatedAt: now,
      ...(o.tossSellerId === undefined ? {} : { tossSellerId: o.tossSellerId }),
      ...(o.tossSellerStatus === undefined ? {} : { tossSellerStatus: o.tossSellerStatus }),
    };
    await this.d.store.saveKyc(record);
    return record;
  }
}
