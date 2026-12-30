// 사업자 확인을 남기고 푸는 관제 HTTP 경로(SCR-065, ADR-0665, J-T54 ①~③⑤). 메모리 저장소로 본다.
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import type { SellerChangeAuditSink } from '../src/modules/catalog/domain/promoter-ports.js';
import { MemoryCatalogRepository } from '../src/modules/catalog/index.js';
import { RecordingPayoutRegistration } from './payout-registration-double.js';
import { seedImages } from './production-images.js';
import { seedProducer } from './producer.js';
import { publishLayout } from './published-layout.js';
import { FakeIdentity, logSinkUnit, NOW_MS } from './support.js';

/** ops 감사 받기의 짝 대역: 늘 받는다. 보내기는 seller-change-audit.http.test.ts가 본다 */
class AcceptingAuditSink implements SellerChangeAuditSink {
  async send(): Promise<void> {}
}

const P = 'https://peaket.example/problems/';
const DAY = 86_400_000;
const identity = new FakeIdentity();
const payout = new RecordingPayoutRegistration();
const SEEN = { businessRegNo: '123-45-67890', legalName: '(주)피켓공연', representative: '김대표' };

let repo: MemoryCatalogRepository;
let logs: ReturnType<typeof logSinkUnit>;
let clock: ReturnType<typeof fakeClock>;
let svc: Awaited<ReturnType<typeof createService>>;

