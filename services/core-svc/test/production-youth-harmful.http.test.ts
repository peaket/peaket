// 청소년 유해 공연은 등록하지 않는다(소유자 결정 2026-12-25, ADR-0584, FR-022). 메모리 저장소로 등록 경로와 관제 상세를 본다.
import 'reflect-metadata';
import { createService } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryCatalogRepository } from '../src/modules/catalog/index.js';
import { FakeIdentity, NOW_MS, quiet } from './support.js';

const TENANT = randomUUID();
const PLACE = randomUUID();
const repo = new MemoryCatalogRepository();
const identity = new FakeIdentity();
let svc: Awaited<ReturnType<typeof createService>>;
beforeAll(async () => {
  repo.places.add(PLACE);
  repo.sellerNames.set(TENANT, '(주)피켓공연');
  svc = await createService({ name: 'core-svc', module: AppModule.register({ memory: true, catalog: repo }), env: { PEAKET_ENV: 'ci' }, clock: { now: () => NOW_MS, monotonicMs: () => performance.now() }, logDestination: quiet(), adminAuthz: identity });
});
afterAll(async () => void (await svc?.close()));

const DAY = 86_400_000;
const at = (ms: number) => new Date(Math.ceil(NOW_MS / DAY) * DAY + ms).toISOString();
/** 회차마다 오픈 시각을 떨어뜨려 오픈 간격 규칙에 걸리지 않게 한다 */
const body = (n: number, extra: Record<string, unknown>) => ({
  title: `공연 ${n}`, genre: '콘서트', placeId: PLACE, artists: [], ...extra,
  events: [{ openAt: at(10 * DAY + n * 3_600_000), startsAt: at(40 * DAY), endsAt: at(40 * DAY + 7_200_000), entryOpensAt: at(40 * DAY - 3_600_000) }],
});
const create = (payload: unknown) =>
  svc.http.inject({ method: 'POST', url: '/v1/partner/productions', headers: { ...identity.partner(TENANT, 'partner_admin'), 'content-type': 'application/json', 'idempotency-key': randomUUID() }, payload: JSON.stringify(payload) });

test('FR-022 청소년 유해 공연이라고 답하면 422이고 아무것도 만들지 않으며, 아니라고 답하면 그 시각이 관제 상세에 보인다. 답이 없으면 비어 있다', async () => {
  const harmful = await create(body(1, { youthHarmful: true }));
  expect(harmful.statusCode, harmful.payload).toBe(422);
  expect(JSON.parse(harmful.payload).type).toMatch(/production-youth-harmful$/);
  expect(repo.productions.size).toBe(0);

  const detailOf = async (extra: Record<string, unknown>, n: number) => {
    const r = await create(body(n, extra));
    expect(r.statusCode, r.payload).toBe(201);
    const { productionId } = JSON.parse(r.payload) as { productionId: string };
    repo.productions.set(productionId, { ...repo.productions.get(productionId)!, saleReview: 'SUBMITTED' });
    return JSON.parse((await svc.http.inject({ method: 'GET', url: `/v1/ops/sale-reviews/${productionId}`, headers: identity.ops('operator') })).payload) as { youthHarmlessDeclaredAt: string | null };
  };
  expect((await detailOf({ youthHarmful: false }, 2)).youthHarmlessDeclaredAt).toBe(new Date(NOW_MS).toISOString());
  expect((await detailOf({}, 3)).youthHarmlessDeclaredAt).toBeNull();
});
