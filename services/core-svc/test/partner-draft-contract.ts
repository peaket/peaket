// 임시저장 공용 계약(ADR-0607 결정 3·4). 메모리 저장소의 HTTP 시험과 실제 PostgreSQL 통합 시험이 같은 사례를 돈다.
import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { GetPartnerDraftResponse, ListPartnerDraftsResponse, PutPartnerDraftResponse } from '@peaket/contracts/openapi/partner';
import type { createService } from '@peaket/platform';
import { derivativeNames, stagingKey } from '../src/modules/catalog/domain/production-image.js';
import { type ImageProcessing, MemoryImageObjectStore } from '../src/modules/catalog/index.js';
import { multipart } from '../test-int/media-support.js';
import type { FakeIdentity } from './support.js';

type Headers = Record<string, string>;

export interface DraftDriver {
  svc: Awaited<ReturnType<typeof createService>>;
  identity: FakeIdentity;
  /** 판매자 하나를 만들고 그 ID를 준다 */
  seller: () => Promise<string>;
  /** 그 판매자의 공연 하나를 만들고 그 ID를 준다 */
  production: (sellerId: string) => Promise<string>;
  objects: MemoryImageObjectStore;
}

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0]);
const WEBP = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
const AVIF = Uint8Array.from([0, 0, 0, 0x14, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66, 0, 0, 0, 0, 0x61, 0x76, 0x69, 0x66]);

/** image-worker 대역: 1280×1600이라고 답하고 파생본을 준비 위치에 둔다 */
export const processingInto = (objects: MemoryImageObjectStore): ImageProcessing => ({
  process: async ({ sourceKey }) => {
    const id = sourceKey.split('/').at(-1)!;
    const names = derivativeNames(1280);
    for (const name of names) objects.staging.set(stagingKey(id, name), name.endsWith('.webp') ? WEBP : AVIF);
    return { status: 'ACCEPTED', width: 1280, height: 1600, derivativeKeys: names.map((n) => stagingKey(id, n)) };
  },
});

/** 초안 하나에 담긴 파일의 이미지 ID들 */
const hiddenIds = (d: DraftDriver) => new Set([...d.objects.hidden.keys()].filter((k) => k.startsWith('hidden/draft/')).map((k) => k.split('/')[2]!));
const withImages = (...keys: string[]) => bodyOf({ content: { wizard: { v: 1, draft: { ...WIZARD, images: keys.map((key, i) => ({ key, kind: i === 0 ? 'POSTER' : 'DETAIL', alt: '' })) } } } });

const WIZARD = {
  title: '겨울 콘서트', genre: '', youthHarmful: '', ageRating: '', runningMinutes: '', place: null, artists: [], aliases: [], producer: '', notice: '첫 줄\u0000둘째 줄', description: null,
  images: [{ key: 'k1', kind: 'POSTER', alt: '' }],
  rounds: [{ key: 'r1', openAt: '', lobbyMinutes: '', entryOpensAt: '', startsAt: '', endsAt: '', reentryAllowed: false }],
  queueOrder: 'HYBRID', seatAssignment: 'PICK', perPersonLimit: 4,
};
/** 미완성 초안: 빈 회차, 가격이 없는 등급, 좌석 하나 */
export const CONTENT = {
  wizard: { v: 1, draft: WIZARD },
  seatmap: {
    version: 0,
    layout: { canvas: { width: 1000, height: 800 }, stage: [], sections: [{ sectionId: 's1', name: 'A', shape: { kind: 'RECT', points: [[0, 0], [500, 0], [500, 300], [0, 300]] }, seats: [{ seatId: 'new-1', row: '1', number: 1, x: 5, y: 5 }] }] },
    priceTiers: [{ tierId: 't1', name: 'R석', price: null }],
  },
};
export const bodyOf = (o: Record<string, unknown> = {}) => ({ title: '겨울 콘서트', step: 3, content: CONTENT, ...o });

