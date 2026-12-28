// 공연과 첫 좌석맵을 한 번에 등록한다(ADR-0637). 좌석맵을 저장할 수 없으면 공연도 생기지 않는지 받는 층부터 메모리 저장소까지 본다.
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryCatalogRepository, MemoryPublicFileStore } from '../src/modules/catalog/index.js';
import { eventBody, FakeIdentity, NOW_MS, productionBody, quiet, testMedia } from './support.js';

class FlakyFiles extends MemoryPublicFileStore {
  isDown = false;
  override async put(...args: Parameters<MemoryPublicFileStore['put']>): Promise<void> {
    if (this.isDown) throw new Error('저장소가 죽었다');
    return super.put(...args);
  }
}

let svc: Awaited<ReturnType<typeof createService>>;
const repo = new MemoryCatalogRepository();
const files = new FlakyFiles();
const identity = new FakeIdentity();
const TENANT = randomUUID();
const PLACE = randomUUID();

beforeAll(async () => {
  repo.sellerNames.set(TENANT, '(주)피켓공연');
  repo.places.add(PLACE);
  svc = await createService({
    name: 'core-svc',
    module: AppModule.register({ memory: true, catalog: repo, media: testMedia({ publicFiles: files }) }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW_MS }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
});
afterAll(async () => {
  await svc?.close();
});
beforeEach(() => {
  repo.productions.clear();
  repo.events.clear();
  repo.layouts.clear();
  files.files.clear();
  files.isDown = false;
});

/** 실제 공연장 템플릿처럼 각도가 소수인 곡선 구역 하나 */
const seatmap = (o: Record<string, unknown> = {}) => ({
  layoutVersion: 0,
  canvas: { width: 1000, height: 600 },
  stage: [],
  priceTiers: [{ tierId: 'R', name: 'R석', price: 150_000 }],
  sections: [
    {
      sectionId: 's1',
      name: '9구역',
      tierId: 'R',
      shape: { kind: 'ARC_BAND', points: [[0, 0], [400, 0], [400, 400], [0, 400]], arc: { cx: 500, cy: 0, innerRadius: 100, outerRadius: 400, startAngle: 9.8, endAngle: 20.4 } },
      seats: [1, 2].map((n) => ({ seatId: `new-${n}`, row: '1', number: n, x: n * 60, y: 60 })),
    },
  ],
  ...o,
});

const register = (body: Record<string, unknown>, { key = randomUUID(), who = identity.partner(TENANT, 'partner_member') } = {}) =>
  svc.http.inject({ method: 'POST', url: '/v1/partner/productions', headers: { ...who, 'content-type': 'application/json', 'idempotency-key': key }, payload: JSON.stringify(body) });
const problemType = (r: { payload: string }) => (JSON.parse(r.payload) as { type: string }).type.split('/').pop();

describe('ADR-0637 공연과 첫 좌석맵의 등록', () => {
  test('① 함께 보낸 좌석맵을 판 1로 저장하고 회차마다 팬 좌석맵 파일을 쓴다', async () => {
    const who = identity.partner(TENANT, 'partner_member');
    const r = await register(productionBody(PLACE, { events: [eventBody(), eventBody()], seatmap: seatmap() }), { who });
    expect(r.statusCode).toBe(201);
    const { productionId, eventIds } = JSON.parse(r.payload) as { productionId: string; eventIds: string[] };

    const loaded = await svc.http.inject({ method: 'GET', url: `/v1/partner/productions/${productionId}/seatmap`, headers: who });
    expect(loaded.headers.etag).toBe('"1"');
    const layout = JSON.parse(loaded.payload) as { sections: { shape: { arc: { startAngle: number } }; seats: unknown[] }[]; priceTiers: unknown[] };
    expect(layout.sections[0]!.shape.arc.startAngle).toBe(9.8);
    expect(layout.sections[0]!.seats).toHaveLength(2);
    expect(layout.priceTiers).toEqual([{ tierId: 'R', name: 'R석', price: 150_000 }]);
    expect([...files.files.keys()].sort()).toEqual(eventIds.map((id) => `v1/events/${id}/seatmap-layouts/1.json`).sort());
    expect(eventIds.map((id) => repo.events.get(id)?.venueId)).toEqual([expect.any(String), expect.any(String)]);
  });

  test('② 좌석맵이 틀리면 422로 고칠 곳을 알리고 공연을 만들지 않는다', async () => {
    const twice = seatmap();
    twice.sections[0]!.seats[1]!.number = 1;
    const r = await register(productionBody(PLACE, { seatmap: twice }));
    expect(r.statusCode).toBe(422);
    expect(problemType(r)).toBe('seatmap-invalid');
    expect((JSON.parse(r.payload) as { result: { errors: { code: string }[] } }).result.errors.map((e) => e.code)).toContain('DUPLICATE_SEAT');
    expect(repo.productions.size).toBe(0);
    expect(files.files.size).toBe(0);
  });

  test('③ 팬 좌석맵 파일을 쓰지 못하면 503이고 공연을 만들지 않는다. 같은 키로 다시 보내면 등록된다', async () => {
    const [key, who] = [randomUUID(), identity.partner(TENANT)];
    const body = productionBody(PLACE, { seatmap: seatmap() });
    files.isDown = true;
    const failed = await register(body, { key, who });
    expect(failed.statusCode).toBe(503);
    expect(problemType(failed)).toBe('seatmap-publish-unavailable');
    expect(repo.productions.size).toBe(0);

    files.isDown = false;
    expect((await register(body, { key, who })).statusCode).toBe(201);
    expect(repo.productions.size).toBe(1);
  });

  test('④ 공연을 등록할 수 없으면 먼저 쓴 팬 좌석맵 파일을 지운다', async () => {
    const r = await register(productionBody(randomUUID(), { seatmap: seatmap() }));
    expect(r.statusCode).toBe(404);
    expect(files.files.size).toBe(0);
  });

  test('⑤ 같은 요청을 다시 보내면 처음 공연을 돌려주고 파일을 더 남기지 않는다', async () => {
    const [key, who] = [randomUUID(), identity.partner(TENANT)];
    const body = productionBody(PLACE, { seatmap: seatmap() });
    const first = JSON.parse((await register(body, { key, who })).payload) as { productionId: string };
    const again = JSON.parse((await register(body, { key, who })).payload) as { productionId: string };
    expect(again.productionId).toBe(first.productionId);
    expect(repo.productions.size).toBe(1);
    expect(files.files.size).toBe(1);
  });

  test('⑥ 공개되지 않은 틀을 적었으면 422이고 공연을 만들지 않는다', async () => {
    const r = await register(productionBody(PLACE, { seatmap: seatmap({ templateVenueId: randomUUID() }) }));
    expect(r.statusCode).toBe(422);
    expect(repo.productions.size).toBe(0);
    expect(files.files.size).toBe(0);
  });

  test('⑦ 좌석맵을 보내지 않으면 좌석맵 없이 등록한다', async () => {
    const r = await register(productionBody(PLACE));
    expect(r.statusCode).toBe(201);
    expect(repo.layouts.size).toBe(0);
  });
});
