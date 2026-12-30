// 토스 지급대행 셀러: 등록과 셀러 상태 반영(settlement §3·§6, ADR-0369 결정 3·4·9).
import { ProblemError, uuidv7 } from '@peaket/platform';
import { retryPayoutDate, submitDeadlineFor } from '../domain/payout-failure.js';
import { accountLast4, type PgStore, SettlementProblem, TOSS_SELLER_STATUSES, type TossSellerRecord, type TossSellerStatus } from '../domain/settlement.js';
import { parseTossSellerRegistration, tossPayoutStoresOf, tossRefSellerId, type TossSellerRegistrationInput } from '../domain/toss-seller.js';
import { caseOf } from './case-request.js';
import type { ScheduledTossCancellation } from './scheduled-toss-cancellation.js';
import type { SettlementDeps } from './settlement-deps.js';
import { errorReason, guard } from './settlement-problems.js';
import { confirmTransition, holidaysOf } from './statement-transitions.js';

export type TossSellersDeps = Pick<SettlementDeps, 'store' | 'clock' | 'log' | 'tossTransport' | 'signals' | 'holidays'>;

export class TossSellers {
  constructor(
    private readonly d: TossSellersDeps,
    private readonly cancellation: Pick<ScheduledTossCancellation, 'cancelScheduledTossPayouts'>,
  ) {}

