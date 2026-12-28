// 가짜 API의 파트너 콘솔 경로(공연 등록 위저드, ADR-0199·0245). 아티스트·공연장 찾기, 공연 등록, 공연 이미지(ADR-0257)
import { randomUUID } from 'node:crypto';
import { http, HttpResponse, type HttpResponseResolver, type PathParams } from 'msw';
import type { Feature } from '../shared/feature.ts';
import { answeringRejections, badRequest, problemsFrom, unauthorized } from '../shared/problem.ts';
import { readJson } from '../shared/request.ts';
import { reject } from '../shared/rejection.ts';
import { createProductionImages, type ImageChange, type ImageKind, type ImageRow, productionImage, type Upload } from './images.ts';

export type PartnerOptions = {
  /** ok | too-close | maintenance | schedule | down | unauthorized */
  partner: string;
  /** 다음 이미지 올리기의 답: ok | spec | type | unavailable | limit */
  partnerImage: string;
};
export const PARTNER_DEFAULTS: PartnerOptions = { partner: 'ok', partnerImage: 'ok' };

const ID = (n: number) => `0190f3a1-7c2e-7a00-8000-${String(n).padStart(12, '0')}`;
const ARTISTS = [
  { artistId: ID(101), name: 'LUMEN' },
  { artistId: ID(102), name: '루멘 어쿠스틱' },
  { artistId: ID(103), name: '스텔라 밴드' },
];
const PLACES = [
  { placeId: ID(201), name: '피켓 아레나', address: '서울 송파구 올림픽로 1' },
  { placeId: ID(202), name: '피켓홀', address: '서울 마포구 양화로 10' },
];
const OPEN_GAP_MS = 5 * 60_000;
/** 파일 10MB에 칸 이름·글자를 더한 본문 상한 */
const UPLOAD_MAX_BYTES = 10 * 1024 * 1024 + 65_536;
const MAX_ORDER = 9;

const problem = problemsFrom({
  'event-schedule-invalid': [422, '회차 일정이 맞지 않습니다'],
  'image-limit-exceeded': [409, '이미지를 더 올릴 수 없습니다'],
  'image-processing-unavailable': [503, '지금은 이미지를 처리할 수 없습니다', 30],
  'image-spec-invalid': [422, '이미지 규격이 맞지 않습니다'],
  'image-too-large': [413, '이미지가 너무 큽니다'],
  'image-type-unsupported': [415, '받지 않는 이미지 형식입니다'],
  'not-found': [404, '찾을 수 없습니다'],
  'open-maintenance-window': [409, '정비 시간에는 열 수 없습니다'],
  'open-too-close': [409, '다른 공연의 오픈과 너무 가깝습니다'],
  'poster-not-deletable': [409, '포스터는 지울 수 없습니다'],
  'precondition-failed': [412, '그사이 다른 변경이 있었습니다'],
  'precondition-required': [428, 'If-Match가 필요합니다'],
  'server-busy': [503, '잠시 후 다시 시도해 주세요'],
  'validation-failed': [400, '요청 값이 맞지 않습니다'],
});

type ProductionReceipt = { productionId: string; eventIds: string[]; warnings: string[] };

