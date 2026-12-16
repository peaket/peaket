// F-10-2 image-worker gRPC 서버(계획 docs/review/plans/F-10-2.md §3·§5, docs/api/proto/peaket/image/v1/image.proto, ADR-0148 결정 8).
// ProcessImage 하나만 연다. source_key는 정한 격리 접두사·UUID만 받고, 검사 태그가 clean일 때만 디코딩한다.
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { imageV1Image } from '@peaket/contracts/proto';
import { grpcServerOptions, type PlatformLogger } from '@peaket/platform';
import { createImageQueue } from './queue.js';
import { derivativeNamesFor, prefixOf, stagingKey, type ImageKindProto } from './derivatives.js';
import { processImage } from './process.js';
import { awaitScanVerdict } from './scan.js';
import { ImageObjectTooLarge, type ImageWorkerStore } from './s3.js';

const ID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
// 받을 수 있는 격리 원본 키: core-svc가 만든 세 접두사(공연·배너·후기)와 UUID만이다.
// 사용자가 정한 파일 이름은 이 키에 들어오지 않는다(서버가 만든 이미지 ID만 쓴다).
const SOURCE = new RegExp(`^quarantine/(production|banner|review)/(${ID})$`);
// 계약 패키지에 든 proto JSON을 그대로 읽는다(실행할 때 .proto 파일을 찾지 않는다).
// keepCase: proto 필드 이름(source_key)을 그대로 쓰고, longs: Number: int64를 number로 받는다.
const PROTO_LOAD_OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };

/** 계약의 ImageService 정의를 gRPC 서버·클라이언트가 쓰는 모양으로 만든다 */
export function imageServiceDefinition(): grpc.ServiceDefinition {
  const def = protoLoader.fromJSON(imageV1Image as Parameters<typeof protoLoader.fromJSON>[0], PROTO_LOAD_OPTIONS);
  const pkg = (grpc.loadPackageDefinition(def) as unknown as { peaket: { image: { v1: { ImageService: grpc.ServiceClientConstructor } } } }).peaket.image.v1;
  return pkg.ImageService.service;
}

export interface ImageWorkerServerOptions {
  host: string;
  port: number;
  store: ImageWorkerStore;
  logger: Pick<PlatformLogger, 'info' | 'warn'>;
  /** 작업 하나의 시간 상한(ms). 없으면 30초 [가정] */
  timeoutMs?: number;
  /** 허용하는 최대 화소 수. 없으면 4,000만(도메인 PIXELS_MAX와 같은 값) */
  maxPixels?: number;
  /** 로컬 데모 한정: 검사 태그가 PENDING이면 이 시한(ms)까지 다시 읽는다. 기본 0(한 번만 읽음). */
  scanWaitMs?: number;
}

interface Reply {
  status: string;
  derivative_keys?: string[];
  width?: number;
  height?: number;
  reject_reason?: string;
}

/**
 * image-worker gRPC 서버를 열고 `close` 핸들을 돌려준다. ProcessImage RPC 하나만 받는다.
 * 작업은 한 번에 하나씩(동시 1) 처리한다. 디코딩은 CPU와 메모리를 크게 쓰므로, 파드 안에서 겹치지 않게 해
 * 메모리 급증으로 파드가 죽는 것을 막는다. 남은 요청은 queue가 차례로 기다린다.
 * source_key는 허용 접두사와 kind가 맞아야 하고, GuardDuty 악성 코드 검사 태그(GuardDutyMalwareScanStatus)가
 * NO_THREATS_FOUND일 때만 디코딩한다. 검사 결과를 모르면 붙잡아 두고(SCAN_PENDING) 통과시키지 않는다.
 */
