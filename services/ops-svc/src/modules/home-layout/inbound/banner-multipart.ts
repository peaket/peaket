// 받는 층: 홈 배너 multipart/form-data 본문 읽기. 플랫폼 @AcceptMultipart가 상한 안의 바이트를 모아 두고,
// 칸은 Node 내장 Response.formData()(undici)로 나눈다(새 패키지를 들이지 않는다). 깨진 본문은 400이다.
import { RequestValidationError } from '@peaket/platform';
import type { FastifyRequest } from 'fastify';

export interface BannerUploadForm {
  readonly files: { readonly field: string; readonly name: string; readonly type: string; readonly size: number; readonly bytes: Uint8Array }[];
  readonly fields: { readonly name: string; readonly value: string }[];
}

export async function readBannerUploadForm(request: FastifyRequest): Promise<BannerUploadForm> {
  const body = request.body;
  const type = request.headers['content-type'];
  if (!Buffer.isBuffer(body) || typeof type !== 'string') throw new RequestValidationError('multipart 본문이 없다');
  let data: FormData;
  try {
    data = await new Response(new Uint8Array(body.buffer, body.byteOffset, body.byteLength), { headers: { 'content-type': type } }).formData();
  } catch {
    throw new RequestValidationError('multipart 본문을 읽지 못했다');
  }
  // 칸을 나눈 뒤에는 원시 본문을 놓는다(본문을 한 벌만 쥔다)
  (request as { body?: unknown }).body = undefined;
  const form: { files: BannerUploadForm['files'][number][]; fields: BannerUploadForm['fields'][number][] } = { files: [], fields: [] };
  for (const [name, value] of data) {
    if (typeof value === 'string') form.fields.push({ name, value });
    else form.files.push({ field: name, name: value.name, type: value.type, size: value.size, bytes: new Uint8Array(await value.arrayBuffer()) });
  }
  return form;
}

/** safelisted가 아닌 머리를 요구한다(multipart는 Content-Type이 safelisted라 교차 출처 위조를 막지 못한다) */
export function requireXRequestedWith(request: FastifyRequest): void {
  const v = request.headers['x-requested-with'];
  if (typeof v !== 'string' || v.trim() === '') throw new RequestValidationError('X-Requested-With 머리가 없다', [{ header: 'x-requested-with', code: 'missing' }]);
}