export function draftCalls({ svc }: DraftDriver) {
  const url = (id: string) => `/v1/partner/drafts/${id}`;
  return {
    list: (h: Headers) => svc.http.inject({ method: 'GET', url: '/v1/partner/drafts', headers: h }),
    get: (h: Headers, id: string) => svc.http.inject({ method: 'GET', url: url(id), headers: h }),
    put: (h: Headers, id: string, version: number | null, body: unknown = bodyOf()) =>
      svc.http.inject({ method: 'PUT', url: url(id), headers: { ...h, 'content-type': 'application/json', ...(version === null ? {} : { 'if-match': `"${version}"` }) }, payload: JSON.stringify(body) }),
    putImage: async (h: Headers, id: string, key: string, kind = 'POSTER', over: Headers = {}) => {
      const { payload, contentType } = await multipart({ kind }, [{ name: 'a.png', type: 'image/png', bytes: PNG }]);
      return svc.http.inject({ method: 'PUT', url: `${url(id)}/images/${key}`, headers: { ...h, 'content-type': contentType, 'x-requested-with': 'peaket-partner', ...over }, payload });
    },
    getImage: (h: Headers, id: string, key: string) => svc.http.inject({ method: 'GET', url: `${url(id)}/images/${key}`, headers: h }),
    attach: (h: Headers, productionId: string, body: Record<string, unknown>) => svc.http.inject({ method: 'POST', url: `/v1/partner/productions/${productionId}/draft-images`, headers: { ...h, 'content-type': 'application/json' }, payload: JSON.stringify(body) }),
    remove: (h: Headers, id: string) => svc.http.inject({ method: 'DELETE', url: url(id), headers: h }),
  };
}

