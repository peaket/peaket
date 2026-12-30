// 공연예술통합전산망이 읽는 실제 원장 어댑터(R-T16 ⑰·⑱, F-07-16 G-1, ADR-0434 결정 3·7·8).
// payment-svc GetReconciledLedgerDay(대사 상태·금액·건수)와 purchase-svc GetDailyTicketCounts(표 수)를 차례로 부른다.
// payment가 PENDING이거나 어느 한쪽 호출이 실패하면 PENDING이다(그날을 보내지 않는다). 두 응답의 회차 합집합을 만들고
// 없는 숫자는 0으로 채운다. 로그에는 회차 ID·금액을 싣지 않고 kind·dependency·code만 남긴다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { createGrpcClient, type GrpcLbProfile } from '@peaket/platform';
import { paymentV1Payment, purchaseV1Ticketstats } from '@peaket/contracts/proto';
import { hostPort } from '../../catalog/index.js';
import type { LedgerDayTotals } from '../domain/daily-report.js';
import type { ReconciledLedger } from '../domain/ports.js';
import { HttpKopisGateway } from './http-kopis-gateway.js';
import type { KopisWiring } from '../../../maintenance-tasks.js';

const PROTO_LOAD_OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
const DEFAULT_DEADLINE_MS = 2_000;
const CAP_MS = 2_000;

type Unary = (req: object, md: grpc.Metadata, opts: grpc.CallOptions, cb: (e: grpc.ServiceError | null, v?: Record<string, unknown>) => void) => grpc.ClientUnaryCall;
type PaymentClient = grpc.Client & { GetReconciledLedgerDay: Unary };
type PurchaseClient = grpc.Client & { GetDailyTicketCounts: Unary };

type PaymentDayRow = { event_id?: unknown; approved_count?: unknown; approved_amount?: unknown; refunded_count?: unknown; refunded_amount?: unknown };
type TicketDayRow = { event_id?: unknown; sold_count?: unknown; refunded_count?: unknown; invitation_issued_count?: unknown; invitation_ended_count?: unknown };

/** 테스트가 갈아 끼울 수 있는 최소 클라이언트 면. 실제 조립은 아래 createClients가 만든다 */
export interface ReconciledLedgerPaymentClient {
  getReconciledLedgerDay(req: { report_date: string }): Promise<{ reconciled?: boolean; events?: unknown[] }>;
  close(): void;
}
export interface ReconciledLedgerPurchaseClient {
  getDailyTicketCounts(req: { report_date: string }): Promise<{ events?: unknown[] }>;
  close(): void;
}
export interface ReconciledLedgerClients {
  payment: ReconciledLedgerPaymentClient;
  purchase: ReconciledLedgerPurchaseClient;
}

export interface GrpcReconciledLedgerOptions {
  paymentAddress: string;
  purchaseAddress: string;
  profile?: GrpcLbProfile;
  internalToken?: string;
  deadlineMs?: number;
  log: { warn(obj: object, msg?: string): void };
  /** 시험용. 없으면 두 gRPC 클라이언트를 만든다 */
  clients?: ReconciledLedgerClients;
}

export class GrpcReconciledLedger implements ReconciledLedger {
  readonly #clients: ReconciledLedgerClients;
  readonly #log: GrpcReconciledLedgerOptions['log'];

  constructor(o: GrpcReconciledLedgerOptions) {
    this.#log = o.log;
    this.#clients = o.clients ?? createClients(o);
  }

  async day(reportDate: string): Promise<{ status: 'RECONCILED'; events: LedgerDayTotals[] } | { status: 'PENDING' }> {
    let payment: { reconciled?: boolean; events?: unknown[] };
    try {
      payment = await this.#clients.payment.getReconciledLedgerDay({ report_date: reportDate });
    } catch (err) {
      this.#unavailable('payment-svc', err);
      return { status: 'PENDING' };
    }
    if (payment.reconciled !== true) return { status: 'PENDING' };

    let tickets: { events?: unknown[] };
    try {
      tickets = await this.#clients.purchase.getDailyTicketCounts({ report_date: reportDate });
    } catch (err) {
      this.#unavailable('purchase-svc', err);
      return { status: 'PENDING' };
    }
    try {
      return { status: 'RECONCILED', events: merge(payment.events ?? [], tickets.events ?? []) };
    } catch (err) {
      this.#unavailable('response', err);
      return { status: 'PENDING' };
    }
  }

  close(): void {
    this.#clients.payment.close();
    this.#clients.purchase.close();
  }

  #unavailable(dependency: string, err: unknown): void {
    const code = (err as { code?: unknown } | undefined)?.code;
    this.#log.warn({ kind: 'kopis-ledger-unavailable', dependency, code: typeof code === 'string' || typeof code === 'number' ? code : 'UNKNOWN' }, '대사 완료 원장을 읽지 못해 그날 전송을 미룬다');
  }
}