export async function startImageWorker(o: ImageWorkerServerOptions): Promise<{ port: number; close(): Promise<void> }> {
  const queue = createImageQueue({ concurrency: 1, timeoutMs: o.timeoutMs ?? 30_000 });
  const maxPixels = o.maxPixels ?? 40_000_000;
  const scanWaitMs = o.scanWaitMs ?? 0;
  let active = 0;
  const server = new grpc.Server(grpcServerOptions('service'));
  server.addService(imageServiceDefinition(), {
    ProcessImage: (call: grpc.ServerUnaryCall<{ source_key: string; kind: string }, unknown>, callback: grpc.sendUnaryData<Reply>) => {
      const sourceKey = call.request.source_key ?? '';
      const kind = call.request.kind as ImageKindProto;
      const matched = sourceKey.match(SOURCE);
      // 격리 접두사와 kind가 어긋나면 받지 않는다(예: quarantine/banner + IMAGE_KIND_PRODUCTION, IR-15).
      if (!matched || !['IMAGE_KIND_PRODUCTION', 'IMAGE_KIND_HOME_BANNER', 'IMAGE_KIND_REVIEW_PHOTO'].includes(kind) || matched[1] !== prefixOf(kind)) {
        callback({ code: grpc.status.INVALID_ARGUMENT, details: 'source_key or kind' });
        return;
      }
      const started = performance.now();
      const imageId = matched[2]!;
      const prefix = matched[1] as 'production' | 'banner' | 'review';
      const log = (status: string, extra: Record<string, unknown> = {}) =>
        o.logger.info({ event: 'image_process', imageId, kind, active, status, durationMs: Math.round(performance.now() - started), ...extra }, '이미지 처리 작업을 마쳤다');
      queue
        .run(async () => {
          active++;
          try {
            const verdict = await awaitScanVerdict({ readTags: () => o.store.scanTags(sourceKey), waitMs: scanWaitMs });
            if (verdict === 'PENDING') return { status: 'IMAGE_STATUS_SCAN_PENDING' } satisfies Reply;
            if (verdict === 'THREATS_FOUND') return { status: 'IMAGE_STATUS_REJECTED', reject_reason: 'IMAGE_REJECT_REASON_MALWARE' } satisfies Reply;
            let bytes: Uint8Array;
            try {
              bytes = await o.store.read(sourceKey);
            } catch (e) {
              // 격리 객체가 10MB를 넘으면 본문을 다 읽지 않고 TOO_LARGE로 거절한다(IR-16).
              if (e instanceof ImageObjectTooLarge) return { status: 'IMAGE_STATUS_REJECTED', reject_reason: 'IMAGE_REJECT_REASON_TOO_LARGE' } satisfies Reply;
              throw e;
            }
            const result = await processImage({ bytes, kind, maxPixels });
            if (result.status === 'REJECTED') {
              const map = { UNSUPPORTED_TYPE: 'IMAGE_REJECT_REASON_UNSUPPORTED_TYPE', TOO_LARGE: 'IMAGE_REJECT_REASON_TOO_LARGE', TOO_SMALL: 'IMAGE_REJECT_REASON_TOO_SMALL', MALWARE: 'IMAGE_REJECT_REASON_MALWARE' } as const;
              return { status: 'IMAGE_STATUS_REJECTED', reject_reason: map[result.reason] } satisfies Reply;
            }
            const names = derivativeNamesFor(kind, result.width, result.height);
            const keys: string[] = [];
            for (const name of names) {
              const data = result.derivatives.get(name);
              if (!data) continue;
              const key = stagingKey(prefix, imageId, name);
              await o.store.putStaging(key, data, name.endsWith('.avif') ? 'image/avif' : 'image/webp');
              keys.push(key);
            }
            return { status: 'IMAGE_STATUS_ACCEPTED', derivative_keys: keys, width: result.width, height: result.height } satisfies Reply;
          } finally {
            active--;
          }
        })
        .then((reply) => {
          log(reply.status);
          callback(null, reply);
        })
        .catch((e: unknown) => {
          const timeout = e instanceof Error && /timeout/i.test(e.message);
          log(timeout ? 'DEADLINE_EXCEEDED' : 'INTERNAL');
          callback({ code: timeout ? grpc.status.DEADLINE_EXCEEDED : grpc.status.INTERNAL, details: timeout ? 'timeout' : 'internal' });
        });
    },
  });
  const port = await new Promise<number>((res, rej) => server.bindAsync(`${o.host}:${o.port}`, grpc.ServerCredentials.createInsecure(), (e, p) => (e ? rej(e) : res(p))));
  return {
    port,
    // 닫을 때 진행 중인 RPC가 끝나기를 10초까지 기다린다. 넘으면 강제로 끊어 파드 종료가 매달리지 않게 한다
    close: () =>
      new Promise<void>((res) => {
        const timer = setTimeout(() => {
          server.forceShutdown();
          res();
        }, 10_000);
        timer.unref();
        server.tryShutdown(() => {
          clearTimeout(timer);
          res();
        });
      }),
  };
}
