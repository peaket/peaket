// 모듈 조립 파일: 본인확인 포트에 어댑터를 묶는다. 세션 컨텍스트가 토큰에 실을 계정 값(ACCOUNT_CLAIMS)을 전역으로 내준다.
import { type DynamicModule, Module } from '@nestjs/common';
import { CLOCK, type Clock } from '@peaket/platform';
import { ACCOUNT_CLAIMS, ACCOUNT_CLOSURE, ACCOUNT_ERASER, type AccountClosure, FRAUD_HOLDS, REVERIFICATIONS, STAFF_PHONE_VERIFICATION, VERIFICATION_RENEWALS } from '../session/index.js';
import { VerificationStaffPhone } from './adapters/verification-staff-phone.js';
import { DrizzleVerificationStore } from './adapters/db/drizzle-verification-store.js';
import { MemoryVerificationStore } from './adapters/memory-verification-store.js';
import { VerificationClaims } from './adapters/verification-claims.js';
import { VerificationEraser } from './adapters/verification-eraser.js';
import { VerificationHolds } from './adapters/verification-holds.js';
import { SetRestrictedCiHold } from './application/set-restricted-ci-hold.js';
import { CheckReverification } from './application/check-reverification.js';
import { ConfirmVerification } from './application/confirm-verification.js';
import { NotifyVerificationRenewal } from './application/notify-verification-renewal.js';
import { GetVerificationResult } from './application/get-verification-result.js';
import { StartBoothReverification } from './application/start-booth-reverification.js';
import { StartVerification } from './application/start-verification.js';
import { VerifyBoothReverification } from './application/verify-booth-reverification.js';
import { BOOTH_REVERIFICATIONS, BOOTH_SIGNALS, type BoothReverificationSignals, type BoothReverificationStore, IDENTITY_HASHERS, type IdentityHashers, MINOR_CONTRACT_SIGNER, type MinorContractOrders, type MinorContractTokenSigner, PHONE_REFS, type PhoneRefs, VERIFICATION_PROVIDER, VERIFICATION_STORE, type VerificationProvider, type VerificationStore } from './domain/ports.js';
import { BoothReverificationController, VerificationController } from './inbound/verification.controller.js';
import { MinorContractController } from './inbound/minor-contract.controller.js';
import { MinorContractCheck } from './application/minor-contract-check.js';
import type { PublicKeys } from '../session/index.js';

export interface VerificationModuleOptions {
  storage: 'database' | 'memory';
  provider: VerificationProvider;
  hashers: IdentityHashers;
  /** 본인확인 번호의 연락처 가명(identity §9.1). 없으면 쓰지 않는다 */
  phoneRefs?: PhoneRefs;
  /** 부스 대조 지표(identity_booth_reverifications_total{result}). 없으면 세지 않는다 */
  boothSignals?: BoothReverificationSignals;
  /** MINOR_CONTRACT 확인 POST의 resultToken 서명기(F-06-3). 없으면 토큰을 붙이지 않는다 */
  minorContractSigner?: MinorContractTokenSigner;
  /** resultToken 검증에 쓰는 팬 공개키 묶음(F-06-3) */
  minorContractPublicKeys?: PublicKeys;
  /** 주문별 결제자·결제 승인 시각(F-06-3). 없으면 확인 경로가 503이다 */
  minorContractOrders?: MinorContractOrders;
}

@Module({})
export class VerificationModule {
  static register(o: VerificationModuleOptions): DynamicModule {
    return {
      module: VerificationModule,
      global: true,
      controllers: [VerificationController, BoothReverificationController, MinorContractController],
      providers: [
        StartVerification,
        {
          provide: StartBoothReverification,
          useFactory: (store: VerificationStore, provider: VerificationProvider, closure: AccountClosure, clock: Clock, signals: BoothReverificationSignals) => new StartBoothReverification({ store, provider, closure, clock, signals }),
          inject: [VERIFICATION_STORE, VERIFICATION_PROVIDER, ACCOUNT_CLOSURE, CLOCK, BOOTH_SIGNALS],
        },
        {
          provide: VerifyBoothReverification,
          useFactory: (booth: BoothReverificationStore, clock: Clock) => new VerifyBoothReverification({ booth, clock }),
          inject: [BOOTH_REVERIFICATIONS, CLOCK],
        },
        ConfirmVerification,
        GetVerificationResult,
        o.storage === 'database' ? { provide: VERIFICATION_STORE, useClass: DrizzleVerificationStore } : { provide: VERIFICATION_STORE, useValue: new MemoryVerificationStore() },
        { provide: BOOTH_REVERIFICATIONS, useExisting: VERIFICATION_STORE },
        { provide: BOOTH_SIGNALS, useValue: o.boothSignals ?? { result: () => undefined } },
        { provide: VERIFICATION_PROVIDER, useValue: o.provider },
        { provide: IDENTITY_HASHERS, useValue: o.hashers },
        ...(o.minorContractSigner ? [{ provide: MINOR_CONTRACT_SIGNER, useValue: o.minorContractSigner }] : []),
        {
          provide: MinorContractCheck,
          useFactory: (store: VerificationStore, clock: Clock) =>
            new MinorContractCheck({
              store,
              clock,
              publicKeys: o.minorContractPublicKeys ?? { jwks: () => ({ keys: [] }) },
              orders: o.minorContractOrders ?? { basis: async () => undefined },
            }),
          inject: [VERIFICATION_STORE, CLOCK],
        },
        ...(o.phoneRefs ? [{ provide: PHONE_REFS, useValue: o.phoneRefs }] : []),
        SetRestrictedCiHold,
        // 추가 검증 제출의 본인확인 재통과 확인(gRPC, queue-svc만, BOT-090)
        CheckReverification,
        { provide: ACCOUNT_CLAIMS, useFactory: (store: VerificationStore, closure: AccountClosure, clock: Clock) => new VerificationClaims(store, closure, clock), inject: [VERIFICATION_STORE, ACCOUNT_CLOSURE, CLOCK] },
        { provide: STAFF_PHONE_VERIFICATION, useFactory: (store: VerificationStore) => new VerificationStaffPhone(store), inject: [VERIFICATION_STORE] },
        { provide: FRAUD_HOLDS, useFactory: (store: VerificationStore) => new VerificationHolds(store), inject: [VERIFICATION_STORE] },
        { provide: ACCOUNT_ERASER, useFactory: (store: VerificationStore) => new VerificationEraser(store), inject: [VERIFICATION_STORE] },
        NotifyVerificationRenewal,
        { provide: VERIFICATION_RENEWALS, useExisting: NotifyVerificationRenewal },
        { provide: REVERIFICATIONS, useExisting: ACCOUNT_CLAIMS },
      ],
      exports: [ACCOUNT_CLAIMS, REVERIFICATIONS, VERIFICATION_RENEWALS, ACCOUNT_ERASER, FRAUD_HOLDS, STAFF_PHONE_VERIFICATION, SetRestrictedCiHold, CheckReverification],
    };
  }
}
