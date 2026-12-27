// 판매 승인 뒤 회차 결제사 지정을 payment에 보내는 시험(F-07-4 남은 T2, payment §2.2, ADR-0062 결정 33).
// 승인 커밋 뒤 PublishSaleConfigs가 회차별 pgPrimary·pgFallback을 한 번에 보내고, 발행이 실패해도 승인 응답은 200이다.
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryCatalogRepository, MemoryPgAssignmentPublisher } from '../src/modules/catalog/index.js';
import { FakeIdentity, NOW_MS, quiet } from './support.js';
import { publishLayout } from './published-layout.js';
import { readyView, RecordingPayoutRegistration } from './payout-registration-double.js';

let svc: Awaited<ReturnType<typeof createService>>;
const repo = new MemoryCatalogRepository();
const identity = new FakeIdentity();
const payout = new RecordingPayoutRegistration();
const publisher = new MemoryPgAssignmentPublisher();
const TENANT = randomUUID();
const PLACE = randomUUID();

beforeAll(async () => {
  repo.places.add(PLACE);
  repo.placeNames.push({ id: PLACE, name: '피켓홀', address: '서울 어딘가 1', aliases: [] });
  repo.promoters.set(TENANT, sellerRow());
  svc = await createService({
    name: 'core-svc',
    module: AppModule.register({
      memory: true,
      catalog: repo,
      payoutRegistration: payout,
      pgDefaults: { primary: 'PORTONE', fallback: 'TOSS' },
      pgAssignmentPublisher: publisher,
    }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW_MS }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
});

beforeEach(() => {
  payout.reset();
  payout.views.set(TENANT, readyView());
  publisher.calls.length = 0;
  publisher.failNext = false;
});

afterAll(async () => {
  await svc?.close();
});

function sellerRow() {
  return {
    promoterId: TENANT,
    legalName: '(주)피켓공연',
    representative: '대표자',
    address: '서울 어딘가 1',
    phone: '02-0000-0000',
    email: 'seller@example.test',
    businessRegNo: '123-45-67890',
    mailOrderReportNo: '2026-서울-0001',
    exemptionBasis: null,
    verifiedAt: null,
    commissionRateBp: 1000,
    pendingContractApprovalId: null,
  };
}

function production(events = 2) {
  const id = randomUUID();
  publishLayout(repo, id);
  repo.productions.set(id, {
    id,
    promoterId: TENANT,
    placeId: PLACE,
    title: '겨울 콘서트',
    genre: '콘서트',
    saleReview: 'SUBMITTED',
    saleApprovedAt: null,
    saleSubmittedAt: new Date(NOW_MS),
    rejectionReason: null,
  });
  const eventIds = Array.from({ length: events }, (_, i) => {
    const eventId = randomUUID();
    repo.events.set(eventId, {
      id: eventId,
      productionId: id,
      venueId: null,
      openAt: new Date(NOW_MS + (i + 1) * 3_600_000),
      startsAt: new Date(NOW_MS + (i + 1) * 86_400_000),
      status: 'SCHEDULED',
    });
    return eventId;
  });
  return { id, eventIds };
}

const ops = () => identity.ops('operator');
const approval = (id: string, body: unknown) =>
  svc.http.inject({ method: 'POST', url: `/v1/ops/sale-reviews/${id}/approvals`, headers: { ...ops(), 'content-type': 'application/json' }, payload: JSON.stringify(body) });

describe('F-07-4 판매 승인 뒤 회차 결제사 지정 발행', () => {
  test('F-07-4-PG-A5 승인 200 뒤 회차별 pgPrimary·pgFallback을 payment에 한 번에 보낸다', async () => {
    const p = production(2);
    const r = await approval(p.id, { scales: p.eventIds.map((eventId) => ({ eventId, scale: 'SMALL' })), placeId: PLACE });
    expect(r.statusCode).toBe(200);
    expect(publisher.calls).toHaveLength(1);
    expect(publisher.calls[0]).toEqual(
      p.eventIds.map((eventId) => ({ eventId, primary: 'PORTONE', fallback: 'TOSS', updatedAtMs: NOW_MS })),
    );
  });

  test('F-07-4-PG-A6 발행이 실패해도 승인은 200이고 사본은 그대로다', async () => {
    const p = production(1);
    publisher.failNext = true;
    const r = await approval(p.id, { scales: p.eventIds.map((eventId) => ({ eventId, scale: 'SMALL' })), placeId: PLACE });
    expect(r.statusCode).toBe(200);
    expect(publisher.calls).toEqual([p.eventIds.map((eventId) => ({ eventId, primary: 'PORTONE', fallback: 'TOSS', updatedAtMs: NOW_MS }))]);
    expect(repo.productions.get(p.id)?.saleReview).toBe('APPROVED');
    expect(repo.events.get(p.eventIds[0]!)?.pgPrimary).toBe('PORTONE');
  });
});
