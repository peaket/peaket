// ops-svc → core-svc CatalogAdminService.PublishHomeLayout gRPC 클라이언트(F-03-5 OPS-410).
// 저장 유스케이스가 로컬 home_layout을 쓴 뒤 이 호출로 core 읽기 표를 교체하고 홈 캐시를 비운다(호출 안에서 core가 한다).
// 주소(PEAKET_CORE_GRPC_URL)가 없으면 조립이 게시자를 넘기지 않아 저장만 하고 로그를 남긴다(토큰은 local·ci에서 없어도 된다).
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { coreV1Core } from '@peaket/contracts/proto';
import { createGrpcClient, INTERNAL_GRPC_CALLER_HEADER, INTERNAL_GRPC_TOKEN_HEADER, type GrpcLbProfile } from '@peaket/platform';
import type { HomeBanner, HomeTheme } from '../domain/home-layout.js';
import type { HomeLayoutPublishInput, HomeLayoutPublishIssue, HomeLayoutPublishResult, HomeLayoutPublisher } from '../domain/ports.js';

const PROTO_LOAD_OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
/** 게시 호출 한도 5초 [가정] */
export const HOME_LAYOUT_PUBLISH_TIMEOUT_MS = 5_000;
const CALLER = 'ops-svc';
type Unary = (req: object, md: grpc.Metadata, opts: grpc.CallOptions, cb: (e: grpc.ServiceError | null, v?: Record<string, unknown>) => void) => grpc.ClientUnaryCall;
type PublishClient = grpc.Client & { PublishHomeLayout: Unary };
type CorePackage = { CatalogAdminService: grpc.ServiceClientConstructor };

let loaded: CorePackage | undefined;
function corePackage(): CorePackage {
  if (!loaded) {
    const def = protoLoader.fromJSON(coreV1Core as Parameters<typeof protoLoader.fromJSON>[0], PROTO_LOAD_OPTIONS);
    loaded = (grpc.loadPackageDefinition(def) as unknown as { peaket: { core: { v1: CorePackage } } }).peaket.core.v1;
  }
  return loaded;
}

const TS = (ms: number) => ({ seconds: Math.floor(ms / 1_000), nanos: (ms % 1_000) * 1_000_000 });
const at = (iso: string): number => Date.parse(iso);
const rows = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? (v.filter((x) => typeof x === 'object' && x !== null) as Record<string, unknown>[]) : []);
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const intOf = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v ?? 0) || 0);

const bannerOf = (b: HomeBanner) => ({
  banner_id: b.bannerId ?? '',
  production_id: b.productionId,
  image_id: b.imageId,
  alt: b.alt,
  display_from: TS(at(b.displayFrom)),
  display_until: TS(at(b.displayUntil)),
  // 배너 제목·부제(proto HomeBanner 7·8, F-03-5-close T17 ⑤). 비우면 core가 없음으로 본다
  title: b.title ?? '',
  subtitle: b.subtitle ?? '',
});
const themeOf = (t: HomeTheme) => ({
  theme_id: t.themeId ?? '',
  name: t.name,
  production_ids: [...t.productionIds],
  display_from: TS(at(t.displayFrom)),
  display_until: TS(at(t.displayUntil)),
});

const PROBLEMS: ReadonlySet<HomeLayoutPublishIssue['problem']> = new Set(['PRODUCTION_NOT_APPROVED', 'INVALID_PERIOD', 'IMAGE_NOT_FOUND']);

export interface GrpcHomeLayoutPublisherOptions {
  /** core-svc 업무 gRPC 주소(PEAKET_CORE_GRPC_URL) */
  readonly address: string;
  /** 내부 공유 토큰(PEAKET_INTERNAL_TOKEN). 없으면 local·ci처럼 머리를 싣지 않는다 */
  readonly token?: string;
  readonly profile?: GrpcLbProfile;
}

export class GrpcHomeLayoutPublisher implements HomeLayoutPublisher {
  readonly #client: PublishClient;
  readonly #token: string | undefined;