beforeAll(async () => {
  repo = new MemoryCatalogRepository();
  logs = logSinkUnit();
  clock = fakeClock({ now: NOW_MS });
  svc = await createService({
    name: 'core-svc-business-verification',
    module: AppModule.register({ memory: true, catalog: repo, payoutRegistration: payout, sellerChangeAuditSink: new AcceptingAuditSink() }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: logs.stream,
    adminAuthz: identity,
  });
});
afterAll(async () => {
  await svc?.close();
});
beforeEach(() => payout.reset());

const json = (r: { payload: string }) => JSON.parse(r.payload) as Record<string, unknown>;
const call = (method: 'GET' | 'POST', url: string, headers: Record<string, string>, body?: unknown) =>
  svc.http.inject({ method, url, headers: { ...headers, ...(body === undefined ? {} : { 'content-type': 'application/json', 'idempotency-key': randomUUID() }) }, ...(body === undefined ? {} : { payload: JSON.stringify(body) }) });

/** 관제 등록으로 만든 파트너사 하나. 기본은 확인 전이다 */
async function promoterOf({ isVerified = false, headers = identity.ops('operator') } = {}): Promise<string> {
  const business = { businessRegNo: SEEN.businessRegNo, representative: SEEN.representative, address: '서울시 마포구 어딘가 1', phone: '02-0000-0001', email: 'seller@example.test', mailOrderReportNo: '2026-서울-0001', isVerified };
  const r = await call('POST', '/v1/ops/promoters', headers, { legalName: SEEN.legalName, business, commissionRateBp: 1000, guaranteeRateBp: 1000, guaranteeKind: 'DEPOSIT' });
  expect(r.statusCode).toBe(201);
  return json(r).promoterId as string;
}
type OpsRole = Parameters<typeof identity.ops>[0];
const verify = (promoterId: string, seen: unknown = SEEN, headers = identity.ops('operator')) => call('POST', `/v1/ops/promoters/${promoterId}/business-verification`, headers, seen);
const verificationOf = async (promoterId: string) => {
  const { verifiedAt, verifiedBy } = json(await call('GET', `/v1/ops/promoters/${promoterId}`, identity.ops('operator')));
  return { verifiedAt, verifiedBy };
};
const UNVERIFIED = { verifiedAt: null, verifiedBy: null };

/** 파트너가 변경을 요청하고 관제가 결정한다 */
async function changeSeller(promoterId: string, changes: { field: string; newValue: string }[], decision: 'APPLIED' | 'REJECTED' = 'APPLIED') {
  const asked = await call('POST', '/v1/partner/seller-profile/change-requests', identity.partner(promoterId), { changes });
  expect(asked.statusCode, asked.payload).toBe(202);
  const body = { decision, reason: '사업자등록증으로 확인', ...(decision === 'REJECTED' ? { reasonCategory: 'EVIDENCE_MISSING' } : {}) };
  const decided = await call('POST', `/v1/ops/promoters/${promoterId}/seller-profile-change-decisions/${json(asked).requestId as string}`, identity.ops('operator'), body);
  expect(decided.statusCode, decided.payload).toBe(200);
}

describe('J-T54 ① 사업자 확인을 남긴다', () => {
  test('J-T54 ① 확인 전 파트너사를 확인하면 누가 언제 했는지 상세에 남고, 다시 눌러도 처음 기록이다', async () => {
    const promoterId = await promoterOf();
    expect(await verificationOf(promoterId)).toEqual(UNVERIFIED);
    const first = await verify(promoterId);
    expect(first.statusCode).toBe(200);
    expect(first.headers['cache-control']).toBe('no-store');
    const { verifiedBy } = json(first);
    expect(json(first)).toEqual({ promoterId, verifiedAt: new Date(NOW_MS).toISOString(), verifiedBy: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    expect(logs.lines().filter((l) => l.event === 'ops_promoter_business_verified' && l.promoterId === promoterId)).toMatchObject([{ actorAccountId: verifiedBy, actorRole: 'operator' }]);

    clock.advance(60_000);
    // 하이픈을 뺀 번호도 같은 번호다
    const again = await verify(promoterId, { ...SEEN, businessRegNo: '1234567890' }, identity.ops('commander'));
    expect(json(again)).toEqual(json(first));
    expect(await verificationOf(promoterId)).toEqual({ verifiedAt: new Date(NOW_MS).toISOString(), verifiedBy });
    clock.advance(-60_000);
  });

  test('J-T54 ① 등록할 때 확인했다고 표시하면 등록한 사람이 남는다', async () => {
    const promoterId = await promoterOf({ isVerified: true });
    expect(await verificationOf(promoterId)).toEqual({ verifiedAt: new Date(NOW_MS).toISOString(), verifiedBy: expect.stringMatching(/^[0-9a-f-]{36}$/) });
  });
});

describe('J-T54 ② 확인하지 못하는 경우', () => {
  test.each([
    ['번호', { businessRegNo: '123-45-67891' }],
    ['상호', { legalName: '(주)옛이름' }],
    ['대표자', { representative: '박대표' }],
  ])('J-T54 ② 화면에서 본 %s가 저장된 값과 다르면 409이고 확인 전 그대로다', async (_label, over) => {
    const promoterId = await promoterOf();
    const r = await verify(promoterId, { ...SEEN, ...over });
    expect([r.statusCode, json(r).type]).toEqual([409, `${P}business-info-changed`]);
    expect(await verificationOf(promoterId)).toEqual(UNVERIFIED);
  });

  test('J-T54 ② 저장된 값이 비어 있으면 422, 없는 파트너사는 404, 모르는 칸은 400이다', async () => {
    const promoterId = await promoterOf();
    repo.promoters.set(promoterId, { ...repo.promoters.get(promoterId)!, businessRegNo: null });
    const r = await verify(promoterId);
    expect([r.statusCode, json(r).type]).toEqual([422, `${P}business-info-incomplete`]);
    expect((await verify(randomUUID())).statusCode).toBe(404);
    expect((await verify(promoterId, { ...SEEN, verifiedAt: '2026-01-01T00:00:00Z' })).statusCode).toBe(400);
  });

  test.each<OpsRole>(['viewer', 'cs_agent', 'cs_lead'])('J-T54 ② %s는 403이고 확인 전 그대로다 [ASVS v5.0.0-8.2.1]', async (role) => {
    const promoterId = await promoterOf();
    expect((await verify(promoterId, SEEN, identity.ops(role))).statusCode).toBe(403);
    expect(await verificationOf(promoterId)).toEqual(UNVERIFIED);
  });
});

describe('J-T54 ③ 확인한 값이 바뀌면 풀린다', () => {
  test.each([
    ['번호', { field: 'businessRegNo', newValue: '111-22-33333' }],
    ['상호', { field: 'legalName', newValue: '(주)새상호' }],
    ['대표자', { field: 'representative', newValue: '박대표' }],
  ])('J-T54 ③ %s 변경을 승인하면 확인이 풀리고, 새 값으로 다시 확인할 수 있다', async (_label, change) => {
    const promoterId = await promoterOf({ isVerified: true });
    await changeSeller(promoterId, [change]);
    expect(await verificationOf(promoterId)).toEqual(UNVERIFIED);
    expect((await verify(promoterId)).statusCode).toBe(409);
    expect((await verify(promoterId, { ...SEEN, [change.field]: change.newValue })).statusCode).toBe(200);
  });

  test('J-T54 ③ 다른 칸의 변경이나 반려는 확인을 그대로 둔다', async () => {
    const promoterId = await promoterOf({ isVerified: true });
    const before = await verificationOf(promoterId);
    await changeSeller(promoterId, [{ field: 'address', newValue: '서울시 성동구 새 주소 2' }]);
    await changeSeller(promoterId, [{ field: 'legalName', newValue: '(주)새상호' }], 'REJECTED');
    expect(before.verifiedAt).toBe(new Date(NOW_MS).toISOString());
    expect(await verificationOf(promoterId)).toEqual(before);
  });
});

describe('J-T54 ⑤ 판매 승인 요청은 확인한 값을 덮지 않는다', () => {
  /** 승인을 요청할 수 있는 공연 하나 */
  function production(promoterId: string): string {
    const id = randomUUID();
    const placeId = randomUUID();
    repo.places.add(placeId);
    publishLayout(repo, id);
    repo.productions.set(id, { id, promoterId, placeId, title: '별밤', genre: '콘서트', saleReview: 'DRAFT', saleApprovedAt: null, saleSubmittedAt: null, rejectionReason: null });
    seedImages(repo, id);
    seedProducer(repo, id);
    const eventId = randomUUID();
    repo.events.set(eventId, { id: eventId, productionId: id, venueId: null, openAt: new Date(NOW_MS + DAY), startsAt: new Date(NOW_MS + 40 * DAY), status: 'SCHEDULED' });
    return id;
  }
  const requestReview = (promoterId: string, productionId: string, over: Record<string, string>) =>
    call('POST', `/v1/partner/productions/${productionId}/sale-review`, identity.partner(promoterId, 'partner_admin'), {
      seller: { ...SEEN, address: '서울시 마포구 어딘가 1', phone: '02-0000-0001', email: 'seller@example.test', mailOrderReportNo: '2026-서울-0001', ...over },
      payoutAccount: { bankCode: '88', accountNumber: '1002-345-678901', holderName: '홍길동' },
      accessibleSeating: { confirmed: true },
    });

  test('J-T54 ⑤ 번호를 바꿔 요청하면 공연은 심사로 가고, 저장된 번호와 확인은 그대로이며 관제 상세에 변경 요청이 보인다', async () => {
    const promoterId = await promoterOf({ isVerified: true });
    const before = await verificationOf(promoterId);
    const productionId = production(promoterId);
    expect((await requestReview(promoterId, productionId, { businessRegNo: '111-22-33333' })).statusCode).toBe(202);
    expect(repo.productions.get(productionId)?.saleReview).toBe('SUBMITTED');
    expect(payout.registers.map((r) => r.company.businessRegistrationNumber)).toEqual(['1234567890']);
    const detail = json(await call('GET', `/v1/ops/promoters/${promoterId}`, identity.ops('operator')));
    expect(detail).toMatchObject({ ...before, seller: { businessRegNo: '123-45-67890' }, pendingSellerChange: { changes: [{ field: 'businessRegNo', newValue: '111-22-33333' }], identityReviewRequired: true } });
  });

  test('J-T54 ⑤ 내용이 다른 변경 요청이 검토 중이면 409이고 공연도 등록도 그대로다', async () => {
    const promoterId = await promoterOf({ isVerified: true });
    const asked = await call('POST', '/v1/partner/seller-profile/change-requests', identity.partner(promoterId), { changes: [{ field: 'legalName', newValue: '(주)먼저낸상호' }] });
    expect(asked.statusCode).toBe(202);
    const productionId = production(promoterId);
    const r = await requestReview(promoterId, productionId, { legalName: '(주)나중상호' });
    expect([r.statusCode, json(r).type]).toEqual([409, `${P}seller-change-pending`]);
    expect(repo.productions.get(productionId)?.saleReview).toBe('DRAFT');
    expect(payout.registers).toEqual([]);
  });
});
