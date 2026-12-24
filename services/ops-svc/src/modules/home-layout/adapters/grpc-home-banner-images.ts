// ops-svc → core-svc CatalogAdminService.CreateBannerUpload·CompleteBannerUpload 클라이언트(SCR-068, ADR-0148 결정 7).
// ① CreateBannerUpload로 이미지 ID·격리 원본 키·올리기 주소(5분)를 받고, ② 그 주소로 파일을 서버 쪽에서 넣은 뒤,
// ③ CompleteBannerUpload로 image-worker 결과를 기다린다(기한 30초). 미리보기 주소는 core가 공개 파생본 주소로 돌려준다.
// 올리기 주소는 절대 주소(S3 서명 주소)이거나 core 내부 경로의 상대 주소다. 상대면 PEAKET_CORE_HTTP_URL로 푼다.
import { randomUUID } from 'node:crypto';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { coreV1Core } from '@peaket/contracts/proto';
import { createExternalHttpClient, createGrpcClient, INTERNAL_GRPC_CALLER_HEADER, INTERNAL_GRPC_TOKEN_HEADER, type GrpcLbProfile } from '@peaket/platform';
import { HomeBannerImageOff, HomeBannerImageRejected, HomeBannerImageUnavailable, type HomeBannerImageUploadInput, type HomeBannerImageUploadResult, type HomeBannerImageUploader } from '../domain/ports.js';

const PROTO_LOAD_OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
/** CreateBannerUpload 호출 한도 [가정] */
export const BANNER_UPLOAD_CREATE_TIMEOUT_MS = 5_000;
/** CompleteBannerUpload = core가 image-worker를 기다리는 30초 + 여유 [가정] */
export const BANNER_UPLOAD_COMPLETE_TIMEOUT_MS = 35_000;
/** 파일을 core 격리 위치로 보내는 HTTP 한도 [가정](10MB) */
export const BANNER_UPLOAD_PUT_TIMEOUT_MS = 60_000;
const CALLER = 'ops-svc';
type Unary = (req: object, md: grpc.Metadata, opts: grpc.CallOptions, cb: (e: grpc.ServiceError | null, v?: Record<string, unknown>) => void) => grpc.ClientUnaryCall;
type UploadClient = grpc.Client & { CreateBannerUpload: Unary; CompleteBannerUpload: Unary };
type CorePackage = { CatalogAdminService: grpc.ServiceClientConstructor };

let loaded: CorePackage | undefined;
function corePackage(): CorePackage {
  if (!loaded) {
    const def = protoLoader.fromJSON(coreV1Core as Parameters<typeof protoLoader.fromJSON>[0], PROTO_LOAD_OPTIONS);
    loaded = (grpc.loadPackageDefinition(def) as unknown as { peaket: { core: { v1: CorePackage } } }).peaket.core.v1;
  }
  return loaded;
}

const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const REJECT: Record<string, HomeBannerImageRejected['reason']> = {
  BANNER_REJECT_REASON_UNSUPPORTED_TYPE: 'TYPE',
  BANNER_REJECT_REASON_TOO_LARGE: 'PIXEL_LIMIT',
  BANNER_REJECT_REASON_TOO_SMALL: 'TOO_SMALL',
  BANNER_REJECT_REASON_MALWARE: 'MALWARE',
};

export interface GrpcHomeBannerImagesOptions {
  /** core-svc 업무 gRPC 주소(PEAKET_CORE_GRPC_URL) */
  readonly address: string;
  /** core-svc 내부 HTTP 주소(PEAKET_CORE_HTTP_URL). 올리기 주소가 상대 경로일 때 쓴다 */
  readonly coreHttpUrl: string;
  /** 내부 공유 토큰(PEAKET_INTERNAL_TOKEN). 없으면 local·ci처럼 머리를 싣지 않는다 */
  readonly token?: string;
  readonly profile?: GrpcLbProfile;
}

export class GrpcHomeBannerImages implements HomeBannerImageUploader {
  readonly #client: UploadClient;
  readonly #base: string;
  readonly #token: string | undefined;

