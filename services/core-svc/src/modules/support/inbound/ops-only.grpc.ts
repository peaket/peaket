// ops-svc만 부르는 내부 gRPC 처리기의 공통 틀: 내부 토큰, 부르는 쪽, 오류 옮기기.
import * as grpc from '@grpc/grpc-js';
import { INTERNAL_GRPC_CALLER_HEADER, INTERNAL_GRPC_TOKEN_HEADER } from '@peaket/platform';

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type Req = Record<string, unknown>;

export interface OpsOnlyOptions {
  /** 내부 공유 토큰. 없으면 검사하지 않는다(local·ci) */
  readonly token?: string;
  readonly onError?: (method: string, err: unknown) => void;
}

export const failure = (code: grpc.status, details: string) => ({ code, details }) as grpc.ServiceError;
export const msOf = (v: unknown): number | null => {
  const t = v as { seconds?: unknown; nanos?: unknown } | null | undefined;
  return typeof t?.seconds === 'number' ? t.seconds * 1_000 + Math.floor(Number(t.nanos ?? 0) / 1_000_000) : null;
};
export const stampOf = (ms: number) => ({ seconds: Math.floor(ms / 1_000), nanos: (ms % 1_000) * 1_000_000 });

/** run이 던진 gRPC 오류(failure)는 그대로 돌려주고, 그 밖의 오류는 까닭을 감춘 INTERNAL이다 */
export function opsOnlyHandler(o: OpsOnlyOptions, method: string, run: (req: Req) => Promise<Req>): grpc.handleUnaryCall<Req, Req> {
  return (call, cb) => {
    if (o.token && call.metadata.get(INTERNAL_GRPC_TOKEN_HEADER)[0] !== o.token) return cb(failure(grpc.status.UNAUTHENTICATED, 'internal gRPC token required'));
    const caller = call.metadata.get(INTERNAL_GRPC_CALLER_HEADER)[0];
    if (caller && caller !== 'ops-svc') return cb(failure(grpc.status.PERMISSION_DENIED, 'ops-svc만 부를 수 있습니다'));
    run(call.request).then(
      (v) => cb(null, v),
      (e: unknown) => {
        if (typeof (e as { code?: unknown }).code === 'number') return cb(e as grpc.ServiceError);
        o.onError?.(method, e);
        cb(failure(grpc.status.INTERNAL, '처리하지 못했습니다'));
      },
    );
  };
}
