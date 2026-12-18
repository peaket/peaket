// 모듈 조립 파일: 포트에 어댑터를 묶는다(층 규칙의 밖. 모든 층을 가져온다, BUILD_ORDER PRF-180).
import { type DynamicModule, Module } from '@nestjs/common';
import { INTERNAL_TOKEN, InternalTokenGuard } from '@peaket/platform';
import { CLOCK, type Clock } from '@peaket/platform';
import { AcceptPaymentCommand } from './application/accept-payment-command.js';
import { BatchGetPaymentStates } from './application/batch-get-payment-states.js';
import { ReceivePaymentWebhook, type ReceivePaymentWebhookDeps } from './application/receive-payment-webhook.js';
import type { PaymentCommandLog, PaymentCommandSignals, PaymentCommandStore, PaymentStateReader } from './domain/ports.js';
import { InternalCircuitsController, PG_CIRCUITS, type PgCircuitsSource } from './inbound/internal-circuits.controller.js';
import { ASSIGN_EVENT_PG, InternalPgAssignmentsController } from './inbound/internal-pg-assignments.controller.js';
import { InternalPaymentToolsController, PAYMENT_TOOLS } from './inbound/internal-payment-tools.controller.js';
import { PaymentWebhookController, SETTLEMENT_WEBHOOK_RECEIVER } from './inbound/payment-webhook.controller.js';
import type { AssignEventPg } from './application/assign-event-pg.js';
import type { PaymentToolsPort } from './application/payment-tools.js';

export interface PaymentModuleDeps {
  readonly store: PaymentCommandStore;
  readonly reader: PaymentStateReader;
  readonly log: PaymentCommandLog;
  readonly signals: PaymentCommandSignals;
  /** 웹훅 받기의 포트(BUILD_ORDER HOT-150). 시계는 플랫폼 CLOCK이다 */
  readonly webhook: Omit<ReceivePaymentWebhookDeps, 'clock'>;
  /** 결제사 서킷 등록부(늦게 묶는다). 없으면 모두 closed로 답한다 */
  readonly circuits?: PgCircuitsSource;
  /** 회차 결제사 지정 쓰임새(내부 HTTP, F-07-4). 없으면 그 경로만 503이다 */
  readonly assignPg?: Pick<AssignEventPg, 'execute'>;
  /** 토스 지급·셀러 웹훅 수신기(운영 계약·키가 없으면 비운다). */
  readonly settlementWebhook?: { receive(headers: Record<string, string | string[] | undefined>, rawBody: Buffer): Promise<'ACCEPTED' | 'REJECTED' | 'IGNORED' | 'STORE_FAILED'> };
  /** 운영 결제 도구 쓰임새(ADR-0477). 없으면 내부 경로가 503이다 */
  readonly paymentTools?: PaymentToolsPort;
}

@Module({})
export class PaymentModule {
  /** 유스케이스 AcceptPaymentCommand·BatchGetPaymentStates·ReceivePaymentWebhook과 웹훅 경로를 싣는다. 시계는 플랫폼 CLOCK */
  static register(deps: PaymentModuleDeps): DynamicModule {
    return {
      module: PaymentModule,
      controllers: [PaymentWebhookController, InternalCircuitsController, InternalPgAssignmentsController, InternalPaymentToolsController],
      providers: [
        { provide: PG_CIRCUITS, useValue: deps.circuits ?? (() => undefined) },
        ...(deps.paymentTools ? [{ provide: PAYMENT_TOOLS, useValue: deps.paymentTools }] : []),
        ...(deps.assignPg ? [{ provide: ASSIGN_EVENT_PG, useValue: deps.assignPg }] : []),
        { provide: SETTLEMENT_WEBHOOK_RECEIVER, useValue: deps.settlementWebhook },
        { provide: INTERNAL_TOKEN, useValue: process.env.PEAKET_INTERNAL_TOKEN },
        InternalTokenGuard,
        { provide: AcceptPaymentCommand, inject: [CLOCK], useFactory: (clock: Clock) => new AcceptPaymentCommand({ store: deps.store, clock, log: deps.log, signals: deps.signals }) },
        { provide: BatchGetPaymentStates, useFactory: () => new BatchGetPaymentStates({ reader: deps.reader, signals: deps.signals }) },
        { provide: ReceivePaymentWebhook, inject: [CLOCK], useFactory: (clock: Clock) => new ReceivePaymentWebhook({ ...deps.webhook, clock }) },
      ],
    };
  }
}