export const draftCases: { name: string; run: (d: DraftDriver) => Promise<void> }[] = [
  {
    name: 'PD-30 미완성 초안을 저장하고 다시 열면 그대로이며, 목록은 내용 없이 이름·단계·지울 때를 준다. 응답은 저장하지 말라고 표시한다 [ASVS v5.0.0-14.2.2]',
    run: async (d) => {
      const { list, get, put } = draftCalls(d);
      const me = d.identity.partner(await d.seller(), 'partner_member');
      const id = randomUUID();
      const saved = await put(me, id, 0);
      expect(saved.statusCode, saved.payload).toBe(200);
      expect(saved.headers.etag).toBe('"1"');
      expect(PutPartnerDraftResponse.parse(saved.json())).toMatchObject({ draftId: id, version: 1, images: [] });
      const opened = await get(me, id);
      expect(GetPartnerDraftResponse.parse(opened.json()).content).toEqual(CONTENT);
      expect(opened.headers['cache-control']).toBe('no-store');
      const items = ListPartnerDraftsResponse.parse((await list(me)).json()).items;
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({ draftId: id, title: '겨울 콘서트', step: 3, productionId: null, hasSeatmap: true, version: 1 });
      expect(items[0]).not.toHaveProperty('content');
      expect(Date.parse(items[0]!.expiresAt) - Date.parse(items[0]!.updatedAt)).toBe(90 * 86_400_000);
    },
  },
  {
    name: 'PD-31 같은 판매자의 다른 계정도, 판매자를 옮긴 같은 계정도 볼 수 없고 없는 것과 같은 404다 [ASVS v5.0.0-8.2.2]',
    run: async (d) => {
      const { list, get, put, remove } = draftCalls(d);
      const seller = await d.seller();
      const me = d.identity.partner(seller);
      const id = randomUUID();
      await put(me, id, 0);
      const colleague = d.identity.partner(seller);
      const moved = { ...me, 'x-session-id': randomUUID() };
      d.identity.answers.set(`${me['x-user-id']}/${moved['x-session-id']}`, { valid: true, role: 'partner_admin', tenantId: await d.seller() });
      for (const other of [colleague, moved]) {
        expect((await list(other)).json()).toEqual({ items: [] });
        const answers = [await get(other, id), await get(other, randomUUID()), await put(other, id, 1), await remove(other, id)];
        expect(answers.map((r) => r.statusCode)).toEqual([404, 404, 404, 404]);
        expect((await put(other, id, 0)).statusCode).toBe(200);
      }
      expect((await get(me, id)).json()).toMatchObject({ version: 1 });
    },
  },
  {
    name: 'PD-32 판이 다르면 412이고 바뀌지 않는다. If-Match가 없으면 428, 지운 초안은 되살리지 않고 404다',
    run: async (d) => {
      const { get, put, remove } = draftCalls(d);
      const me = d.identity.partner(await d.seller());
      const id = randomUUID();
      expect((await put(me, id, null)).statusCode).toBe(428);
      await put(me, id, 0);
      expect((await put(me, id, 1, bodyOf({ title: '집에서', step: 2 }))).json()).toMatchObject({ version: 2 });
      for (const old of [0, 1, 3]) expect((await put(me, id, old, bodyOf({ title: '회사에서' }))).statusCode, `판 ${old}`).toBe(412);
      expect((await get(me, id)).json()).toMatchObject({ version: 2, title: '집에서' });
      expect((await remove(me, id)).statusCode).toBe(204);
      expect((await put(me, id, 2)).statusCode).toBe(404);
      expect((await get(me, id)).statusCode).toBe(404);
    },
  },
  {
    name: 'PD-33 계정마다 20개까지이고 동시에 만들어도 넘지 않는다. 있던 초안은 계속 저장되고 하나를 지우면 다시 만들 수 있다',
    run: async (d) => {
      const { list, put, remove } = draftCalls(d);
      const me = d.identity.partner(await d.seller());
      const small = bodyOf({ content: {} });
      const ids = Array.from({ length: 19 }, () => randomUUID());
      for (const id of ids) expect((await put(me, id, 0, small)).statusCode).toBe(200);
      const both = await Promise.all([put(me, randomUUID(), 0, small), put(me, randomUUID(), 0, small)]);
      // 큰 본문 칸막이는 2라 둘 다 처리기에 닿는다
      expect(both.map((r) => r.statusCode).sort()).toEqual([200, 409]);
      expect((await list(me)).json().items).toHaveLength(20);
      expect((await put(me, ids[0]!, 1, small)).statusCode).toBe(200);
      await remove(me, ids[1]!);
      expect((await put(me, randomUUID(), 0, small)).statusCode).toBe(200);
    },
  },
  {
    name: 'PD-34 정의 밖 칸, 소유·판 칸, 초안 ID가 아닌 주소는 400이다. 파트너가 아니면 막는다 [ASVS v5.0.0-15.3.3]',
    run: async (d) => {
      const { list, get, put } = draftCalls(d);
      const me = d.identity.partner(await d.seller());
      for (const body of [bodyOf({ accountId: randomUUID() }), bodyOf({ version: 9 }), bodyOf({ step: 6 }), bodyOf({ content: { memo: 'x' } }), bodyOf({ content: { wizard: { v: 1, draft: { ...WIZARD, admin: true } } } })]) {
        expect((await put(me, randomUUID(), 0, body)).statusCode).toBe(400);
      }
      expect((await get(me, 'not-a-uuid')).statusCode).toBe(400);
      expect((await list(me)).json()).toEqual({ items: [] });
      expect((await list(d.identity.ops())).statusCode).toBe(401);
    },
  },
  {
    name: 'PD-40 담은 이미지는 비공개 자리에만 있고 내 것만 열린다. 원본은 남지 않고, 초안을 지우면 파일도 지운다 [ASVS v5.0.0-5.3.2, v5.0.0-8.2.2]',
    run: async (d) => {
      const { get, getImage, put, putImage, remove } = draftCalls(d);
      const seller = await d.seller();
      const me = d.identity.partner(seller);
      const id = randomUUID();
      const others = hiddenIds(d).size;
      expect((await putImage(me, id, 'k1')).statusCode).toBe(404);
      await put(me, id, 0, withImages('k1'));
      expect((await putImage(me, id, 'k1', 'POSTER', { 'x-requested-with': '' })).statusCode).toBe(400);
      const stored = await putImage(me, id, 'k1');
      expect(stored.statusCode, stored.payload).toBe(200);
      expect(stored.json()).toEqual({ imageKey: 'k1', kind: 'POSTER', width: 1280, height: 1600 });
      expect((await get(me, id)).json().images).toEqual([stored.json()]);
      const seen = await getImage(me, id, 'k1');
      expect([seen.statusCode, seen.headers['content-type'], seen.headers['cache-control']]).toEqual([200, 'image/webp', 'no-store']);
      expect(new Uint8Array(seen.rawPayload)).toEqual(WEBP);
      const colleague = d.identity.partner(seller);
      expect((await getImage(colleague, id, 'k1')).statusCode).toBe(404);
      expect((await putImage(colleague, id, 'k1')).statusCode).toBe(404);
      expect(d.objects.published.size).toBe(0);
      expect(hiddenIds(d).size).toBe(others + 1);
      await remove(me, id);
      await expect.poll(() => hiddenIds(d).size).toBe(others);
      await expect.poll(() => d.objects.quarantine.size).toBe(0);
    },
  },
  {
    name: 'PD-41 같은 줄에 다시 담으면 바뀌고, 저장할 때 빠진 줄의 이미지는 초안에서 빠지며 파일도 지운다. 12장까지다',
    run: async (d) => {
      const { put, putImage } = draftCalls(d);
      const me = d.identity.partner(await d.seller());
      const id = randomUUID();
      const others = hiddenIds(d).size;
      const keys = Array.from({ length: 13 }, (_, i) => `k${i}`);
      await put(me, id, 0, withImages(...keys));
      await putImage(me, id, 'k0');
      for (const key of keys.slice(0, 12)) expect((await putImage(me, id, key, 'DETAIL')).statusCode, key).toBe(200);
      expect((await putImage(me, id, 'k12', 'DETAIL')).statusCode).toBe(409);
      await expect.poll(() => hiddenIds(d).size).toBe(others + 12);
      const saved = await put(me, id, 1, withImages('k0', 'k3'));
      expect(PutPartnerDraftResponse.parse(saved.json()).images.map((x) => x.imageKey).sort()).toEqual(['k0', 'k3']);
      await expect.poll(() => hiddenIds(d).size).toBe(others + 2);
    },
  },
  {
    name: 'PD-43 좌석맵의 밑그림은 초안에만 담긴다: 가장 큰 보기를 주고, 공연 이미지로는 옮기지 못하며, 밑그림을 지우고 저장하면 파일도 지운다',
    run: async (d) => {
      const { attach, get, getImage, put, putImage } = draftCalls(d);
      const seller = await d.seller();
      const me = d.identity.partner(seller);
      const id = randomUUID();
      const others = hiddenIds(d).size;
      const trace = { x: 10.5, y: 0, width: 5000, height: 4000, rotation: 12, opacity: 0.5, isHidden: false };
      const traced = bodyOf({ content: { seatmap: CONTENT.seatmap, trace } });
      expect((await put(me, id, 0, traced)).statusCode).toBe(200);
      expect((await putImage(me, id, 'k1', 'TRACE')).statusCode).toBe(400);
      expect((await putImage(me, id, 'trace', 'TRACE')).json()).toMatchObject({ imageKey: 'trace', kind: 'TRACE' });
      expect((await get(me, id)).json().content.trace).toEqual(trace);
      expect((await getImage(me, id, 'trace')).statusCode).toBe(200);
      expect((await attach(me, await d.production(seller), { draftId: id, imageKey: 'trace', alt: '배치도' })).statusCode).toBe(404);
      expect((await put(me, id, 1, traced)).json().images).toHaveLength(1);
      expect((await put(me, id, 2)).json().images).toEqual([]);
      await expect.poll(() => hiddenIds(d).size).toBe(others);
    },
  },
  {
    name: 'PD-42 등록한 공연으로 옮기면 공연 이미지가 되고, 다시 보내도 하나다. 남의 공연·남의 초안·빈 대체 텍스트는 막는다 [ASVS v5.0.0-8.2.2]',
    run: async (d) => {
      const { attach, put, putImage } = draftCalls(d);
      const seller = await d.seller();
      const me = d.identity.partner(seller);
      const [mine, theirs] = [await d.production(seller), await d.production(await d.seller())];
      const id = randomUUID();
      await put(me, id, 0, withImages('k1', 'k2'));
      await putImage(me, id, 'k1');
      await putImage(me, id, 'k2', 'DETAIL');
      const body = { draftId: id, imageKey: 'k1', alt: '포스터' };
      expect((await attach(me, theirs, body)).statusCode).toBe(404);
      expect((await attach(d.identity.partner(seller), mine, body)).statusCode).toBe(404);
      expect((await attach(me, mine, { ...body, alt: '' })).statusCode).toBe(422);
      expect(d.objects.published.size).toBe(0);
      const first = await attach(me, mine, body);
      expect(first.statusCode, first.payload).toBe(201);
      expect(first.json()).toMatchObject({ kind: 'POSTER', alt: '포스터', width: 1280, height: 1600, order: 0 });
      expect((await attach(me, mine, body)).json()).toEqual(first.json());
      expect((await attach(me, mine, { draftId: id, imageKey: 'k2', alt: '상세' })).json()).toMatchObject({ kind: 'DETAIL', order: 0 });
      expect(d.objects.published.size).toBe(2 * derivativeNames(1280).length);
      d.objects.published.clear();
    },
  },
];
