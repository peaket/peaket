// 등록 뒤 공연 고치기와 지우기(ADR-0696, SCR-021·063, docs/planning/03 §2.14 T7·T13, POL-014).
// 메모리 저장소로 등록 → 고치기 → 조회 → 승인 요청 → 승인 → 지우기를 실제 경로로 부른다.
// 실제 DB의 열 권한·행 보안·외래키 차례는 test-int/production-edit.int.test.ts가 본다.
import 'reflect-metadata';
import { GetPartnerProductionResponse } from '@peaket/contracts/openapi/partner';
import { createService, fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryCatalogRepository } from '../src/modules/catalog/index.js';
import { seedImages } from './production-images.js';
import { publishLayout } from './published-layout.js';
import { eventBody, FakeIdentity, NOW_MS, productionBody, quiet } from './support.js';

const P = 'https://peaket.example/problems/';
const DAY = 86_400_000;
const TENANT = randomUUID();
const OTHER = randomUUID();
const PLACE = randomUUID();
const repo = new MemoryCatalogRepository();
const identity = new FakeIdentity();
let svc: Awaited<ReturnType<typeof createService>>;

beforeAll(async () => {
  repo.places.add(PLACE);
  repo.sellerNames.set(TENANT, '(주)피켓공연');
  repo.sellerNames.set(OTHER, '(주)다른공연');
  repo.promoters.set(TENANT, { promoterId: TENANT, legalName: '(주)피켓공연', representative: null, address: null, phone: null, email: null, businessRegNo: null, mailOrderReportNo: null, exemptionBasis: null, verifiedAt: null, commissionRateBp: 1000, pendingContractApprovalId: null });
  svc = await createService({
    name: 'core-svc',
    module: AppModule.register({ memory: true, catalog: repo }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW_MS }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
}, 60_000);
afterAll(async () => {
  await svc?.close();
});

const admin = () => identity.partner(TENANT, 'partner_admin');
const member = () => identity.partner(TENANT, 'partner_member');

async function call(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, headers: Record<string, string>, body?: unknown) {
  const r = await svc.http.inject({ method, url, headers: { ...headers, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, ...(body !== undefined ? { payload: JSON.stringify(body) } : {}) });
  return { status: r.statusCode, body: (r.payload === '' ? {} : JSON.parse(r.payload)) as Record<string, any> };
}
const refusal = (r: { status: number; body: Record<string, any> }) => [r.status, String(r.body.type).replace(P, ''), ...(r.body.reason ? [r.body.reason] : [])];

/** 등록마다 오픈을 하루씩 띄운다(다른 공연과 5분 안이면 등록되지 않는다) */
let days = 0;
function round(o: Record<string, unknown> = {}) {
  const shift = days++ * DAY;
  const at = (iso: string) => new Date(Date.parse(iso) + shift).toISOString();
  return eventBody({ openAt: at('2026-11-20T11:00:00Z'), startsAt: at('2027-06-24T10:00:00Z'), endsAt: at('2027-06-24T12:30:00Z'), ...o });
}

interface Show {
  id: string;
  eventIds: string[];
}
async function register(o: Record<string, unknown> = {}): Promise<Show> {
  const r = await call('POST', '/v1/partner/productions', { ...admin(), 'idempotency-key': randomUUID() }, productionBody(PLACE, { kopisFields: { producer: '피켓 기획' }, events: [round()], ...o }));
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return { id: r.body.productionId, eventIds: r.body.eventIds };
}
const detailOf = async (id: string) => {
  const r = await call('GET', `/v1/partner/productions/${id}`, admin());
  expect(r.status).toBe(200);
  return GetPartnerProductionResponse.parse(r.body);
};
const patchEvent = (eventId: string, body: unknown, version = 1, who = admin()) => call('PATCH', `/v1/partner/events/${eventId}`, { ...who, 'if-match': `"${version}"` }, body);
const addEvent = (id: string, body: unknown = round()) => call('POST', `/v1/partner/productions/${id}/events`, { ...admin(), 'idempotency-key': randomUUID() }, body);
const removeEvent = (eventId: string, who = admin()) => call('DELETE', `/v1/partner/events/${eventId}`, who);
const removeProduction = (id: string, who = admin()) => call('DELETE', `/v1/partner/productions/${id}`, who);
const requestReview = (id: string) =>
  call('POST', `/v1/partner/productions/${id}/sale-review`, { ...admin(), 'idempotency-key': randomUUID() }, {
    seller: { legalName: '(주)피켓공연', representative: '대표자', address: '서울 어딘가 1', phone: '02-0000-0000', email: 'seller@example.test', businessRegNo: '123-45-67890', mailOrderReportNo: '2026-서울-0001' },
    payoutAccount: { bankCode: '88', accountNumber: '1002-345-678901', holderName: '홍길동' },
    accessibleSeating: { confirmed: true },
  });
const approve = (id: string, eventIds: string[], scale = 'SMALL') => call('POST', `/v1/ops/sale-reviews/${id}/approvals`, identity.ops('operator'), { scales: eventIds.map((eventId) => ({ eventId, scale })), placeId: PLACE });

async function approvedShow(o: Record<string, unknown> = {}): Promise<Show> {
  const show = await register(o);
  seedImages(repo, show.id);
  publishLayout(repo, show.id);
  expect((await requestReview(show.id)).status).toBe(202);
  const r = await approve(show.id, show.eventIds);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return show;
}

describe('등록한 뒤 회차 고치기', () => {
  test('WI-21 ① 승인된 공연의 고침은 공개된 값을 두고 바뀐 칸만 pendingChange에 싣고, 승인하면 공개된 값이 된다', async () => {
    const show = await approvedShow();
    const [eventId] = show.eventIds as [string];
    const before = (await detailOf(show.id)).events![0]!;
    expect(before).toMatchObject({ perPersonLimit: 4, virtualAccountAllowed: true, pendingChange: null });
    const endsAt = new Date(Date.parse(before.endsAt!) + 1_800_000).toISOString();

    expect(await patchEvent(eventId, { perPersonLimit: 2, virtualAccountAllowed: false, endsAt }, before.version!)).toMatchObject({ status: 200, body: { pending: true } });
    const waiting = await detailOf(show.id);
    expect(waiting).toMatchObject({ saleReview: 'SUBMITTED', hasPendingRevision: true, pendingRevisionFields: ['eventChanges'] });
    expect(waiting.events![0]).toMatchObject({ perPersonLimit: 4, virtualAccountAllowed: true, endsAt: before.endsAt, pendingChange: { perPersonLimit: 2, virtualAccountAllowed: false, endsAt } });

    expect((await approve(show.id, show.eventIds)).status).toBe(200);
    expect((await detailOf(show.id)).events![0]).toMatchObject({ perPersonLimit: 2, virtualAccountAllowed: false, endsAt, pendingChange: null });
  });

  test('WI-21 ② 공개된 값으로 되돌린 칸은 기다리는 고침으로 보이지 않는다', async () => {
    const show = await approvedShow();
    const [eventId] = show.eventIds as [string];
    const { version } = (await detailOf(show.id)).events![0]!;
    await patchEvent(eventId, { perPersonLimit: 2, lobbyMinutes: 20 }, version);
    await patchEvent(eventId, { perPersonLimit: 4 }, version! + 1);
    expect((await detailOf(show.id)).events![0]!.pendingChange).toEqual({ lobbyMinutes: 20 });
  });

  test('WI-21 ③ 승인 뒤 더한 회차는 재입장 허용과 가상계좌 설정을 잃지 않고 공개된다', async () => {
    const show = await approvedShow();
    const added = await addEvent(show.id, round({ reentryAllowed: true, virtualAccountAllowed: false }));
    expect(added.status, JSON.stringify(added.body)).toBe(201);
    expect((await approve(show.id, [...show.eventIds, added.body.eventId])).status).toBe(200);
    expect((await detailOf(show.id)).events!.find((e) => e.eventId === added.body.eventId)).toMatchObject({ pending: false, reentryAllowed: true, virtualAccountAllowed: false });
  });
});

describe('공연 설명·기획사·안내 사항 고치기(P-12)', () => {
  const description = { v: 1, blocks: [{ t: 'p', c: [{ t: 'text', v: '새 설명' }] }] };

  test('WI-22 ① 승인된 공연도 바로 바뀌고 재승인으로 가지 않으며, 보내지 않은 칸은 그대로다', async () => {
    const show = await approvedShow({ kopisFields: { producer: '피켓 기획', notice: '늦으면 못 들어갑니다' } });
    const { version } = await detailOf(show.id);
    const r = await call('PATCH', `/v1/partner/productions/${show.id}`, { ...admin(), 'if-match': `"${version}"` }, { description, kopisFields: { producer: '새 기획' } });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await detailOf(show.id)).toMatchObject({ description, kopisFields: { producer: '새 기획', notice: '늦으면 못 들어갑니다' }, saleReview: 'APPROVED', hasPendingRevision: false });
  });

  test('WI-22 ② null과 글자가 없는 설명은 지움이고, 상한을 넘긴 설명은 400이다', async () => {
    const show = await register({ description, kopisFields: { producer: '피켓 기획', notice: '안내' } });
    const patch = (body: unknown, version: number) => call('PATCH', `/v1/partner/productions/${show.id}`, { ...admin(), 'if-match': `"${version}"` }, body);
    expect((await patch({ description: { v: 1, blocks: [{ t: 'p', c: [] }] }, kopisFields: { notice: null } }, 1)).status).toBe(200);
    expect(await detailOf(show.id)).toMatchObject({ description: null, kopisFields: { producer: '피켓 기획', notice: null } });
    expect((await patch({ description: { v: 1, blocks: [{ t: 'p', c: [{ t: 'text', v: '가'.repeat(20_001) }] }] } }, 2)).status).toBe(400);
  });
});

describe('판매 승인 요청의 좌석맵·기획사 조건(P-33)', () => {
  test('WI-23 이미지 → 기획사 → 좌석맵 차례로 막고, 모두 갖추면 받는다', async () => {
    const show = await register({ kopisFields: undefined });
    expect(refusal(await requestReview(show.id))).toEqual([422, 'sale-review-images-missing']);
    seedImages(repo, show.id);
    expect(refusal(await requestReview(show.id))).toEqual([422, 'sale-review-producer-missing']);
    await call('PATCH', `/v1/partner/productions/${show.id}`, { ...admin(), 'if-match': '"1"' }, { kopisFields: { producer: '피켓 기획' } });
    expect(refusal(await requestReview(show.id))).toEqual([422, 'sale-review-seatmap-missing']);
    expect((await detailOf(show.id)).saleReview).toBe('DRAFT');
    publishLayout(repo, show.id);
    expect((await requestReview(show.id)).status).toBe(202);
  });
});

describe('승인된 적이 없는 공연·회차 지우기(P-35, docs/planning/03 §2.14 T13)', () => {
  test('WI-24 ① 초안과 심사 중인 공연은 관리자가 지우고, 지운 공연은 목록과 상세에 없다', async () => {
    const draft = await register();
    const submitted = await register();
    seedImages(repo, submitted.id);
    publishLayout(repo, submitted.id);
    expect((await requestReview(submitted.id)).status).toBe(202);
    for (const { id, eventIds } of [draft, submitted]) {
      expect((await removeProduction(id, member())).status).toBe(403);
      expect((await removeProduction(id, identity.partner(OTHER, 'partner_admin'))).status).toBe(404);
      expect((await removeProduction(id)).status).toBe(204);
      expect((await call('GET', `/v1/partner/productions/${id}`, admin())).status).toBe(404);
      expect(repo.events.has(eventIds[0]!)).toBe(false);
      expect((await removeProduction(id)).status).toBe(404);
    }
  });

  test('WI-24 ② 승인된 적이 있으면 공연도 공개된 회차도 409이고 그대로 남는다', async () => {
    const show = await approvedShow();
    expect(refusal(await removeProduction(show.id))).toEqual([409, 'production-approved-not-deletable']);
    expect(refusal(await removeEvent(show.eventIds[0]!))).toEqual([409, 'production-approved-not-deletable']);
    expect((await detailOf(show.id)).events).toHaveLength(1);
  });

  test('WI-24 ③ 승인 전 회차는 실무자도 지우되 하나 남은 회차, 정책 규칙이 가리키는 회차, 상품이 이어진 회차는 남긴다', async () => {
    const show = await register({ events: [round(), round(), round()] });
    const [first, second, third] = show.eventIds as [string, string, string];
    repo.linkedProductEvents.add(second);
    expect(refusal(await removeEvent(second))).toEqual([409, 'production-delete-blocked', 'LINKED_PRODUCTS']);
    expect(refusal(await removeProduction(show.id))).toEqual([409, 'production-delete-blocked', 'LINKED_PRODUCTS']);
    repo.linkedProductEvents.delete(second);
    repo.salePolicies.set(show.id, { rules: [{ version: 1, name: '1회차 규칙', rounds: [first], rule: { then: { limitPerPerson: 1 } } }], pending: undefined } as never);
    expect(refusal(await removeEvent(first))).toEqual([409, 'production-delete-blocked', 'SALE_POLICY']);
    expect((await removeEvent(second, member())).status).toBe(204);
    expect((await removeEvent(third)).status).toBe(204);
    expect(refusal(await removeEvent(first))).toEqual([409, 'production-delete-blocked', 'LAST_ROUND']);
    expect((await detailOf(show.id)).events!.map((e) => e.eventId)).toEqual([first]);
  });

  test('WI-24 ④ 승인된 공연에서는 더한 뒤 승인을 기다리는 회차만 관리자가 지운다', async () => {
    const show = await approvedShow();
    const { eventId } = (await addEvent(show.id)).body as { eventId: string };
    expect(refusal(await removeEvent(eventId, member()))).toEqual([403, 'partner-admin-required']);
    expect((await removeEvent(eventId, identity.partner(OTHER, 'partner_admin'))).status).toBe(404);
    expect((await removeEvent(eventId)).status).toBe(204);
    expect((await detailOf(show.id)).events!.map((e) => e.eventId)).toEqual(show.eventIds);
  });
});