  constructor(o: GrpcHomeLayoutPublisherOptions) {
    const at = o.address.lastIndexOf(':');
    const port = Number(o.address.slice(at + 1));
    if (at <= 0 || !Number.isInteger(port) || port <= 0 || port > 65_535) throw new Error('PEAKET_CORE_GRPC_URL은 host:port여야 한다');
    this.#client = createGrpcClient(corePackage().CatalogAdminService, {
      host: o.address.slice(0, at),
      port,
      profile: o.profile ?? 'service',
      dependency: 'core-svc',
      timeoutCapMs: HOME_LAYOUT_PUBLISH_TIMEOUT_MS,
      caller: CALLER,
      // core 처리기가 확인하는 HTTP 내부 토큰이다. 공용 클라이언트가 PEAKET_INTERNAL_GRPC_TOKEN으로
      // 다른 값을 덮어쓰지 않게 빈 값도 명시한다(아래 #call이 같은 값을 머리에 싣는다)
      internalToken: o.token ?? '',
    }) as unknown as PublishClient;
    this.#token = o.token;
  }

  async publish(input: HomeLayoutPublishInput): Promise<HomeLayoutPublishResult> {
    let answer: Record<string, unknown>;
    try {
      answer = await this.#call('PublishHomeLayout', {
        request_id: input.requestId,
        expected_version: input.expectedVersion,
        banners: input.banners.map(bannerOf),
        themes: input.themes.map(themeOf),
        reason: input.reason,
        acted_by: input.actedBy,
      });
    } catch (e) {
      // core가 본문 꼴을 INVALID_ARGUMENT로 닫으면 내용 거절(422)로 옮긴다. 그 밖은 호출 실패(503)다
      if ((e as Partial<grpc.ServiceError> | undefined)?.code === grpc.status.INVALID_ARGUMENT) return { result: 'INVALID_CONTENT', issues: [] };
      throw e;
    }
    const result = text(answer.result);
    if (result === 'CATALOG_WRITE_RESULT_APPLIED') {
      const layout = typeof answer.layout === 'object' && answer.layout !== null ? (answer.layout as Record<string, unknown>) : {};
      return { result: 'APPLIED', ...(intOf(layout.version) > 0 ? { version: intOf(layout.version) } : {}) };
    }
    if (result === 'CATALOG_WRITE_RESULT_VERSION_MISMATCH') return { result: 'VERSION_MISMATCH' };
    if (result === 'CATALOG_WRITE_RESULT_INVALID_CONTENT') {
      return {
        result: 'INVALID_CONTENT',
        issues: rows(answer.issues).flatMap((i): HomeLayoutPublishIssue[] => {
          const problem = text(i.problem).replace(/^HOME_LAYOUT_PROBLEM_/, '');
          return PROBLEMS.has(problem as HomeLayoutPublishIssue['problem']) ? [{ problem: problem as HomeLayoutPublishIssue['problem'], refId: text(i.ref_id) }] : [];
        }),
      };
    }
    throw new Error(`core-svc PublishHomeLayout 결과를 읽지 못했다: ${result || '빈 값'}`);
  }

  async #call(method: string, req: object): Promise<Record<string, unknown>> {
    const metadata = new grpc.Metadata();
    if (this.#token) {
      metadata.set(INTERNAL_GRPC_TOKEN_HEADER, this.#token);
      metadata.set(INTERNAL_GRPC_CALLER_HEADER, CALLER);
    }
    return new Promise<Record<string, unknown>>((resolve, reject) =>
      (this.#client as unknown as Record<string, Unary>)[method]!(req, metadata, { deadline: Date.now() + HOME_LAYOUT_PUBLISH_TIMEOUT_MS }, (e, v) => (e ? reject(e) : resolve(v ?? {}))),
    );
  }

  /** Nest가 모듈을 닫을 때 채널을 끊는다(HomeLayoutModule이 값을 프로바이더로 넘긴다) */
  onModuleDestroy(): void {
    this.close();
  }

  close(): void {
    this.#client.close();
  }
}
