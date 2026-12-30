// purchase-svc WalkupStaffService 클라이언트(ADR-0692). 파트너 스태프 명단에 매표 담당의 판매 기록을 붙인다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { purchaseV1Walkupstaff } from '@peaket/contracts/proto';
import { createGrpcClient, type GrpcLbProfile } from '@peaket/platform';
import type { StaffWalkupRecords, StaffWalkupSales } from '../domain/staff.js';

const PROTO_LOAD_OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
const DEADLINE_MS = 1_000;

interface StaffRow {
  account_id: string;
  sales: number;
  canceled: number;
  reissued: number;
  needs_review: boolean;
}
type WalkupStaffClient = grpc.Client & {
  CountStaffWalkupSales(req: { event_id: string }, md: grpc.Metadata, opts: grpc.CallOptions, cb: (e: grpc.ServiceError | null, v?: { staff: StaffRow[] }) => void): grpc.ClientUnaryCall;
};

export class GrpcStaffWalkupRecords implements StaffWalkupRecords {
  readonly #client: WalkupStaffClient;

  constructor(address: string, o: { readonly internalToken?: string; readonly profile?: GrpcLbProfile } = {}) {
    const def = protoLoader.fromJSON(purchaseV1Walkupstaff as Parameters<typeof protoLoader.fromJSON>[0], PROTO_LOAD_OPTIONS);
    const node = (grpc.loadPackageDefinition(def) as unknown as { peaket: { purchase: { v1: { WalkupStaffService: grpc.ServiceClientConstructor } } } }).peaket.purchase.v1;
    const at = address.lastIndexOf(':');
    const port = Number(address.slice(at + 1));
    if (at <= 0 || !Number.isInteger(port) || port <= 0) throw new Error('PEAKET_PURCHASE_GRPC_URL은 host:port여야 한다');
    this.#client = createGrpcClient(node.WalkupStaffService, {
      host: address.slice(0, at),
      port,
      profile: o.profile ?? 'service',
      dependency: 'purchase-svc',
      caller: 'identity-svc',
      ...(o.internalToken ? { internalToken: o.internalToken } : {}),
      timeoutCapMs: DEADLINE_MS,
    }) as unknown as WalkupStaffClient;
  }

  async staffWalkupSales(eventId: string): Promise<ReadonlyMap<string, StaffWalkupSales>> {
    const { staff } = await new Promise<{ staff: StaffRow[] }>((resolve, reject) => {
      this.#client.CountStaffWalkupSales({ event_id: eventId }, new grpc.Metadata(), { deadline: Date.now() + DEADLINE_MS }, (err, v) => (err || !v ? reject(err ?? new Error('빈 응답')) : resolve(v)));
    });
    return new Map(staff.map((s) => [s.account_id, { saleCount: s.sales, canceledCount: s.canceled, reissueCount: s.reissued, needsReview: s.needs_review }]));
  }

  close(): void {
    this.#client.close();
  }
}
