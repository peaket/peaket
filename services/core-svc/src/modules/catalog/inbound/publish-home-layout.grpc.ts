// 받는 층: gRPC CatalogAdminService.PublishHomeLayout(proto core.proto, F-03-5 OPS-410, ADR-0063·0148 결정 7).
// ops-svc만 부른다: 내부 공유 토큰과 호출자 머리를 기존 support gRPC와 같은 방식으로 확인한다.
// 응답은 proto 그대로다(APPLIED면 새 판과 구성, INVALID_CONTENT면 issues). 모양 위반은 INVALID_ARGUMENT, 원천 실패는 INTERNAL.
import * as grpc from '@grpc/grpc-js';
import { INTERNAL_GRPC_CALLER_HEADER, INTERNAL_GRPC_TOKEN_HEADER } from '@peaket/platform';
import { HomeLayoutInvalidRequest, type HomeLayoutPublishBanner, type HomeLayoutPublishOutcome, type HomeLayoutPublishTheme } from '../domain/home-layout.js';
import type { PublishHomeLayout } from '../application/publish-home-layout.js';

type Req = Record<string, unknown>;
type Res = Record<string, unknown>;

/** proto-loader가 만든 Timestamp를 ms로. 없으면 undefined(기간 검사가 INVALID_PERIOD로 만든다) */
const ts = (v: unknown): number | undefined => {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'object') return undefined;
  const o = v as { seconds?: unknown; nanos?: unknown };
  const seconds = typeof o.seconds === 'number' ? o.seconds : Number(o.seconds);
  const nanos = o.nanos === undefined ? 0 : typeof o.nanos === 'number' ? o.nanos : Number(o.nanos);
  if (!Number.isSafeInteger(seconds) || seconds < 0 || !Number.isSafeInteger(nanos) || nanos < 0 || nanos >= 1_000_000_000) return undefined;
  return seconds * 1000 + Math.floor(nanos / 1_000_000);
};

const timestampOf = (ms: number): { seconds: number; nanos: number } => ({ seconds: Math.floor(ms / 1000), nanos: (ms % 1000) * 1_000_000 });
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const optionalText = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
const rows = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? (v.filter((x) => typeof x === 'object' && x !== null) as Record<string, unknown>[]) : []);

const bannerOf = (b: Record<string, unknown>): HomeLayoutPublishBanner => ({
  ...(optionalText(b.banner_id) !== undefined ? { bannerId: optionalText(b.banner_id)! } : {}),
  productionId: text(b.production_id),
  imageId: text(b.image_id),
  alt: text(b.alt),
  ...(optionalText(b.title) !== undefined ? { title: optionalText(b.title)! } : {}),
  ...(optionalText(b.subtitle) !== undefined ? { subtitle: optionalText(b.subtitle)! } : {}),
  displayFromMs: ts(b.display_from) ?? Number.NaN,
  displayUntilMs: ts(b.display_until) ?? Number.NaN,
});

const themeOf = (t: Record<string, unknown>): HomeLayoutPublishTheme => ({
  ...(optionalText(t.theme_id) !== undefined ? { themeId: optionalText(t.theme_id)! } : {}),
  name: text(t.name),
  productionIds: Array.isArray(t.production_ids) ? t.production_ids.map(String) : [],
  displayFromMs: ts(t.display_from) ?? Number.NaN,
  displayUntilMs: ts(t.display_until) ?? Number.NaN,
});

const layoutOf = (o: Extract<HomeLayoutPublishOutcome, { result: 'APPLIED' }>): Res => ({
  version: o.layout.version,
  banners: o.layout.banners.map((b) => ({
    banner_id: b.bannerId ?? '',
    production_id: b.productionId,
    image_id: b.imageId,
    alt: b.alt,
    display_from: timestampOf(b.displayFromMs),
    display_until: timestampOf(b.displayUntilMs),
    title: b.title ?? '',
    subtitle: b.subtitle ?? '',
  })),
  themes: o.layout.themes.map((t) => ({
    theme_id: t.themeId ?? '',
    name: t.name,
    production_ids: [...t.productionIds],
    display_from: timestampOf(t.displayFromMs),
    display_until: timestampOf(t.displayUntilMs),
  })),
  updated_by: o.layout.updatedBy,
  updated_at: timestampOf(o.layout.updatedAt.getTime()),
});

export interface PublishHomeLayoutGrpcOptions {
  readonly publisher: Pick<PublishHomeLayout, 'publish'>;
  /** 내부 공유 토큰. 없으면 검사하지 않는다(local·ci) */
  readonly token?: string;
  readonly onError?: (method: string, err: unknown) => void;
}

export function publishHomeLayoutHandlers(o: PublishHomeLayoutGrpcOptions): grpc.UntypedServiceImplementation {
  const PublishHomeLayout: grpc.handleUnaryCall<Req, Res> = (call, cb) => {
    const token = call.metadata.get(INTERNAL_GRPC_TOKEN_HEADER)[0];
    if (o.token && token !== o.token) {
      cb({ name: 'Unauthenticated', message: 'internal token', code: grpc.status.UNAUTHENTICATED } as grpc.ServiceError);
      return;
    }
    const caller = call.metadata.get(INTERNAL_GRPC_CALLER_HEADER)[0];
    if (caller && caller !== 'ops-svc') {
      cb({ name: 'PermissionDenied', message: 'caller', code: grpc.status.PERMISSION_DENIED } as grpc.ServiceError);
      return;
    }
    const r = call.request;
    const request = {
      requestId: text(r.request_id),
      expectedVersion: typeof r.expected_version === 'number' ? r.expected_version : Number(r.expected_version ?? 0),
      banners: rows(r.banners).map(bannerOf),
      themes: rows(r.themes).map(themeOf),
      reason: text(r.reason),
      actedBy: text(r.acted_by),
    };
    void o.publisher
      .publish(request)
      .then((out) => {
        if (out.result === 'APPLIED') {
          cb(null, { result: 'CATALOG_WRITE_RESULT_APPLIED', layout: layoutOf(out) });
          return;
        }
        if (out.result === 'VERSION_MISMATCH') {
          cb(null, { result: 'CATALOG_WRITE_RESULT_VERSION_MISMATCH' });
          return;
        }
        cb(null, {
          result: 'CATALOG_WRITE_RESULT_INVALID_CONTENT',
          issues: out.issues.map((i) => ({ problem: `HOME_LAYOUT_PROBLEM_${i.problem}`, ref_id: i.refId })),
        });
      })
      .catch((e: unknown) => {
        if (e instanceof HomeLayoutInvalidRequest) {
          cb({ name: 'InvalidArgument', message: e.message, code: grpc.status.INVALID_ARGUMENT } as grpc.ServiceError);
          return;
        }
        o.onError?.('PublishHomeLayout', e);
        cb({ name: 'Internal', message: '홈 구성 게시에 실패했다', code: grpc.status.INTERNAL } as grpc.ServiceError);
      });
  };
  return { PublishHomeLayout };
}
