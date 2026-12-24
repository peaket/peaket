// ops-svc → core-svc 배너 올리기 어댑터(SCR-068, ADR-0148 결정 7). 실제 gRPC 서버와 HTTP 서버로
// CreateBannerUpload → 올리기 주소로 multipart POST → CompleteBannerUpload 차례와 결과 옮김을 본다.
import 'reflect-metadata';
import { createServer, type Server } from 'node:http';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { coreV1Core } from '@peaket/contracts/proto';
import { afterEach, describe, expect, test } from 'vitest';
import { GrpcHomeBannerImages } from '../src/modules/home-layout/adapters/grpc-home-banner-images.js';
import { HomeBannerImageOff, HomeBannerImageUnavailable } from '../src/modules/home-layout/domain/ports.js';

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52]);
const IMAGE_ID = '0194b100-0000-7000-8000-0000000000aa';
const options: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };

type Cb = (e: grpc.ServiceError | null, v?: Record<string, unknown>) => void;
type Unary = (call: { request: Record<string, unknown> }, cb: Cb) => void;
const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(closers.splice(0).map((c) => c()));
});

/** 시험용 gRPC CatalogAdminService와 업로드 HTTP 서버를 띄우고, 어댑터가 보낸 호출을 기록한다. 서버는 afterEach가 닫는다 */
async function serve(complete: Record<string, unknown>, createError?: grpc.status) {
  const def = protoLoader.fromJSON(coreV1Core as Parameters<typeof protoLoader.fromJSON>[0], options);
  const pkg = (grpc.loadPackageDefinition(def) as unknown as { peaket: { core: { v1: { CatalogAdminService: grpc.ServiceClientConstructor } } } }).peaket.core.v1;
  const seen: { create: Record<string, unknown>[]; complete: Record<string, unknown>[]; upload: { method?: string; contentType?: string; body: string }[] } = { create: [], complete: [], upload: [] };
  const grpcServer = new grpc.Server();
  grpcServer.addService(pkg.CatalogAdminService.service, {
    CreateBannerUpload: ((call: { request: Record<string, unknown> }, cb: Cb) => {
      seen.create.push(call.request);
      if (createError !== undefined) {
        cb({ code: createError, message: 'feature-off' } as never);
        return;
      }
      cb(null, { image_id: IMAGE_ID, object_key: `quarantine/banner/${IMAGE_ID}`, upload_url: `/internal/v1/banner-uploads/${IMAGE_ID}`, upload_expires_at: { seconds: 1, nanos: 0 } });
    }) as unknown as Unary,
    CompleteBannerUpload: ((call: { request: Record<string, unknown> }, cb: Cb) => {
      seen.complete.push(call.request);
      cb(null, complete);
    }) as unknown as Unary,
  });
  const grpcPort = await new Promise<number>((resolve, reject) =>
    grpcServer.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (e, p) => (e ? reject(e) : resolve(p))),
  );
  const http: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      seen.upload.push({ method: req.method, contentType: req.headers['content-type'], body: Buffer.concat(chunks).toString('utf8') });
      res.statusCode = 204;
      res.end();
    });
  });
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
  const port = (http.address() as { port: number }).port;
  closers.push(async () => {
    await new Promise<void>((resolve) => http.close(() => resolve()));
    await new Promise<void>((resolve) => grpcServer.tryShutdown(() => resolve()));
  });
  const adapter = new GrpcHomeBannerImages({ address: `127.0.0.1:${grpcPort}`, coreHttpUrl: `http://127.0.0.1:${port}` });
  return { seen, adapter };
}

describe('GrpcHomeBannerImages', () => {
  test('HBG-01 create → multipart POST → complete 차례로 부르고 미리보기 주소를 돌려준다', async () => {
    const s = await serve({ result: 'BANNER_UPLOAD_RESULT_ACCEPTED', preview_key: `https://img.peaket.test/banner/${IMAGE_ID}/960.webp`, width: 1240, height: 400 });
    const out = await s.adapter.upload({ requestId: 'audit-1', bytes: PNG, contentType: 'image/png', fileName: 'banner.png', actedBy: 'admin-1' });
    expect(out).toEqual({ imageId: IMAGE_ID, previewUrl: `https://img.peaket.test/banner/${IMAGE_ID}/960.webp` });
    expect(s.seen.create[0]).toMatchObject({ request_id: 'audit-1', content_type: 'image/png', size_bytes: PNG.length, acted_by: 'admin-1' });
    expect(s.seen.upload).toHaveLength(1);
    expect(s.seen.upload[0]).toMatchObject({ method: 'POST' });
    expect(s.seen.upload[0]!.contentType).toMatch(/^multipart\/form-data; boundary=/);
    expect(s.seen.upload[0]!.body).toContain('name="file"');
    expect(s.seen.complete[0]).toMatchObject({ request_id: 'audit-1', image_id: IMAGE_ID, acted_by: 'admin-1' });
  });

  test('HBG-02 거절 사유를 계약의 415·422 값으로 옮기고, 결과가 비면 503이다', async () => {
    const rejected = await serve({ result: 'BANNER_UPLOAD_RESULT_REJECTED', reject_reason: 'BANNER_REJECT_REASON_TOO_SMALL' });
    await expect(rejected.adapter.upload({ requestId: 'r', bytes: PNG, contentType: 'image/png', fileName: 'b.png', actedBy: 'a' })).rejects.toMatchObject({ reason: 'TOO_SMALL' });

    const pixel = await serve({ result: 'BANNER_UPLOAD_RESULT_REJECTED', reject_reason: 'BANNER_REJECT_REASON_TOO_LARGE' });
    await expect(pixel.adapter.upload({ requestId: 'r', bytes: PNG, contentType: 'image/png', fileName: 'b.png', actedBy: 'a' })).rejects.toMatchObject({ reason: 'PIXEL_LIMIT' });

    const pending = await serve({ result: 'BANNER_UPLOAD_RESULT_UNSPECIFIED' });
    await expect(pending.adapter.upload({ requestId: 'r', bytes: PNG, contentType: 'image/png', fileName: 'b.png', actedBy: 'a' })).rejects.toBeInstanceOf(HomeBannerImageUnavailable);
  });

  test('D25-6 ⑨ core가 이미지 처리를 끈 환경(FAILED_PRECONDITION)이면 잠깐 실패가 아니라 꺼진 기능으로 가르고 파일을 보내지 않는다', async () => {
    const input = { requestId: 'r', bytes: PNG, contentType: 'image/png', fileName: 'b.png', actedBy: 'a' };
    const off = await serve({}, grpc.status.FAILED_PRECONDITION);
    await expect(off.adapter.upload(input)).rejects.toBeInstanceOf(HomeBannerImageOff);
    expect([off.seen.upload.length, off.seen.complete.length]).toEqual([0, 0]);
    const down = await serve({}, grpc.status.INTERNAL);
    await expect(down.adapter.upload(input)).rejects.toBeInstanceOf(HomeBannerImageUnavailable);
  });
});
