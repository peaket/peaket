// 계정에 등록한 휴대폰 번호 조회(identity-svc RecipientQueryService.BatchGetRecipients include_phone, ADR-0503).
// 택배 받는 분 연락처를 주문한 계정의 등록 번호로 채운다. 호출자는 core-svc(내부 토큰·메시 정책), 계정 하나씩, 데드라인 300ms [가정].
// 번호는 로그·지표에 싣지 않는다. 던지지 않는다(오류·시간 초과는 UNAVAILABLE).
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { identityV1Identity } from '@peaket/contracts/proto';
import { createGrpcClient, type GrpcLbProfile } from '@peaket/platform';
import { hostPort } from '../../catalog/index.js';
import type { AccountPhonesPort } from '../domain/merch-ports.js';

const DEADLINE_MS = 300;
const OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
type Unary = (req: object, md: grpc.Metadata, opts: grpc.CallOptions, cb: (e: grpc.ServiceError | null, v?: Record<string, unknown>) => void) => grpc.ClientUnaryCall;

/** BatchGetRecipients 답 → 계정 번호(ACTIVE·WITHDRAWAL_PENDING이고 번호가 있을 때만 OK) */
export function accountPhoneOf(v: Record<string, unknown>, accountId: string): { status: 'OK'; phone: string } | { status: 'NONE' } {
  const rows = Array.isArray(v.recipients) ? (v.recipients as Record<string, unknown>[]) : [];
  const r = rows.find((x) => x.account_id === accountId);
  const live = r !== undefined && (r.status === 'RECIPIENT_STATUS_ACTIVE' || r.status === 'RECIPIENT_STATUS_WITHDRAWAL_PENDING');
  return live && typeof r.phone === 'string' && r.phone.length > 0 ? { status: 'OK', phone: r.phone } : { status: 'NONE' };
}

export class GrpcAccountPhones implements AccountPhonesPort {
  readonly #client: grpc.Client & { BatchGetRecipients: Unary };

  constructor(address: string, profile: GrpcLbProfile = 'service', o: { readonly internalToken?: string } = {}) {
    const def = protoLoader.fromJSON(identityV1Identity as Parameters<typeof protoLoader.fromJSON>[0], OPTIONS);
    const pkg = (grpc.loadPackageDefinition(def) as unknown as { peaket: { identity: { v1: Record<string, unknown> } } }).peaket.identity.v1;
    const { host, port } = hostPort(address, 'PEAKET_IDENTITY_GRPC_URL');
    this.#client = createGrpcClient(pkg.RecipientQueryService as grpc.ServiceClientConstructor, {
      host,
      port,
      profile,
      dependency: 'identity-svc',
      timeoutCapMs: DEADLINE_MS,
      caller: 'core-svc',
      ...(o.internalToken ? { internalToken: o.internalToken } : {}),
    }) as unknown as grpc.Client & { BatchGetRecipients: Unary };
  }

  async phoneOf(accountId: string): Promise<{ status: 'OK'; phone: string } | { status: 'NONE' | 'UNAVAILABLE' }> {
    try {
      const v = await new Promise<Record<string, unknown>>((resolve, reject) => {
        this.#client.BatchGetRecipients({ account_ids: [accountId], include_email: false, include_phone: true }, new grpc.Metadata(), { deadline: Date.now() + DEADLINE_MS }, (e, res) => (e ? reject(e) : resolve(res ?? {})));
      });
      return accountPhoneOf(v, accountId);
    } catch {
      return { status: 'UNAVAILABLE' };
    }
  }

  close(): void {
    this.#client.close();
  }
}

/** 메모리 대역(시험·로컬): 계정별 번호를 넣어 둔다. 없으면 NONE */
export class MemoryAccountPhones implements AccountPhonesPort {
  readonly phones = new Map<string, string>();
  unavailable = false;

  async phoneOf(accountId: string): Promise<{ status: 'OK'; phone: string } | { status: 'NONE' | 'UNAVAILABLE' }> {
    if (this.unavailable) return { status: 'UNAVAILABLE' };
    const phone = this.phones.get(accountId);
    return phone === undefined ? { status: 'NONE' } : { status: 'OK', phone };
  }
}
