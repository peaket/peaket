// 받는 층: 공연 등록 정보 고치기(openapi PATCH /v1/partner/productions/{productionId} updatePartnerProduction,
// FR-022, POL-030, ADR-0198 결정 1, ADR-0261 결정 1, SCR-021 1단계).
// 메모리 저장소로 응답이 계약 응답 스키마에 맞는지와 판정 차례(If-Match 428·412 → 소속 404 → 판매 중지·공연장 409 → 쓰기)를 본다.
// 공연명·장르·아티스트·다른 이름은 재승인 대상이 아니라(planning/03 §2.14 T7) 승인 이력이 있어도 공개본을 바로 고치는지,
// 공연장만 승인 이력이 있으면 409인지, 공개 중인 공연이면 커밋 뒤 캐시 태그를 비우는지 본다.
// 실제 DB·행 보안·잠금·검색 읽기 모델 동기화는 test-int/partner-production-update.int.test.ts가 본다.
import 'reflect-metadata';
import { UpdatePartnerProductionResponse } from '@peaket/contracts/openapi/partner';
import { createService, fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryCatalogRepository, MemoryCdnInvalidation } from '../src/modules/catalog/index.js';
import { FakeIdentity, NOW_MS, quiet } from './support.js';

let svc: Awaited<ReturnType<typeof createService>>;
const repo = new MemoryCatalogRepository();
const identity = new FakeIdentity();
const cdn = new MemoryCdnInvalidation();
const TENANT = randomUUID();
const OTHER = randomUUID();
const PLACE = randomUUID();
const OTHER_PLACE = randomUUID();
const ARTIST = randomUUID();
const ARTIST2 = randomUUID();
const APPROVED_AT = new Date('2026-10-01T00:00:00.000Z');
const P = 'https://peaket.example/problems/';