  constructor(o: GrpcHomeBannerImagesOptions) {
    const at = o.address.lastIndexOf(':');
    const port = Number(o.address.slice(at + 1));
    if (at <= 0 || !Number.isInteger(port) || port <= 0 || port > 65_535) throw new Error('PEAKET_CORE_GRPC_URL은 host:port여야 한다');
    this.#client = createGrpcClient(corePackage().CatalogAdminService, {
      host: o.address.slice(0, at),
      port,
      profile: o.profile ?? 'service',
      dependency: 'core-svc',
      timeoutCapMs: BANNER_UPLOAD_COMPLETE_TIMEOUT_MS,
      caller: CALLER,
      internalToken: o.token ?? '',
    }) as unknown as UploadClient;
    this.#base = o.coreHttpUrl.replace(/\/+$/, '');
    this.#token = o.token;
  }

  async upload(input: HomeBannerImageUploadInput): Promise<HomeBannerImageUploadResult> {
    let created: Record<string, unknown>;
    try {
      created = await this.#call('CreateBannerUpload', {
        request_id: input.requestId,
        content_type: input.contentType,
        size_bytes: input.bytes.length,
        acted_by: input.actedBy,
      }, BANNER_UPLOAD_CREATE_TIMEOUT_MS);
    } catch (e) {
      throw this.#failure(e, 'create');
    }
    const imageId = text(created.image_id);
    const uploadUrl = text(created.upload_url);
    if (imageId === '' || uploadUrl === '') throw new HomeBannerImageUnavailable(30);

    await this.#put(uploadUrl, input);
    let completed: Record<string, unknown>;
    try {
      completed = await this.#call('CompleteBannerUpload', { request_id: input.requestId, image_id: imageId, acted_by: input.actedBy }, BANNER_UPLOAD_COMPLETE_TIMEOUT_MS);
    } catch (e) {
      throw this.#failure(e, 'complete');
    }
    const result = text(completed.result);
    if (result === 'BANNER_UPLOAD_RESULT_REJECTED') throw new HomeBannerImageRejected(REJECT[text(completed.reject_reason)] ?? 'UNKNOWN');
    if (result !== 'BANNER_UPLOAD_RESULT_ACCEPTED') throw new HomeBannerImageUnavailable(30);
    const previewUrl = text(completed.preview_key);
    if (previewUrl === '') throw new HomeBannerImageUnavailable(30);
    return { imageId, previewUrl };
  }

  /**
   * 올리기 주소로 파일을 보낸다. core 내부 경로의 상대 주소면 multipart POST(내부 토큰)이고,
   * S3 서명 주소처럼 절대 주소면 그 주소로 PUT한다(서명 주소에 내부 토큰을 싣지 않는다).
   */
  async #put(uploadUrl: string, input: HomeBannerImageUploadInput): Promise<void> {
    const absolute = /^https?:\/\//i.test(uploadUrl);
    const url = new URL(uploadUrl, `${this.#base}/`);
    const client = createExternalHttpClient({ provider: 'core-svc', baseUrl: url.origin, timeoutCapMs: BANNER_UPLOAD_PUT_TIMEOUT_MS });
    const query = Object.fromEntries(url.searchParams);
    const body = absolute ? { bytes: input.bytes, contentType: input.contentType } : multipart(input.bytes, input.contentType);
    let res: Response;
    try {
      res = await client.request({
        method: absolute ? 'PUT' : 'POST',
        path: url.pathname,
        ...(Object.keys(query).length > 0 ? { query } : {}),
        headers: { 'content-type': body.contentType, ...(absolute || !this.#token ? {} : { 'x-peaket-internal-token': this.#token }) },
        body: body.bytes,
      });
    } catch {
      throw new HomeBannerImageUnavailable(30);
    }
    if (res.ok) return;
    if (res.status === 413) throw new HomeBannerImageRejected('TOO_LARGE');
    if (res.status === 415) throw new HomeBannerImageRejected('TYPE');
    throw new HomeBannerImageUnavailable(30);
  }

  #failure(e: unknown, step: 'create' | 'complete'): Error {
    const code = (e as Partial<grpc.ServiceError> | undefined)?.code;
    if (code === grpc.status.NOT_FOUND || code === grpc.status.INVALID_ARGUMENT) return new HomeBannerImageRejected('UNKNOWN');
    if (step === 'create' && code === grpc.status.FAILED_PRECONDITION) return new HomeBannerImageOff();
    // core가 처리 중(SCAN_PENDING)·시간 초과·연결 실패는 '잠시 뒤 다시'다. create의 INVALID_ARGUMENT는 위에서 이미 거절로 바꿨다
    if (step === 'create' && code === grpc.status.RESOURCE_EXHAUSTED) return new HomeBannerImageUnavailable(60);
    return new HomeBannerImageUnavailable(30);
  }

  async #call(method: 'CreateBannerUpload' | 'CompleteBannerUpload', req: object, timeoutMs: number): Promise<Record<string, unknown>> {
    const metadata = new grpc.Metadata();
    if (this.#token) {
      metadata.set(INTERNAL_GRPC_TOKEN_HEADER, this.#token);
      metadata.set(INTERNAL_GRPC_CALLER_HEADER, CALLER);
    }
    return new Promise<Record<string, unknown>>((resolve, reject) =>
      (this.#client as unknown as Record<string, Unary>)[method]!(req, metadata, { deadline: Date.now() + timeoutMs }, (e, v) => (e ? reject(e) : resolve(v ?? {}))),
    );
  }

  onModuleDestroy(): void {
    this.close();
  }

  close(): void {
    this.#client.close();
  }
}

/** 내부 올리기 경로의 multipart 한 칸. 파일 이름은 서버가 형식에서 만들고(사용자 이름을 싣지 않는다) 경계는 매번 새로 만든다 */
function multipart(bytes: Uint8Array, contentType: string): { bytes: Uint8Array; contentType: string } {
  const boundary = `----peaket-banner-${randomUUID()}`;
  const ext = contentType === 'image/jpeg' ? 'jpg' : contentType === 'image/png' ? 'png' : 'webp';
  const head = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="banner.${ext}"\r\nContent-Type: ${contentType}\r\n\r\n`, 'utf8');
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
  return { bytes: new Uint8Array(Buffer.concat([head, Buffer.from(bytes), tail])), contentType: `multipart/form-data; boundary=${boundary}` };
}
