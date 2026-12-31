// identity-svc BatchGetInvestigationRefs를 부르는 계정 연결 값 원천(docs/streaming.md §6.4 '계정의 연결 값', ADR-0171 결정 4, ADR-0395).
// 답하지 않으면 던진다. 다시 묻는 때와 캐시는 BatchRefResolver가 정한다. 계정 ID와 가명은 기록에 넣지 않는다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { identityV1Identity } from '@peaket/contracts/proto';
import { createGrpcClient, type GrpcLbProfile } from '@peaket/platform';
import type { AccountRefSource, InvestigationRefs } from './refs.js';

const PROTO_LOAD_OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
/** 500개 묶음 하나의 데드라인 [가정] */
const DEADLINE_MS = 2_000;
const DEFAULT_PORT = 50051;
/** 이 모양이 아닌 계정 ID가 하나라도 있으면 서버가 묶음째 거절한다 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface WireRefs {
  account_id: string;
  contact_refs: { ref: string }[];
  device_refs: string[];
  identity_conflicts: { other_account_id: string; attempted_at: { seconds: number; nanos: number } | null }[];
}
type Unary = (req: object, md: grpc.Metadata, opts: grpc.CallOptions, cb: (e: grpc.ServiceError | null, v?: { items: WireRefs[] }) => void) => void;

const refsOf = (w: WireRefs): InvestigationRefs => ({
  accountId: w.account_id,
  contactRefs: w.contact_refs.map((c) => c.ref),
  deviceRefs: w.device_refs,
  identityConflicts: w.identity_conflicts.flatMap((c) => (c.attempted_at ? [{ otherAccountId: c.other_account_id, attemptedAt: c.attempted_at.seconds * 1_000 + Math.floor(c.attempted_at.nanos / 1e6) }] : [])),
});

const nothingFor = (accountId: string): InvestigationRefs => ({ accountId, contactRefs: [], deviceRefs: [], identityConflicts: [] });

export class IdentityRefSource implements AccountRefSource {
  readonly #client: grpc.Client & { BatchGetInvestigationRefs: Unary };

  constructor(address: string, profile: GrpcLbProfile = 'service') {
    const def = protoLoader.fromJSON(identityV1Identity as Parameters<typeof protoLoader.fromJSON>[0], PROTO_LOAD_OPTIONS);
    // type-escape: 실행 중에 읽은 proto라 서비스 모양을 타입이 모른다
    const pkg = (grpc.loadPackageDefinition(def) as unknown as { peaket: { identity: { v1: Record<string, grpc.ServiceClientConstructor> } } }).peaket.identity.v1;
    const [host = '', port] = address.split(':');
    if (host === '' || (port !== undefined && !/^\d{1,5}$/.test(port))) throw new Error('PEAKET_IDENTITY_GRPC_URL은 호스트:포트다');
    this.#client = createGrpcClient(pkg.InvestigationRefService!, { host, port: Number(port ?? DEFAULT_PORT), profile, dependency: 'identity-svc', timeoutCapMs: DEADLINE_MS }) as unknown as grpc.Client & {
      BatchGetInvestigationRefs: Unary;
    };
  }

  /** 서버는 없는 계정을 답에서 뺀다. 그 계정을 묶음마다 다시 묻지 않게 빈 값으로 채워 돌려준다 */
  async get(accountIds: readonly string[]): Promise<InvestigationRefs[]> {
    const known = accountIds.filter((id) => UUID.test(id));
    const items = known.length === 0 ? [] : await this.#ask(known);
    const answered = new Map(items.map((w) => [w.account_id, refsOf(w)]));
    return accountIds.map((id) => answered.get(id) ?? nothingFor(id));
  }

  #ask(ids: string[]): Promise<WireRefs[]> {
    return new Promise((resolve, reject) => {
      this.#client.BatchGetInvestigationRefs({ account_ids: ids }, new grpc.Metadata(), { deadline: Date.now() + DEADLINE_MS }, (e, v) => {
        if (e) reject(e);
        else resolve(v?.items ?? []);
      });
    });
  }

  close(): void {
    this.#client.close();
  }
}
