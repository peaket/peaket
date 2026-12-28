// 지�??�인 ?�무 모듈 조립.
import { type DynamicModule, Global, Module, type MiddlewareConsumer, type NestModule, type Provider, RequestMethod } from '@nestjs/common';
import { type Clock, type Database, CLOCK } from '@peaket/platform';
import type { AuditChain } from '../audit/audit.js';
import type { ApprovalFailureCases } from '../cases/index.js';
import { PayoutApprovals } from './application/payout-approvals.js';
import {
  APPROVAL_REAUTH_VERIFIER,
  isSettlementPaymentClient,
  PAYOUT_APPROVAL_STORE,
  PAYOUT_PAYMENT_CLIENT,
  SETTLEMENT_PAYMENT_CLIENT,
  type ApprovalReauthVerifier,
  type PayoutApprovalStore,
  type PayoutPaymentClient,
  type SettlementPaymentClient,
  type StatementDisputeCaseClosing,
} from './domain/ports.js';
import { DrizzlePayoutApprovalStore } from './adapters/db/drizzle-store.js';
import { MemoryPayoutApprovalStore } from './adapters/memory-store.js';
import { UnavailableApprovalVerifier } from './adapters/jwks-approval-verifier.js';
import { UnavailablePayoutPaymentClient } from './adapters/payment-http.js';
import { InternalPayoutApprovalsController } from './inbound/internal-payout-approvals.controller.js';
import { PayoutsController } from './inbound/payouts.controller.js';

export interface PayoutsModuleDeps {
  readonly store?: PayoutApprovalStore;
  readonly payments: PayoutPaymentClient;
  readonly reauth?: ApprovalReauthVerifier;
  /** payment-svc 정산서 이의 기각·수기 조정 경로. 없으면 payments가 그 경로도 가지면 그것을, 아니면 503 대역을 쓴다 */
  readonly settlementPayments?: SettlementPaymentClient;
  /** ?�기 ?�트???�행 감사(OPSV-03). ?�태 ?�??감사???�?�소가 같�? ?�랜??��???�다 */
  readonly audit?: AuditChain;
  /** CS '승인 업무 실행 실패' 건(F-06-2 ADR-0364 결정 6) */
  readonly failureCases?: ApprovalFailureCases;
  readonly disputeCases?: StatementDisputeCaseClosing;
}

/**
 * 정산서 승인 브리프 응답은 성공·403·404·503 모두 no-store다(F-06-3 S3, 계획 §3.2). 403은 경로 역할 가드가 처리기 앞에서 끝나
 * `@Header`가 붙지 않으므로, 가드보다 먼저 도는 미들웨어에서 머리를 단다(ticket-svc의 privateNoStore와 같은 꼴).
 */
const approvalBriefNoStore = (_req: unknown, res: { setHeader(name: string, value: string): unknown }, next: () => void): void => {
  res.setHeader('cache-control', 'no-store');
  next();
};

@Global()
@Module({})
export class PayoutsModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(approvalBriefNoStore).forRoutes({ path: 'v1/ops/settlements/:statementId/approval-brief', method: RequestMethod.GET });
  }

  static register(
    o:
      | { storage: 'memory'; deps?: Partial<PayoutsModuleDeps>; audit?: AuditChain }
      | ({ storage: 'database'; database: Database } & PayoutsModuleDeps),
  ): DynamicModule {
    const payments = o.storage === 'database' ? o.payments : o.deps?.payments;
    const settlementPayments = (o.storage === 'database' ? o.settlementPayments : o.deps?.settlementPayments) ?? (isSettlementPaymentClient(payments) ? payments : new UnavailablePayoutPaymentClient());
    const providers: Provider[] = [
      { provide: SETTLEMENT_PAYMENT_CLIENT, useValue: settlementPayments },
      {
        provide: PayoutApprovals,
        useFactory: (store: PayoutApprovalStore, payments: PayoutPaymentClient, reauth: ApprovalReauthVerifier, clock: Clock, settlements: SettlementPaymentClient) =>
          new PayoutApprovals({
            store,
            payments,
            reauth,
            clock,
            settlements,
            ...((o.storage === 'database' ? o.audit : o.deps?.audit) ? { audit: o.storage === 'database' ? o.audit! : o.deps!.audit! } : {}),
            ...((o.storage === 'database' ? o.failureCases : o.deps?.failureCases) ? { failureCases: o.storage === 'database' ? o.failureCases! : o.deps!.failureCases! } : {}),
            ...((o.storage === 'database' ? o.disputeCases : o.deps?.disputeCases) ? { disputeCases: o.storage === 'database' ? o.disputeCases! : o.deps!.disputeCases! } : {}),
          }),
        inject: [PAYOUT_APPROVAL_STORE, PAYOUT_PAYMENT_CLIENT, APPROVAL_REAUTH_VERIFIER, CLOCK, SETTLEMENT_PAYMENT_CLIENT],
      },
    ];
    if (o.storage === 'database') {
      return {
        module: PayoutsModule,
        global: true,
        controllers: [PayoutsController, InternalPayoutApprovalsController],
        providers: [
          ...providers,
          { provide: PAYOUT_APPROVAL_STORE, useValue: o.store ?? new DrizzlePayoutApprovalStore(o.database) },
          { provide: PAYOUT_PAYMENT_CLIENT, useValue: o.payments },
          { provide: APPROVAL_REAUTH_VERIFIER, useValue: o.reauth ?? new UnavailableApprovalVerifier() },
        ],
        exports: [PayoutApprovals, SETTLEMENT_PAYMENT_CLIENT],
      };
    }
    return {
      module: PayoutsModule,
      global: true,
      controllers: [PayoutsController, InternalPayoutApprovalsController],
      providers: [
        ...providers,
        { provide: PAYOUT_APPROVAL_STORE, useValue: o.deps?.store ?? new MemoryPayoutApprovalStore(o.audit) },
        { provide: PAYOUT_PAYMENT_CLIENT, useValue: o.deps?.payments ?? new UnavailablePayoutPaymentClient() },
        { provide: APPROVAL_REAUTH_VERIFIER, useValue: o.deps?.reauth ?? new UnavailableApprovalVerifier() },
      ],
      exports: [PayoutApprovals, SETTLEMENT_PAYMENT_CLIENT],
    };
  }
}