export function createPartnerMock({ options }: { options: PartnerOptions }): Feature {
  /** 멱등 키 → 처음 응답(같은 키로 다시 오면 같은 ID를 돌려준다) */
  const receipts = new Map<string | null, ProductionReceipt>();
  /** 이 가짜 API로 등록한 공연의 이미지. 그 밖의 공연은 남의 공연·없는 공연과 같은 404다 */
  const productions = new Map<string, ReturnType<typeof createProductionImages>>();
  /** 마지막 등록 요청(브라우저 검사가 본문·멱등 키를 본다) */
  let last: { key: string | null; body: unknown } | null = null;

  const signedIn = <Params extends PathParams>(resolver: HttpResponseResolver<Params>) =>
    answeringRejections<Params>(problem, (info) => (options.partner === 'unauthorized' ? unauthorized() : resolver(info)));
  const imagesOf = (productionId: string) => productions.get(productionId) ?? reject('not-found');

  const search = (rows: { name: string }[]) =>
    signedIn(({ request }) => {
      const q = (new URL(request.url).searchParams.get('q') ?? '').trim().toLowerCase();
      if (q === '') return problem('validation-failed');
      return HttpResponse.json({ items: rows.filter((row) => row.name.toLowerCase().includes(q)), nextCursor: null });
    });

  const imageResponse = (row: ImageRow, request: Request, status = 200) => HttpResponse.json(productionImage(request.url, row), { status, headers: { etag: `"${row.version}"` } });

  return {
    handlers: [
      http.get('/v1/partner/artists', search(ARTISTS)),
      http.get('/v1/partner/places', search(PLACES)),

      http.post('/v1/partner/productions', signedIn(async ({ request }) => {
        const key = request.headers.get('idempotency-key');
        const body = await readJson(request);
        last = { key, body };
        const failure = scheduleFailure(options.partner, body?.events ?? []);
        if (failure) return failure;
        const receipt = receipts.get(key) ?? { productionId: randomUUID(), eventIds: (body?.events ?? []).map(() => randomUUID()), warnings: [] };
        if (!receipts.has(key)) {
          receipts.set(key, receipt);
          productions.set(receipt.productionId, createProductionImages());
        }
        return HttpResponse.json(receipt, { status: 201 });
      })),

      // 차례: 공연(404) → X-Requested-With(400) → 10MB(413) → 칸 구조(400) → 대체 텍스트(422) → 형식(415) → 상세 10장(409)
      http.post<{ productionId: string }>('/v1/partner/productions/:productionId/images', signedIn(async ({ request, params }) => {
        const images = imagesOf(params.productionId);
        if (!request.headers.get('x-requested-with')) return badRequest();
        const body = await request.arrayBuffer();
        if (body.byteLength > UPLOAD_MAX_BYTES) return problem('image-too-large');
        const upload = uploadOf(await formOf(body, request.headers.get('content-type') ?? ''));
        if (!upload) return badRequest();
        return imageResponse(await images.add(upload, options.partnerImage), request, 201);
      })),

      // 차례: 본문 칸(400) → 공연(404) → If-Match 없음(428) → 이미지(404) → 판(412)
      http.patch<{ productionId: string; imageId: string }>('/v1/partner/productions/:productionId/images/:imageId', signedIn(async ({ request, params }) => {
        const change = await readJson(request);
        if (!isImageChange(change)) return badRequest();
        const images = imagesOf(params.productionId);
        const ifMatch = request.headers.get('if-match');
        if (ifMatch === null) return problem('precondition-required');
        const row = images.find(params.imageId);
        if (ifMatch !== `"${row.version}"`) return problem('precondition-failed');
        if (row.kind === 'POSTER' && change.order) return badRequest();
        return imageResponse(images.change(row, change), request);
      })),

      http.delete<{ productionId: string; imageId: string }>('/v1/partner/productions/:productionId/images/:imageId', signedIn(({ params }) => {
        const images = imagesOf(params.productionId);
        images.remove(images.find(params.imageId));
        return new HttpResponse(null, { status: 204 });
      })),

      http.get('/__mock/partner-last', () => HttpResponse.json(last)),
    ],
  };
}

/** 옵션 partner가 공연 등록에 내는 실패 */
function scheduleFailure(mode: string, events: { openAt?: string }[]) {
  if (mode === 'down') return problem('server-busy');
  if (mode === 'too-close') return problem('open-too-close', { eventIndex: 0, suggestedOpenAt: new Date(Date.parse(events[0]?.openAt ?? '') + OPEN_GAP_MS).toISOString() });
  if (mode === 'maintenance') return problem('open-maintenance-window', { eventIndex: 0 });
  if (mode === 'schedule') return problem('event-schedule-invalid', { eventIndex: 0 });
  return undefined;
}

const formOf = (body: ArrayBuffer, contentType: string) => new Response(body, { headers: { 'content-type': contentType } }).formData().catch(() => undefined);

/** 올리기 칸(file 하나, kind·alt, 선택 order). 모르는 칸이나 겹친 칸이 있으면 undefined */
function uploadOf(form: FormData | undefined): Upload | undefined {
  const names = [...(form?.keys() ?? [])];
  if (!form || new Set(names).size !== names.length || names.some((name) => !['file', 'kind', 'alt', 'order'].includes(name))) return undefined;
  const [file, kind, alt, order] = [form.get('file'), form.get('kind'), form.get('alt'), form.get('order')];
  if (!(file instanceof File) || (kind !== 'POSTER' && kind !== 'DETAIL') || typeof alt !== 'string') return undefined;
  if (order !== null && !/^[0-9]$/.test(String(order))) return undefined;
  return { file, kind: kind as ImageKind, alt, order: order === null ? undefined : Number(order) };
}

function isImageChange(body: any): body is ImageChange {
  if (!body || typeof body !== 'object' || Object.keys(body).some((key) => key !== 'alt' && key !== 'order')) return false;
  const altOk = body.alt === undefined || (typeof body.alt === 'string' && [...body.alt].length >= 1 && [...body.alt].length <= 300);
  const orderOk = body.order === undefined || (Number.isInteger(body.order) && body.order >= 0 && body.order <= MAX_ORDER);
  return altOk && orderOk;
}
