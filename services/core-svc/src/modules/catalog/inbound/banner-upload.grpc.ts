// 받는 층: gRPC CatalogAdminService.CreateBannerUpload·CompleteBannerUpload(proto core.proto, SCR-068, ADR-0148 결정 7).
// ops-svc만 부른다: 내부 공유 토큰과 호출자 머리를 기존 support·홈 구성 gRPC와 같은 방식으로 확인한다.
// Create는 이미지 ID·격리 원본 키·올리기 주소(상대 경로, 5분)를, Complete는 image-worker 결과(ACCEPTED/REJECTED)를 돌려준다.
// 처리 작업이 기다리는 동안 끝나지 않았으면 result를 비워 두고(proto enum에 UNAVAILABLE이 없다), ops-svc가 503 '잠시 뒤 다시'로 안내한다.
import * as grpc from '@grpc/grpc-js';
import { INTERNAL_GRPC_CALLER_HEADER, INTERNAL_GRPC_TOKEN_HEADER } from '@peaket/platform';
import { BannerUploadInvalid, BannerUploadOff, BannerUploadUnavailable, type BannerUploadCompletion } from '../application/banner-uploads.js';

type Req = Record<string, unknown>;
type Res = Record<string, unknown>;

const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const intOf = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.trunc(v) : Number(v ?? 0) || 0);
const timestampOf = (ms: number): { seconds: number; nanos: number } => ({ seconds: Math.floor(ms / 1000), nanos: (ms % 1000) * 1_000_000 });

const acceptedOf = (o: Extract<BannerUploadCompletion, { result: 'ACCEPTED' }>): Res => ({
  result: 'BANNER_UPLOAD_RESULT_ACCEPTED',
  preview_key: o.previewUrl,
  width: o.width,
  height: o.height,
  reject_reason: 'BANNER_REJECT_REASON_UNSPECIFIED',
});
const rejectedOf = (o: Extract<BannerUploadCompletion, { result: 'REJECTED' }>): Res => ({
  result: 'BANNER_UPLOAD_RESULT_REJECTED',
  preview_key: '',
  width: 0,
  height: 0,
  reject_reason: o.reason === 'UNKNOWN' ? 'BANNER_REJECT_REASON_UNSPECIFIED' : `BANNER_REJECT_REASON_${o.reason}`,
});

export interface BannerUploadGrpcOptions {
  readonly uploads: {
    create(input: { requestId: string; contentType: string; sizeBytes: number; actedBy: string }): Promise<{ imageId: string; objectKey: string; uploadUrl: string; uploadExpiresAt: Date }>;
    complete(imageId: string): Promise<BannerUploadCompletion>;
  };
  /** 내부 공유 토큰. 없으면 검사하지 않는다(local·ci) */
  readonly token?: string;
  readonly onError?: (method: string, err: unknown) => void;
}

export function bannerUploadHandlers(o: BannerUploadGrpcOptions): grpc.UntypedServiceImplementation {
  const allowed = (call: grpc.ServerUnaryCall<Req, Res>): boolean => {
    const token = call.metadata.get(INTERNAL_GRPC_TOKEN_HEADER)[0];
    if (o.token && token !== o.token) return false;
    const caller = call.metadata.get(INTERNAL_GRPC_CALLER_HEADER)[0];
    return !caller || caller === 'ops-svc';
  };

  const CreateBannerUpload: grpc.handleUnaryCall<Req, Res> = (call, cb) => {
    if (!allowed(call)) {
      cb({ name: 'Unauthenticated', message: 'internal token', code: grpc.status.UNAUTHENTICATED } as grpc.ServiceError);
      return;
    }
    const r = call.request;
    void o.uploads
      .create({ requestId: text(r.request_id), contentType: text(r.content_type), sizeBytes: intOf(r.size_bytes), actedBy: text(r.acted_by) })
      .then((out) => {
        cb(null, {
          image_id: out.imageId,
          object_key: out.objectKey,
          upload_url: out.uploadUrl,
          upload_expires_at: timestampOf(out.uploadExpiresAt.getTime()),
        });
      })
      .catch((e: unknown) => {
        if (e instanceof BannerUploadInvalid) {
          cb({ name: 'InvalidArgument', message: e.problem, code: grpc.status.INVALID_ARGUMENT } as grpc.ServiceError);
          return;
        }
        // 이미지 처리를 끈 환경. ops-svc가 409 feature-off로 옮긴다('잠시 뒤 다시'라고 하지 않는다)
        if (e instanceof BannerUploadOff) {
          cb({ name: 'FailedPrecondition', message: 'feature-off', code: grpc.status.FAILED_PRECONDITION } as grpc.ServiceError);
          return;
        }
        o.onError?.('CreateBannerUpload', e);
        cb({ name: 'Internal', message: '배너 올리기 주소를 만들지 못했다', code: grpc.status.INTERNAL } as grpc.ServiceError);
      });
  };

  const CompleteBannerUpload: grpc.handleUnaryCall<Req, Res> = (call, cb) => {
    if (!allowed(call)) {
      cb({ name: 'Unauthenticated', message: 'internal token', code: grpc.status.UNAUTHENTICATED } as grpc.ServiceError);
      return;
    }
    const imageId = text(call.request.image_id);
    void o.uploads
      .complete(imageId)
      .then((out) => cb(null, out.result === 'ACCEPTED' ? acceptedOf(out) : rejectedOf(out)))
      .catch((e: unknown) => {
        if (e instanceof BannerUploadUnavailable) {
          cb(null, { result: 'BANNER_UPLOAD_RESULT_UNSPECIFIED', preview_key: '', width: 0, height: 0, reject_reason: 'BANNER_REJECT_REASON_UNSPECIFIED' });
          return;
        }
        if (e instanceof BannerUploadInvalid) {
          cb({ name: 'NotFound', message: 'banner image', code: grpc.status.NOT_FOUND } as grpc.ServiceError);
          return;
        }
        o.onError?.('CompleteBannerUpload', e);
        cb({ name: 'Internal', message: '배너 이미지 처리를 마치지 못했다', code: grpc.status.INTERNAL } as grpc.ServiceError);
      });
  };

  return { CreateBannerUpload, CompleteBannerUpload };
}
