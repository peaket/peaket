// 팬 조회(SCR-066, F-06-5) 시작 조립. 주소·토큰이 있는 원천만 실제 어댑터로 잇고, 없는 칸은 기존 503 어댑터로 닫는다.
// identity는 ops-svc 시작에 이미 필수이고, purchase·ticket·queue·core는 이 기능만 닫힌다.
import { createExternalHttpClient, type Database } from '@peaket/platform';
import type { BusinessCalendar } from '../cases/index.js';
import { CompositeFanOrderSource } from './adapters/composite-fan-orders.js';
import { CompositeFanAccountSource } from './adapters/fan-account-source.js';
import { DrizzleFanRestrictions } from './adapters/drizzle-fan-restrictions.js';
import { DrizzleOpsFanCases } from './adapters/drizzle-ops-fan-cases.js';
import { GrpcIdentityFans } from './adapters/grpc-identity-fans.js';
import { GrpcQueueFan } from './adapters/grpc-queue-fan.js';
import { GrpcTicketFan } from './adapters/grpc-ticket-fan.js';
import { HttpCoreFanInquiries } from './adapters/http-core-fan-inquiries.js';
import { HttpCoreFanOrders } from './adapters/http-core-fan-orders.js';
import { HttpEventTitles, NoEventTitles, type EventTitles } from './adapters/http-event-titles.js';
import { HttpPurchaseFanOrders } from './adapters/http-purchase-fan-orders.js';
import { unavailableFanLookup } from './adapters/unavailable-fan-source.js';
import type { FanAccessLog, FanAccountSource, FanCaseSource, FanOrderSource, FanQueueSource, FanRefundSource, FanTicketSource, FanTransferSource } from './domain/ports.js';

export interface FanLookupWiring {
  readonly accounts: FanAccountSource;
  readonly orders: FanOrderSource;
  readonly refunds: FanRefundSource;
  readonly tickets: FanTicketSource;
  readonly transfers: FanTransferSource;
  readonly queue: FanQueueSource;
  readonly cases: FanCaseSource;
  readonly warnings: readonly string[];
}

export interface FanLookupWiringOptions {
  readonly database: Database;
  readonly calendar?: BusinessCalendar;
  readonly now: () => number;
}

/**
 * 환경 값:
 * - PEAKET_IDENTITY_GRPC_URL(필수, 이미 시작 검사) · PEAKET_INTERNAL_GRPC_TOKEN
 * - PEAKET_PURCHASE_HTTP_URL · PEAKET_CORE_HTTP_URL · PEAKET_INTERNAL_TOKEN
 * - PEAKET_TICKET_GRPC_URL · PEAKET_QUEUE_GRPC_URL
 */
export function fanLookupWiringFromEnv(env: Record<string, string | undefined>, o: FanLookupWiringOptions): FanLookupWiring {
  const unavailable = unavailableFanLookup();
  const warnings: string[] = [];
  const identityUrl = env.PEAKET_IDENTITY_GRPC_URL;
  const internalGrpcToken = env.PEAKET_INTERNAL_GRPC_TOKEN;
  const coreUrl = env.PEAKET_CORE_HTTP_URL;
  const internalToken = env.PEAKET_INTERNAL_TOKEN;
  const purchaseUrl = env.PEAKET_PURCHASE_HTTP_URL;
  const ticketUrl = env.PEAKET_TICKET_GRPC_URL;
  const queueUrl = env.PEAKET_QUEUE_GRPC_URL;

  const titles: EventTitles = coreUrl
    ? new HttpEventTitles(createExternalHttpClient({ provider: 'core-svc', baseUrl: coreUrl, timeoutCapMs: 500 }), o.now, internalToken)
    : new NoEventTitles();
  if (!coreUrl) warnings.push('PEAKET_CORE_HTTP_URL이 없어 팬 조회의 공연명·문의·건·굿즈 주문이 503이다');
  if (!purchaseUrl) warnings.push('PEAKET_PURCHASE_HTTP_URL이 없어 팬 조회의 티켓 주문 목록·주문 원문 찾기가 503이다');
  if (!ticketUrl) warnings.push('PEAKET_TICKET_GRPC_URL이 없어 팬 조회의 티켓·양도가 503이다');
  if (!queueUrl) warnings.push('PEAKET_QUEUE_GRPC_URL이 없어 팬 조회의 대기 참여가 503이다');

  const identity = identityUrl
    ? new GrpcIdentityFans({ address: identityUrl, ...(internalGrpcToken ? { internalToken: internalGrpcToken } : {}) })
    : undefined;
  if (!identity) warnings.push('PEAKET_IDENTITY_GRPC_URL이 없어 팬 계정 요약이 503이다');

  const purchase = purchaseUrl
    ? new HttpPurchaseFanOrders(createExternalHttpClient({ provider: 'purchase-svc', baseUrl: purchaseUrl, timeoutCapMs: 3_000 }), titles, internalToken)
    : undefined;
  const merch = coreUrl ? new HttpCoreFanOrders(createExternalHttpClient({ provider: 'core-svc', baseUrl: coreUrl, timeoutCapMs: 3_000 }), internalToken) : undefined;

  const inquiries = coreUrl ? new HttpCoreFanInquiries(createExternalHttpClient({ provider: 'core-svc', baseUrl: coreUrl, timeoutCapMs: 3_000 }), internalToken) : undefined;
  const cases = inquiries
    ? new DrizzleOpsFanCases({ database: o.database, inquiries, now: o.now, ...(o.calendar ? { calendar: o.calendar } : {}) })
    : undefined;

  const accounts = identity
    ? new CompositeFanAccountSource({
        identity,
        ...(purchase ? { orders: purchase } : {}),
        ...(merch ? { merch } : {}),
        restrictions: new DrizzleFanRestrictions(o.database),
        ...(cases ? { selfRequests: cases } : {}),
      })
    : unavailable.account;

  const orderSources = [purchase, merch].filter((source): source is NonNullable<typeof source> => source !== undefined);
  const orders: FanOrderSource = orderSources.length === 0 ? unavailable.orders : orderSources.length === 1 ? orderSources[0]! : new CompositeFanOrderSource(orderSources);

  const ticketFan = ticketUrl ? new GrpcTicketFan({ address: ticketUrl, titles, ...(internalGrpcToken ? { internalToken: internalGrpcToken } : {}) }) : undefined;
  const queueFan = queueUrl ? new GrpcQueueFan({ address: queueUrl, titles, ...(internalGrpcToken ? { internalToken: internalGrpcToken } : {}) }) : undefined;

  return {
    accounts,
    orders,
    refunds: purchase ?? unavailable.refunds,
    tickets: ticketFan ? { page: (ids, q) => ticketFan.tickets.page(ids, q) } : unavailable.tickets,
    transfers: ticketFan ? { page: (ids, q) => ticketFan.transfers.page(ids, q) } : unavailable.transfers,
    queue: queueFan ? { page: (ids, caseId, q) => queueFan.page(ids, caseId, q) } : unavailable.queue,
    cases: cases ?? unavailable.cases,
    warnings,
  };
}

export type { FanAccessLog };
