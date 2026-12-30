// 매표소(ADR-0648) 조립: 저장소·클라이언트를 만들고 모듈 인자, 스캐너·파트너 권한 확인, 실행기, 닫기를 한 묶음으로 준다. start.ts가 부른다.
// PEAKET_SCANNER_API_ORIGIN(스캐너 API의 바깥 출처)이 있으면 기기 증명의 주소를 그 값으로 견준다. 없으면 게이트웨이가 넘긴 머리로 만든다(ticket-svc의 PEAKET_PUBLIC_ORIGIN과 같은 뜻).
// payment-svc·ticket-svc·identity-svc·core-svc 주소가 모두 있을 때만 연다. 하나라도 없으면 매표 경로를 열지 않는다(온라인 판매는 그대로다).
import { type AdminAuthzPort, type Clock, createExternalHttpClient, type Database, type HotRedis, needsRealAddress, publicAddressFromEnv, type ScannerAuthWiring } from '@peaket/platform';
import {
  type BoxOfficeLogger,
  type BoxOfficeParts,
  createBoxOffice,
  type CustomerRefund,
  DrizzleWalkupSaleStore,
  GrpcAdminAuthz,
  GrpcOnsitePayments,
  GrpcPaperTickets,
  GrpcScannerDevices,
  GrpcScannerSessions,
  HttpEventOwners,
  LayoutBoxOfficeCatalog,
  RedisDpopReplay,
} from './modules/box-office/index.js';
import { type LayoutSeatMap, type OutboxSeatSaleEvents, RedisSaleCounts, RedisWalkupSeats } from './modules/inventory/index.js';
import { type BusinessCalendar, eventStartsAtOf, GrpcPaymentCancellations, quoteRefund } from './modules/refund/index.js';

/** 회차 판매자를 읽는 시간 한도 [가정] */
const OWNER_READ_CAP_MS = 500;

export interface BoxOfficeWiringOptions {
  readonly env: Record<string, string | undefined>;
  readonly database: Database;
  readonly redis: HotRedis;
  readonly seatMap: LayoutSeatMap;
  readonly seatEvents?: OutboxSeatSaleEvents;
  readonly calendar: BusinessCalendar;
  readonly saleStopped: (eventId: string) => boolean;
  readonly clock: Clock;
  readonly logger: BoxOfficeLogger;
}

export interface BoxOfficeWiring {
  readonly parts: BoxOfficeParts;
  readonly scanner: ScannerAuthWiring;
  readonly adminAuthz: AdminAuthzPort;
  close(): void;
}

export function wireBoxOffice(o: BoxOfficeWiringOptions): BoxOfficeWiring | undefined {
  const { env } = o;
  const [payment, ticket, identity, core] = [env.PEAKET_PAYMENT_GRPC_ADDR, env.PEAKET_TICKET_GRPC_ADDR, env.PEAKET_IDENTITY_GRPC_ADDR, env.PEAKET_CORE_HTTP_URL];
  if (!payment || !ticket || !identity || !core) return undefined;

  const payments = new GrpcOnsitePayments({ address: payment });
  const refunds = new GrpcPaymentCancellations({ address: payment });
  const tickets = new GrpcPaperTickets({ address: ticket });
  const devices = new GrpcScannerDevices({ address: ticket });
  const sessions = new GrpcScannerSessions({ address: identity });
  const adminAuthz = new GrpcAdminAuthz({ address: identity });
  const parts = createBoxOffice({
    store: new DrizzleWalkupSaleStore({ database: o.database, clock: o.clock, ...(o.seatEvents ? { seatEvents: o.seatEvents } : {}) }),
    catalog: new LayoutBoxOfficeCatalog({ seatMap: o.seatMap, counts: new RedisSaleCounts(o.redis), startsAtOf: eventStartsAtOf }),
    seats: new RedisWalkupSeats(o.redis),
    payments,
    tickets,
    refunds,
    owners: new HttpEventOwners({
      client: createExternalHttpClient({ provider: 'core-svc', baseUrl: core, timeoutCapMs: OWNER_READ_CAP_MS, clock: o.clock }),
      ...(env.PEAKET_INTERNAL_TOKEN ? { internalToken: env.PEAKET_INTERNAL_TOKEN } : {}),
    }),
    customerRefund: customerRefundOf(o.calendar),
    saleStopped: o.saleStopped,
    clock: o.clock,
    logger: o.logger,
  });
  return {
    parts,
    scanner: { devices, sessions, replay: new RedisDpopReplay(o.redis), ...scannerApiOriginOf(env) },
    adminAuthz,
    close: () => {
      for (const c of [payments, refunds, tickets, devices, sessions, adminAuthz]) c.close();
    },
  };
}

/** 운영에서 없으면 던진다: 요청 머리의 주소를 믿고 기기 증명을 견주게 된다(offline-gate §6.1) */
function scannerApiOriginOf(env: Record<string, string | undefined>): { publicOrigin?: string } {
  if (!env.PEAKET_SCANNER_API_ORIGIN && !needsRealAddress(env)) return {};
  return { publicOrigin: publicAddressFromEnv(env, 'PEAKET_SCANNER_API_ORIGIN', '') };
}

/** 온라인과 같은 공제(POL-032)를 좌석마다 계산한다 */
export function customerRefundOf(calendar: BusinessCalendar): CustomerRefund {
  return ({ seats, soldAtMs, eventStartsAtMs, nowMs }) =>
    new Map(seats.map((seat) => {
      const quoted = quoteRefund({ ticketPrice: seat.price, bookedAtMs: soldAtMs, eventStartsAtMs, nowMs, calendar });
      if (quoted.status !== 'OK') throw new Error(`매표소 표의 환불액을 계산하지 못했다: ${quoted.status}`);
      return [seat.seatId, quoted.quote.refundAmount];
    }));
}
