// 재승인 때 판매 중지 표시 풀기 트리거(F-07-4, ADR-0123 결정 5, ADR-0401 결정 2).
// 승인 이력이 없는 첫 승인은 부르지 않고, 승인 이력이 있는 재승인만 재개 때 남은 회차 가운데 아직 오픈 전인 비취소 회차를 보낸다.
// 재개 표시 풀기가 실패해도 승인 응답은 200이고, 같은 경로를 정비 일이 다시 부른다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createService, fakeClock } from '@peaket/platform';
import { afterEach, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryCatalogRepository } from '../src/modules/catalog/index.js';
import type { SaleReopenPort } from '../src/modules/catalog/domain/sale-reopen.js';
import { FakeIdentity, quiet } from './support.js';
import { publishLayout } from './published-layout.js';
import { readyView, RecordingPayoutRegistration } from './payout-registration-double.js';

const NOW_MS = Date.parse('2026-12-03T01:00:00.000Z');
const H = 3_600_000;
const TENANT = randomUUID();
const PLACE = randomUUID();
const P = 'https://peaket.example/problems/';

class RecordingReopen implements SaleReopenPort {
  readonly calls: { productionId: string; eventIds: readonly string[] }[] = [];
  fail = false;
  async reopen(q: { productionId: string; eventIds: readonly string[] }): Promise<void> {
    this.calls.push({ productionId: q.productionId, eventIds: [...q.eventIds] });
    if (this.fail) throw new Error('ops-svc sale reopen 503');
  }
}

const opened: Awaited<ReturnType<typeof createService>>[] = [];
afterEach(async () => {
  for (const svc of opened.splice(0)) await svc.close();
});

async function harness() {
  const repo = new MemoryCatalogRepository();
  repo.places.add(PLACE);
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
  const reopen = new RecordingReopen();
  const identity = new FakeIdentity();
  const svc = await createService({
    name: 'core-svc',
    module: AppModule.register({ memory: true, catalog: repo, payoutRegistration: payout, saleReopen: reopen }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW_MS }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
  opened.push(svc);
  return { repo, reopen, svc, ops: identity.ops('operator') };
}

/** 승인 대기 공연 하나. approved면 승인 이력이 있는 재승인이다 */
function seedProduction(repo: MemoryCatalogRepository, approved: boolean) {
  const id = randomUUID();
  publishLayout(repo, id);
  repo.productions.set(id, {
    id,
    promoterId: TENANT,
    placeId: PLACE,
    title: '겨울 콘서트',
    genre: '콘서트',
    saleReview: 'SUBMITTED',
    saleApprovedAt: approved ? new Date(NOW_MS - 10 * 24 * H) : null,
  });
  const future = randomUUID();
  const past = randomUUID();
  for (const [eventId, openAt] of [
    [future, new Date(NOW_MS + 48 * H)],
    // 첫 승인은 오픈 시각이 지난 회차가 있으면 막힌다(WI-17). 지난 오픈은 승인 이력이 있는 공연에만 둔다
    [past, new Date(approved ? NOW_MS - 2 * H : NOW_MS + 72 * H)],
  ] as const) {
    repo.events.set(eventId, { id: eventId, productionId: id, venueId: null, openAt, startsAt: new Date(openAt.getTime() + 2 * H), status: 'SCHEDULED' });
  }
  // 재승인 공연은 판매 재개 때 두 회차를 다시 열지 못해 남은 목록에 두었다(ADR-0401 결정 2)
  if (approved) repo.productions.set(id, { ...repo.productions.get(id)!, suspensionLeftoverEventIds: [future, past] });
  return { id, future, past };
}

const approve = (h: Awaited<ReturnType<typeof harness>>, productionId: string, eventIds: string[]) =>
  h.svc.http.inject({
    method: 'POST',
    url: `/v1/ops/sale-reviews/${productionId}/approvals`,
    headers: { ...h.ops, 'content-type': 'application/json' },
    payload: JSON.stringify({ scales: eventIds.map((eventId) => ({ eventId, scale: 'SMALL' })), placeId: PLACE }),
  });

describe('F-07-4 재승인 때 판매 중지 표시 풀기 트리거', () => {
  test('첫 승인은 아직 풀 표시가 없으므로 ops를 부르지 않는다', async () => {
    const h = await harness();
    const p = seedProduction(h.repo, false);
    const r = await approve(h, p.id, [p.future, p.past]);
    expect(r.statusCode, r.payload).toBe(200);
    expect(h.reopen.calls).toEqual([]);
  });

  test('재승인은 아직 오픈 전인 비취소 회차만 보내고 과거 오픈 회차는 보내지 않는다', async () => {
    const h = await harness();
    const p = seedProduction(h.repo, true);
    const r = await approve(h, p.id, [p.future, p.past]);
    expect(r.statusCode, r.payload).toBe(200);
    expect(h.reopen.calls).toEqual([{ productionId: p.id, eventIds: [p.future] }]);
  });

  test('R-T23 ④ ⑥ 파트너가 오픈 시각을 미래로 바꿔 재승인받은 남은 회차만 보내고, 오픈 시각이 그대로 지난 회차는 남긴다', async () => {
    const h = await harness();
    const p = seedProduction(h.repo, true);
    const moved = p.past;
    // 오픈 시각이 지난 회차를 파트너가 미래로 고쳐 재승인을 요청했다(pending_revision.eventChanges)
    h.repo.eventChanges.set(p.id, { [moved]: { openAt: new Date(NOW_MS + 24 * H), startsAt: new Date(NOW_MS + 30 * H), endsAt: new Date(NOW_MS + 32 * H) } });
    const r = await approve(h, p.id, [p.future, p.past]);
    expect(r.statusCode, r.payload).toBe(200);
    expect(h.reopen.calls).toEqual([{ productionId: p.id, eventIds: [moved, p.future] }]);
    expect(h.repo.productions.get(p.id)?.suspensionLeftoverEventIds ?? []).toEqual([]);
  });

  test('R-T23 ④ ⑦ 남은 회차가 없는 재승인은 ops를 부르지 않는다', async () => {
    const h = await harness();
    const p = seedProduction(h.repo, true);
    h.repo.productions.set(p.id, { ...h.repo.productions.get(p.id)!, suspensionLeftoverEventIds: [] });
    const r = await approve(h, p.id, [p.future, p.past]);
    expect(r.statusCode, r.payload).toBe(200);
    expect(h.reopen.calls).toEqual([]);
  });

  test('재개 표시 풀기가 실패해도 승인은 200이고 경고로 남는다(정비 재시도)', async () => {
    const h = await harness();
    h.reopen.fail = true;
    const p = seedProduction(h.repo, true);
    const r = await approve(h, p.id, [p.future, p.past]);
    expect(r.statusCode, r.payload).toBe(200);
    expect(JSON.parse(r.payload)).toMatchObject({ applied: true });
    expect(h.reopen.calls).toHaveLength(1);
    expect(r.payload).not.toContain(P);
  });
});
