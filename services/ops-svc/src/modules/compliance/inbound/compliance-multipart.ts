// 법정 원본 multipart 본문 읽기. 플랫폼 @AcceptMultipart가 상한 안의 바이트를 모아 두고,
// 칸은 Node 내장 Response.formData()로 나눈다(새 패키지를 들이지 않는다). 깨진 본문은 400이다.
import { RequestValidationError } from '@peaket/platform';
import type { FastifyRequest } from 'fastify';

export interface ComplianceUploadForm {
  readonly fields: Map<string, string[]>;
  readonly files: { readonly field: string; readonly name: string; readonly type: string; readonly bytes: Uint8Array }[];
}

export async function readComplianceUploadForm(request: FastifyRequest): Promise<ComplianceUploadForm> {
  const body = request.body;
  const type = request.headers['content-type'];
  if (!Buffer.isBuffer(body) || typeof type !== 'string') throw new RequestValidationError('multipart 본문이 없다');
  let data: FormData;
  try {
    data = await new Response(new Uint8Array(body.buffer, body.byteOffset, body.byteLength), { headers: { 'content-type': type } }).formData();
  } catch {
    throw new RequestValidationError('multipart 본문을 읽지 못했다');
  }
  (request as { body?: unknown }).body = undefined;
  const form: { fields: Map<string, string[]>; files: { field: string; name: string; type: string; bytes: Uint8Array }[] } = { fields: new Map(), files: [] };
  for (const [name, value] of data) {
    if (typeof value === 'string') form.fields.set(name, [...(form.fields.get(name) ?? []), value]);
    else form.files.push({ field: name, name: value.name, type: value.type, bytes: new Uint8Array(await value.arrayBuffer()) });
  }
  return form;
}
