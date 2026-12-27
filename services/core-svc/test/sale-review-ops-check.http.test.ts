// 판매 승인 때 운영자의 휠체어석 확인(LCH-090 ㉤, FR-023, data.md production.accessible_seating_check, d5 §7.9 '표시 사항', ADR-0401 결정 1).
// 승인 본문 accessibleSeatingCheck는 운영자가 표시 사항(휠체어석 줄)을 확인했는지다. 판매 승인 요청 때 저장한
// 파트너 확인·서버가 다시 센 수를 덮지 않고 opsChecked로 합친다. 본문에 없으면 저장 값을 그대로 둔다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createService, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryCatalogRepository } from '../src/modules/catalog/index.js';
import { FakeIdentity, NOW_MS, quiet } from './support.js';
import { publishLayout } from './published-layout.js';
import { readyView, RecordingPayoutRegistration } from './payout-registration-double.js';

const H = 3_600_000;
const TENANT = randomUUID();
const PLACE = randomUUID();
const repo = new MemoryCatalogRepository();
const identity = new FakeIdentity();
let svc: Awaited<ReturnType<typeof createService>>;

/** 판매 승인 요청 때 서버가 저장한 값(좌석 250석·휠체어 2석·기준 3석·위치 확인 1석·온라인 1석) */
const requested = {
  confirmed: true,
  shortfallReason: 'RELAXED_STANDARD' as const,
  totalSeats: 250,
  wheelchairSeats: 2,
  requiredSeats: 3,
  locationCheckSeats: 1,
  onlineWheelchairSeats: 1,
};

beforeAll(async () => {
  repo.places.add(PLACE);
  repo.placeNames.push({ id: PLACE, name: '피켓홀', address: '서울 어딘가 1', aliases: [] });
  repo.promoters.set(TENANT, {
    promoterId: TENANT,
    legalName: '(주)피켓공연',
    representative: '대표자',
    address: '서울',
    phone: '02-0000-0000',
    email: 'seller@example.test',
    businessRegNo: '123-45-67890',
    mailOrderReportNo: '2026-서울-0001',
    exemptionBasis: null,
    verifiedAt: null,
    commissionRateBp: 1000,
    pendingContractApprovalId: null,
  });
  const payout = new RecordingPayoutRegistration();
  payout.views.set(TENANT, readyView());
  svc = await createService({
    name: 'core-svc',
    module: AppModule.register({ memory: true, catalog: repo, payoutRegistration: payout }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW_MS }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
});

afterAll(async () => {
  await svc?.close();
});

/** 판매 승인 요청을 마친(SUBMITTED) 공연 하나와 회차 하나 */
function submitted() {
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
    saleSubmittedAt: new Date(NOW_MS - H),
    accessibleSeatingCheck: true,
    accessibleSeating: { ...requested },
  });
  const eventId = randomUUID();
  repo.events.set(eventId, { id: eventId, productionId: id, venueId: null, openAt: new Date(NOW_MS + 48 * H), startsAt: new Date(NOW_MS + 50 * H), status: 'SCHEDULED' });
  return { id, eventId };
}

const approve = (productionId: string, eventId: string, extra: Record<string, unknown>) =>
  svc.http.inject({
    method: 'POST',
    url: `/v1/ops/sale-reviews/${productionId}/approvals`,
    headers: { ...identity.ops('operator'), 'content-type': 'application/json' },
    payload: JSON.stringify({ scales: [{ eventId, scale: 'SMALL' }], placeId: PLACE, ...extra }),
  });

const detail = async (productionId: string) => {
  const d = await svc.http.inject({ method: 'GET', url: `/v1/ops/sale-reviews/${productionId}`, headers: identity.ops('operator') });
  expect(d.statusCode, d.payload).toBe(200);
  return JSON.parse(d.payload) as { accessibleSeatingCheck: boolean | null; accessibleSeating: Record<string, unknown> | null };
};

describe('LCH-090 ㉤ 판매 승인 때 운영자의 휠체어석 확인', () => {
  test('LCH-090 ㉤ ① 승인 본문의 확인은 opsChecked로 합치고 파트너 확인·서버가 다시 센 수는 그대로 둔다', async () => {
    const p = submitted();
    const r = await approve(p.id, p.eventId, { accessibleSeatingCheck: true });
    expect(r.statusCode, r.payload).toBe(200);
    const out = await detail(p.id);
    expect(out.accessibleSeating).toEqual({ ...requested, opsChecked: true });
    // 호환 boolean은 파트너 확인이다(운영자 확인으로 바뀌지 않는다)
    expect(out.accessibleSeatingCheck).toBe(true);
  });

  test('LCH-090 ㉤ ② 승인 본문에 확인이 없으면 저장 값을 그대로 두고 opsChecked는 null이다', async () => {
    const p = submitted();
    const r = await approve(p.id, p.eventId, {});
    expect(r.statusCode, r.payload).toBe(200);
    const out = await detail(p.id);
    expect(out.accessibleSeating).toEqual({ ...requested, opsChecked: null });
  });

  test('LCH-090 ㉤ ③ 운영자가 확인하지 않았다고 보내도 파트너 확인은 지우지 않고 opsChecked만 false다', async () => {
    const p = submitted();
    const r = await approve(p.id, p.eventId, { accessibleSeatingCheck: false });
    expect(r.statusCode, r.payload).toBe(200);
    const out = await detail(p.id);
    expect(out.accessibleSeating).toMatchObject({ confirmed: true, wheelchairSeats: 2, opsChecked: false });
    expect(out.accessibleSeatingCheck).toBe(true);
  });
});