  #now(): Date {
    return new Date(this.d.clock.now());
  }

  /**
   * 토스 셀러 등록(F-07-6 ADR-0369 결정 3, settlement §3). 지급대행을 쓰는 결제 상점마다 한 번씩 등록하고 상점마다 toss_seller 한 행을 남긴다.
   * 이미 행이 있는 상점은 등록 요청을 다시 보내지 않고 셀러 단건 조회로 상태만 고친다. 한 상점이 실패해도 다른 상점 결과는 남기고 502다.
   * 계좌번호는 결제사로 넘길 때만 쓰고 저장·로그·응답·예외 메시지에 남기지 않는다(ASVS 16.2.5).
   */
  async registerTossSellers(input: TossSellerRegistrationInput): Promise<{ bankCode: string; accountLast4: string; sellers: { pgStore: PgStore; status: TossSellerStatus }[] }> {
    return guard(async () => {
      const body = parseTossSellerRegistration(input);
      const transport = this.d.tossTransport;
      if (!transport) throw new SettlementProblem('payout-gateway-unavailable', 503, '지급대행을 아직 시작할 수 없습니다');
      const sellers: { pgStore: PgStore; status: TossSellerStatus }[] = [];
      const failedStores: PgStore[] = [];
      for (const pgStore of tossPayoutStoresOf(transport)) {
        try {
          const existing = await this.d.store.findTossSeller(body.promoterId, pgStore);
          if (existing) {
            const fact = await transport.getSeller(pgStore, existing.tossSellerId);
            const now = this.#now();
            await this.d.store.saveTossSeller({ ...existing, status: fact.status, statusCheckedAt: now, updatedAt: now });
            sellers.push({ pgStore, status: fact.status });
            continue;
          }
          const refSellerId = tossRefSellerId(body.promoterId, pgStore);
          const created = await transport.registerSeller(pgStore, { refSellerId, businessType: body.businessType, company: body.company, account: body.account });
          const now = this.#now();
          await this.d.store.saveTossSeller({ promoterId: body.promoterId, pgStore, tossSellerId: created.tossSellerId, refSellerId, status: created.status, businessType: body.businessType, registeredAt: now, statusCheckedAt: now, updatedAt: now });
          sellers.push({ pgStore, status: created.status });
        } catch {
          // 그 상점만 실패로 둔다(다른 상점 결과는 남긴다). 오류 글에는 계좌번호가 있을 수 있어 싣지 않는다
          failedStores.push(pgStore);
        }
      }
      if (failedStores.length > 0) throw new ProblemError({ type: 'toss-seller-registration-failed', status: 502, title: '결제사 셀러 등록에 실패했습니다', extensions: { failedStores } });
      return { bankCode: body.account.bankCode, accountLast4: accountLast4(body.account.accountNumber), sellers };
    });
  }

  /**
   * 셀러 단건 조회 결과 반영(seller.changed·재등록·지급 실패 뒤 조회, ADR-0369 결정 4·9). 그 상점 toss_seller만 바꾸고 PEAKET 판매자 확인(seller_kyc)은 바꾸지 않는다.
   * KYC_REQUIRED면 CS SELLER_KYC_REQUIRED(사건 키 seller-kyc:{셀러 ID}:{확인 시각}), APPROVED면 그 파트너·상점의 HELD·KYC 토스 정산서를 CONFIRMED로 돌리고
   * (PEAKET 확인이 안 끝났으면 건너뜀) 그 셀러의 한도/KYC 실패 지급 건을 새 순번으로 한 번 다시 보낸다.
   */
  async applyTossSellerFact(fact: { pgStore: PgStore; tossSellerId: string; status: TossSellerStatus; checkedAt: Date }): Promise<void> {
    return guard(async () => {
      if (!TOSS_SELLER_STATUSES.includes(fact.status)) throw new SettlementProblem('invalid-query', 400, '셀러 상태가 맞지 않습니다');
      const row = await this.d.store.findTossSellerById(fact.tossSellerId);
      if (!row) return;
      const now = this.#now();
      await this.d.store.saveTossSeller({ ...row, status: fact.status, statusCheckedAt: fact.checkedAt, updatedAt: now });
      if (fact.status === 'KYC_REQUIRED') {
        await this.d.store.insertCaseRequests([caseOf('SELLER_KYC_REQUIRED', row.tossSellerId, `seller-kyc:${row.tossSellerId}:${fact.checkedAt.toISOString()}`, now)]);
        // 지급 요청 뒤 KYC가 필요해지면 그 상점의 이미 접수된 예약지급을 취소한다(F-07-7 I-06, settlement §12). 실패해도 셀러 상태 반영은 그대로다
        try {
          await this.cancellation.cancelScheduledTossPayouts({ promoterId: row.promoterId, pgStore: row.pgStore, reason: 'KYC' });
        } catch (e) {
          this.d.log?.payoutJobFailed?.({ job: 'scheduled-payout-cancel', pgStore: row.pgStore, reason: errorReason(e), at: now });
        }
      }
      this.d.signals?.sellerKycRequired('TOSS', await this.d.store.countTossSellers('KYC_REQUIRED'));
      if (fact.status === 'APPROVED') {
        await this.#releaseKycHolds(row, now);
        await this.#retryKycFailures(row, now);
      }
    });
  }

  /** 셀러 APPROVED 확인 뒤 그 파트너·상점의 HELD·KYC 토스 정산서를 CONFIRMED로(T8, 감사 사유 toss-seller-approved, 행위자 system) */
  async #releaseKycHolds(seller: TossSellerRecord, now: Date): Promise<void> {
    const kyc = await this.d.store.findKyc(seller.promoterId);
    if (!(kyc?.status === 'VERIFIED' && kyc.businessVerified && kyc.representativeVerified)) return;
    for (const s of await this.d.store.listHeldStatementsOf(seller.promoterId, 'TOSS', seller.pgStore)) {
      if (s.holdReason !== 'KYC') continue;
      const { transition } = confirmTransition(this.d.clock, s, now, { from: ['HELD'], reason: 'toss-seller-approved', actor: 'system' });
      // 다른 전이가 먼저 썼으면 건너뛴다(다음 묶음 판정이 다시 본다)
      await this.d.store.transitionStatement(transition);
    }
  }

  /** 셀러 APPROVED 확인 뒤 그 셀러의 한도/KYC 실패 지급 건을 새 순번으로 한 번(ADR-0369 결정 8·9). 이미 대신한 건이 있으면 저장소가 거절한다 */
  async #retryKycFailures(seller: TossSellerRecord, now: Date): Promise<void> {
    for (const p of await this.d.store.listUnretriedFailedPayouts({ promoterId: seller.promoterId, pgStore: seller.pgStore, failureClass: 'LIMIT_KYC' })) {
      const payoutDate = retryPayoutDate(now, holidaysOf(this.d));
      await this.d.store.writePayoutChanges({
        retries: [{ oldPayoutId: p.payoutId, newPayoutId: uuidv7(this.d.clock), auditId: uuidv7(this.d.clock), payoutDate, autoRetryCount: p.autoRetryCount, actor: 'system', reason: 'LIMIT_KYC', at: now }],
        batch: { batchId: p.batchId, set: { nextSubmitAt: now, submitDeadlineAt: submitDeadlineFor(payoutDate, holidaysOf(this.d)), updatedAt: now } },
      });
    }
  }
}