beforeAll(async () => {
  repo.sellerNames.set(TENANT, '(주)피켓공연');
  repo.sellerNames.set(OTHER, '(주)다른공연');
  for (const [id, name] of [
    [PLACE, '피켓 아레나'],
    [OTHER_PLACE, '새 홀'],
  ] as const) {
    repo.places.add(id);
    repo.placeNames.push({ id, name, address: '서울 어딘가', aliases: [] });
  }
  for (const [id, name] of [
    [ARTIST, '루멘'],
    [ARTIST2, '새 밴드'],
  ] as const) {
    repo.artists.add(id);
    repo.artistNames.push({ id, name, aliases: [] });
  }
  svc = await createService({
    name: 'core-svc',
    module: AppModule.register({ memory: true, catalog: repo, media: { cdn } }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW_MS }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
});
afterAll(async () => {
  await svc?.close();
});

/** 공연 하나를 저장소에 바로 넣는다(수정 경로만 보는 시험이라 등록·회차는 만들지 않는다) */
function seed(o: { tenant?: string; saleReview?: 'DRAFT' | 'APPROVED' | 'SUBMITTED' | 'REJECTED' | 'SUSPENDED'; version?: number } = {}): string {
  const productionId = randomUUID();
  const approved = o.saleReview === 'APPROVED' || o.saleReview === 'SUSPENDED';
  repo.productions.set(productionId, {
    id: productionId,
    promoterId: o.tenant ?? TENANT,
    placeId: PLACE,
    title: '겨울 콘서트',
    genre: '콘서트',
    saleReview: o.saleReview ?? 'DRAFT',
    saleApprovedAt: approved ? APPROVED_AT : null,
    version: o.version ?? 1,
  });
  return productionId;
}

const patch = (productionId: string, body: unknown, ifMatch: string | null = '"1"', h = identity.partner(TENANT)) =>
  svc.http.inject({
    method: 'PATCH',
    url: `/v1/partner/productions/${productionId}`,
    headers: { ...h, 'content-type': 'application/json', ...(ifMatch ? { 'if-match': ifMatch } : {}) },
    payload: JSON.stringify(body),
  });
const get = (productionId: string) => svc.http.inject({ method: 'GET', url: `/v1/partner/productions/${productionId}`, headers: identity.partner(TENANT) });
const problem = (r: { payload: string }) => JSON.parse(r.payload) as { type: string };

describe('공연 등록 정보 고치기', () => {
  test('초안은 공개본을 바로 고치고 200·새 ETag·계약 응답을 준다(공개 전이라 캐시는 비우지 않는다)', async () => {
    const id = seed();
    const before = cdn.calls.length;
    const r = await patch(id, { title: '봄 콘서트', genre: '뮤지컬', ageRating: '만 12세 이상', runningMinutes: 150, aliases: ['SPRING CONCERT'] });
    expect(r.statusCode, r.payload).toBe(200);
    expect(r.headers['etag']).toBe('"2"');
    expect(r.headers['cache-control']).toBe('no-store');
    const out = UpdatePartnerProductionResponse.parse(JSON.parse(r.payload));
    expect(out).toMatchObject({ productionId: id, version: 2, title: '봄 콘서트', genre: '뮤지컬', ageRating: '만 12세 이상', runningMinutes: 150, aliases: ['SPRING CONCERT'], saleReview: 'DRAFT', hasPendingRevision: false });
    // 공개본(production 행)이 바로 바뀐다
    expect(repo.productions.get(id)).toMatchObject({ title: '봄 콘서트', genre: '뮤지컬', version: 2 });
    // 같은 값을 개요(GET)가 읽는다
    const detail = JSON.parse((await get(id)).payload);
    expect(detail).toMatchObject({ title: '봄 콘서트', genre: '뮤지컬', ageRating: '만 12세 이상', runningMinutes: 150, aliases: ['SPRING CONCERT'], version: 2 });
    expect(cdn.calls.slice(before)).toEqual([]);
  });

  test('보낸 칸만 바꾸고 공연장은 placeId·newPlace 가운데 하나만 받는다(새 공연장 요청이면 등록 공연장을 지운다)', async () => {
    const id = seed();
    const first = await patch(id, { newPlace: { name: '새 홀', address: '서울 어딘가 2' } });
    expect(first.statusCode, first.payload).toBe(200);
    expect(repo.productions.get(id)).toMatchObject({ placeId: null, requestedPlace: { name: '새 홀', address: '서울 어딘가 2' }, title: '겨울 콘서트' });
    expect(JSON.parse(first.payload).place).toBeNull();
    expect(JSON.parse(first.payload).requestedPlace).toEqual({ name: '새 홀', address: '서울 어딘가 2' });
    // 등록 공연장으로 되돌리면 새 공연장 요청이 빈다
    const back = await patch(id, { placeId: OTHER_PLACE }, '"2"');
    expect(back.statusCode, back.payload).toBe(200);
    expect(repo.productions.get(id)).toMatchObject({ placeId: OTHER_PLACE, requestedPlace: null });
    expect(JSON.parse(back.payload).place).toEqual({ placeId: OTHER_PLACE, name: '새 홀' });
  });

  test('아티스트와 다른 이름을 갈아 끼운다(없는 아티스트는 404)', async () => {
    const id = seed();
    const r = await patch(id, { artists: [{ artistId: ARTIST }, { name: '새 이름' }], aliases: ['다른 이름'] });
    expect(r.statusCode, r.payload).toBe(200);
    expect(repo.productionArtists.get(id)).toEqual([{ artistId: ARTIST, sortOrder: 0 }]);
    expect(repo.productions.get(id)?.requestedArtists).toEqual([{ name: '새 이름', sortOrder: 1 }]);
    expect(JSON.parse(r.payload).artists).toEqual([
      { artistId: ARTIST, name: '루멘' },
      { artistId: null, name: '새 이름' },
    ]);
    const missing = await patch(id, { artists: [{ artistId: randomUUID() }] }, '"2"');
    expect(missing.statusCode).toBe(404);
    expect(problem(missing).type).toBe(`${P}not-found`);
  });

  test('If-Match가 없으면 428 precondition-required, 모양이 틀리거나 판이 다르면 412 precondition-failed이고 아무것도 바뀌지 않는다', async () => {
    const id = seed();
    const none = await patch(id, { title: '바뀌면 안 됨' }, null);
    expect(none.statusCode).toBe(428);
    expect(problem(none)).toMatchObject({ type: `${P}precondition-required` });
    const malformed = await patch(id, { title: '바뀌면 안 됨' }, '1');
    expect(malformed.statusCode).toBe(412);
    const stale = await patch(id, { title: '바뀌면 안 됨' }, '"9"');
    expect(stale.statusCode).toBe(412);
    expect(problem(stale).type).toBe(`${P}precondition-failed`);
    expect(repo.productions.get(id)).toMatchObject({ title: '겨울 콘서트', version: 1 });
  });

  test('AZ-T3 [ASVS v5.0.0-8.2.2] 다른 테넌트의 공연과 없는 공연은 같은 404다', async () => {
    const theirs = seed({ tenant: OTHER });
    const mine = await patch(theirs, { title: '남의 공연' });
    const missing = await patch(randomUUID(), { title: '없는 공연' });
    for (const r of [mine, missing, await patch('not-a-uuid', { title: '모양이 틀린 ID' })]) {
      expect(r.statusCode).toBe(404);
      expect(problem(r).type).toBe(`${P}not-found`);
      expect(r.headers['cache-control']).toBe('no-store');
    }
    expect(repo.productions.get(theirs)?.title).toBe('겨울 콘서트');
  });

  test('AZ-T8 [ASVS v5.0.0-8.2.3] 계약 밖 칸·값은 400이다(판매자·상태 칸, 빈 본문, 길이·열거값·겹침)', async () => {
    const id = seed();
    const bodies: unknown[] = [
      { promoterId: OTHER },
      { saleReview: 'APPROVED' },
      { pendingRevision: { title: 'x' } },
      { version: 2 },
      { events: [] },
      {},
      { title: '' },
      { title: '가'.repeat(101) },
      { genre: '오페라' },
      { runningMinutes: 0 },
      { runningMinutes: 1.5 },
      { ageRating: '' },
      { placeId: randomUUID(), newPlace: { name: 'a', address: 'b' } },
      { artists: [{ artistId: ARTIST, name: '둘 다' }] },
      { artists: [{}] },
      { artists: [{ artistId: ARTIST }, { artistId: ARTIST }] },
      { aliases: ['같은 이름', '같은 이름'] },
      { aliases: ['가'.repeat(101)] },
      { newPlace: { name: 'a' } },
      // 저장할 수 없는 글자(NUL, ADR-0244)
      { title: '널\u0000자' },
    ];
    for (const body of bodies) {
      const r = await patch(id, body);
      expect({ body, status: r.statusCode }).toEqual({ body, status: 400 });
      expect(r.headers['cache-control']).toBe('no-store');
    }
    expect(repo.productions.get(id)).toMatchObject({ title: '겨울 콘서트', version: 1 });
  });

  test('승인된 공연의 제목·출연진·다른 이름은 공개본에 즉시 반영되고 상태·대기 표시는 그대로다', async () => {
    const id = seed({ saleReview: 'APPROVED' });
    const before = cdn.calls.length;
    const r = await patch(id, { title: '고친 제목', artists: [{ artistId: ARTIST2 }], aliases: ['고친 이름'] });
    expect(r.statusCode, r.payload).toBe(200);
    expect(r.headers['etag']).toBe('"2"');
    const out = UpdatePartnerProductionResponse.parse(JSON.parse(r.payload));
    // 재승인 대상이 아니므로 바로 반영되고 재승인 대기 표시가 붙지 않는다(openapi updatePartnerProduction, planning/03 §2.14 T7)
    expect(out).toMatchObject({ title: '고친 제목', aliases: ['고친 이름'], saleReview: 'APPROVED', hasApprovalHistory: true, hasPendingRevision: false, version: 2 });
    expect(out.pendingRevisionFields).toEqual([]);
    expect(out.artists).toEqual([{ artistId: ARTIST2, name: '새 밴드' }]);
    // 공개본(production 행·아티스트·다른 이름)이 즉시 바뀐다
    expect(repo.productions.get(id)).toMatchObject({ title: '고친 제목', version: 2, saleReview: 'APPROVED' });
    expect(repo.productionArtists.get(id)).toEqual([{ artistId: ARTIST2, sortOrder: 0 }]);
    expect(repo.productionAliases.get(id)).toEqual(['고친 이름']);
    // 공개 중인 공연이라 커밋 뒤 공연 상세 태그와 홈 캐시를 비운다
    expect(cdn.calls.slice(before)).toEqual([[`production:${id}`], ['home']]);
    // 개요(GET)도 바뀐 값을 읽는다
    expect(JSON.parse((await get(id)).payload)).toMatchObject({ title: '고친 제목', artists: [{ artistId: ARTIST2, name: '새 밴드' }], aliases: ['고친 이름'], saleReview: 'APPROVED', version: 2 });
  });

  test('첫 반려(승인 이력 없음)는 공개본을 바로 고치고 상태는 반려 그대로다', async () => {
    const id = seed({ saleReview: 'REJECTED' });
    const r = await patch(id, { title: '반려 뒤 고침' });
    expect(r.statusCode, r.payload).toBe(200);
    expect(repo.productions.get(id)).toMatchObject({ title: '반려 뒤 고침', saleReview: 'REJECTED', version: 2 });
    expect(JSON.parse(r.payload)).toMatchObject({ title: '반려 뒤 고침', saleReview: 'REJECTED', hasPendingRevision: false });
  });

  test('판매 중지 중이면 409 production-suspended, 승인 이력이 있는 공연의 공연장 변경은 409 sale-setting-locked다', async () => {
    const suspended = seed({ saleReview: 'SUSPENDED' });
    const r = await patch(suspended, { title: '바뀌면 안 됨' });
    expect(r.statusCode).toBe(409);
    expect(problem(r).type).toBe(`${P}production-suspended`);

    const approved = seed({ saleReview: 'APPROVED' });
    for (const body of [{ placeId: OTHER_PLACE }, { newPlace: { name: '새 홀', address: '서울 어딘가 2' } }]) {
      const locked = await patch(approved, body);
      expect(locked.statusCode).toBe(409);
      expect(problem(locked).type).toBe(`${P}sale-setting-locked`);
    }
    expect(repo.productions.get(approved)).toMatchObject({ placeId: PLACE, version: 1 });
  });

  test('없는 공연장은 404이고 판을 올리지 않는다', async () => {
    const id = seed();
    const r = await patch(id, { placeId: randomUUID() });
    expect(r.statusCode).toBe(404);
    expect(repo.productions.get(id)?.version).toBe(1);
  });

  test('팬 세션과 테넌트 없는 파트너 세션은 파트너 경로를 부를 수 없다(401)', async () => {
    const id = seed();
    const fan = await patch(id, { title: '팬' }, '"1"', { 'x-user-id': randomUUID(), 'x-session-id': randomUUID(), 'x-user-aud': 'fan', 'x-user-scope': 'openid' });
    expect(fan.statusCode).toBe(401);
    const noTenant = await patch(id, { title: '테넌트 없음' }, '"1"', { 'x-user-id': randomUUID(), 'x-session-id': randomUUID(), 'x-user-aud': 'partner', 'x-user-scope': '' });
    expect(noTenant.statusCode).toBe(401);
  });
});
