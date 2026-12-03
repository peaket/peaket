// 후기 작성자 닉네임: identity RecipientQueryService.BatchGetNicknames 클라이언트(docs/api/proto/peaket/identity/v1/identity.proto, ADR-0402).
// - 후기를 쓸 때 계정 하나로 한 번 부른다. identity는 ACTIVE 계정의 닉네임만 답하므로 답에 없는 계정은 undefined다(작성자 '***').
// - 데드라인 500ms [가정](팬 알림 받는 사람 조회와 같은 값). 남은 시간 전파·추적·의존성 기록·내부 토큰·호출자 core-svc는 createGrpcClient가 붙인다.
// - gRPC 오류·데드라인 초과는 FanProfileUnavailable이다. 쓰기를 막을지는 유스케이스가 정한다(막지 않고 '***'로 떨어진다).
// - 계정 ID·닉네임은 오류 글에 싣지 않는다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { identityV1Identity } from '@peaket/contracts/proto';
import { createGrpcClient, type GrpcLbProfile } from '@peaket/platform';
import { hostPort } from '../../catalog/index.js';
import { type FanProfile, FanProfileUnavailable } from '../domain/ports.js';

const PROTO_LOAD_OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
/** 닉네임 조회 데드라인 [가정](ADR-0402 결정 1) */
export const FAN_NICKNAME_DEADLINE_MS = 500;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Unary = (req: object, md: grpc.Metadata, opts: grpc.CallOptions, cb: (e: grpc.ServiceError | null, v?: Record<string, unknown>) => void) => grpc.ClientUnaryCall;

export class GrpcFanProfile implements FanProfile {
  readonly #client: grpc.Client & { BatchGetNicknames: Unary };

  constructor(address: string, profile: GrpcLbProfile = 'service', o: { readonly internalToken?: string } = {}) {
    const def = protoLoader.fromJSON(identityV1Identity as Parameters<typeof protoLoader.fromJSON>[0], PROTO_LOAD_OPTIONS);
    const pkg = (grpc.loadPackageDefinition(def) as unknown as { peaket: { identity: { v1: Record<string, unknown> } } }).peaket.identity.v1;
    const { host, port } = hostPort(address, 'PEAKET_IDENTITY_GRPC_URL');
    this.#client = createGrpcClient(pkg.RecipientQueryService as grpc.ServiceClientConstructor, {
      host,
      port,
      profile,
      dependency: 'identity-svc',
      timeoutCapMs: FAN_NICKNAME_DEADLINE_MS,
      caller: 'core-svc',
      ...(o.internalToken ? { internalToken: o.internalToken } : {}),
    }) as unknown as grpc.Client & { BatchGetNicknames: Unary };
  }

  async nickname(accountId: string): Promise<string | undefined> {
    if (!UUID.test(accountId)) return undefined;
    const id = accountId.toLowerCase();
    const v = await new Promise<Record<string, unknown>>((resolve, reject) => {
      this.#client.BatchGetNicknames({ account_ids: [id] }, new grpc.Metadata(), { deadline: Date.now() + FAN_NICKNAME_DEADLINE_MS }, (e, res) =>
        e ? reject(new FanProfileUnavailable(grpc.status[e.code] ?? String(e.code))) : resolve(res ?? {}),
      );
    });
    const rows = Array.isArray(v.recipients) ? (v.recipients as Record<string, unknown>[]) : [];
    for (const r of rows) {
      const rowId = typeof r?.account_id === 'string' ? r.account_id.toLowerCase() : '';
      const nickname = typeof r?.nickname === 'string' ? r.nickname : '';
      if (rowId === id && nickname.trim() !== '') return nickname;
    }
    return undefined;
  }

  close(): void {
    this.#client.close();
  }
}