function createClients(o: GrpcReconciledLedgerOptions): ReconciledLedgerClients {
  const timeoutCapMs = o.deadlineMs ?? DEFAULT_DEADLINE_MS;
  const paymentPkg = protoLoader.fromJSON(paymentV1Payment as Parameters<typeof protoLoader.fromJSON>[0], PROTO_LOAD_OPTIONS);
  const payment = (grpc.loadPackageDefinition(paymentPkg) as unknown as { peaket: { payment: { v1: { PaymentService: grpc.ServiceClientConstructor } } } }).peaket.payment.v1.PaymentService;
  const purchasePkg = protoLoader.fromJSON(purchaseV1Ticketstats as Parameters<typeof protoLoader.fromJSON>[0], PROTO_LOAD_OPTIONS);
  const purchase = (grpc.loadPackageDefinition(purchasePkg) as unknown as { peaket: { purchase: { v1: { TicketStatsService: grpc.ServiceClientConstructor } } } }).peaket.purchase.v1.TicketStatsService;
  const paymentAddr = hostPort(o.paymentAddress, 'PEAKET_PAYMENT_GRPC_ADDR');
  const purchaseAddr = hostPort(o.purchaseAddress, 'PEAKET_PURCHASE_GRPC_ADDR');
  const paymentClient = createGrpcClient(payment, {
    host: paymentAddr.host,
    port: paymentAddr.port,
    profile: o.profile ?? 'service',
    dependency: 'payment-svc',
    timeoutCapMs: Math.min(timeoutCapMs, CAP_MS),
    ...(o.internalToken ? { internalToken: o.internalToken } : {}),
    caller: 'core-svc',
  }) as unknown as PaymentClient;
  const purchaseClient = createGrpcClient(purchase, {
    host: purchaseAddr.host,
    port: purchaseAddr.port,
    profile: o.profile ?? 'service',
    dependency: 'purchase-svc',
    timeoutCapMs: Math.min(timeoutCapMs, CAP_MS),
    ...(o.internalToken ? { internalToken: o.internalToken } : {}),
    caller: 'core-svc',
  }) as unknown as PurchaseClient;
  const call = (client: PaymentClient | PurchaseClient, method: string, req: object): Promise<Record<string, unknown>> =>
    new Promise((resolve, reject) => {
      (client as unknown as Record<string, Unary>)[method]!(req, new grpc.Metadata(), { deadline: Date.now() + timeoutCapMs }, (e, v) => (e ? reject(e) : resolve(v ?? {})));
    });
  return {
    payment: {
      getReconciledLedgerDay: (req) => call(paymentClient, 'GetReconciledLedgerDay', req),
      close: () => paymentClient.close(),
    },
    purchase: {
      getDailyTicketCounts: (req) => call(purchaseClient, 'GetDailyTicketCounts', req),
      close: () => purchaseClient.close(),
    },
  };
}

function merge(paymentEvents: readonly unknown[], ticketEvents: readonly unknown[]): LedgerDayTotals[] {
  const byId = new Map<string, LedgerDayTotals>();
  for (const raw of paymentEvents) {
    const row = raw as PaymentDayRow;
    const eventId = idOf(row.event_id);
    byId.set(eventId, {
      eventId,
      approvedCount: num(row.approved_count, 'approved_count'),
      ticketCount: 0,
      approvedAmount: num(row.approved_amount, 'approved_amount'),
      refundedCount: num(row.refunded_count, 'refunded_count'),
      refundedTicketCount: 0,
      refundedAmount: num(row.refunded_amount, 'refunded_amount'),
    });
  }
  for (const raw of ticketEvents) {
    const row = raw as TicketDayRow;
    const eventId = idOf(row.event_id);
    const current = byId.get(eventId) ?? { eventId, approvedCount: 0, ticketCount: 0, approvedAmount: 0, refundedCount: 0, refundedTicketCount: 0, refundedAmount: 0 };
    current.ticketCount = num(row.sold_count, 'sold_count');
    current.refundedTicketCount = num(row.refunded_count, 'refunded_ticket_count');
    const issued = num(row.invitation_issued_count, 'invitation_issued_count');
    const ended = num(row.invitation_ended_count, 'invitation_ended_count');
    if (issued + ended > 0) current.invitations = { issued, ended };
    byId.set(eventId, current);
  }
  return [...byId.values()].sort((a, b) => a.eventId.localeCompare(b.eventId));
}

const idOf = (v: unknown): string => {
  if (typeof v !== 'string' || v === '') throw new RangeError('event_id가 없다');
  return v;
};

const num = (v: unknown, field: string): number => {
  const n = Number(v ?? 0);
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError(`원장 숫자가 범위를 벗어났다: ${field}`);
  return n;
};

export interface AssembleKopisOptions {
  log: { warn(obj: object, msg?: string): void };
  profile?: GrpcLbProfile;
  clients?: ReconciledLedgerClients;
}

/** 세 주소가 모두 있을 때만 공연예술통합전산망 일을 조립한다. 없으면 undefined(정비 일을 등록하지 않는다) */
export function assembleKopisWiring(
  env: NodeJS.ProcessEnv,
  o: AssembleKopisOptions,
): { wiring: KopisWiring; close(): void } | undefined {
  const kopisUrl = env.PEAKET_KOPIS_URL;
  const paymentAddress = env.PEAKET_PAYMENT_GRPC_ADDR;
  const purchaseAddress = env.PEAKET_PURCHASE_GRPC_ADDR;
  if (!kopisUrl || !paymentAddress || !purchaseAddress) return undefined;
  const ledger = new GrpcReconciledLedger({
    paymentAddress,
    purchaseAddress,
    ...(o.profile ? { profile: o.profile } : {}),
    ...(env.PEAKET_INTERNAL_GRPC_TOKEN ? { internalToken: env.PEAKET_INTERNAL_GRPC_TOKEN } : {}),
    ...(o.clients ? { clients: o.clients } : {}),
    log: o.log,
  });
  return {
    wiring: { ledger, gateway: new HttpKopisGateway({ baseUrl: kopisUrl }) },
    close: () => ledger.close(),
  };
}
