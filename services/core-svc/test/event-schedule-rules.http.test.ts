// 받는 층: 회차 일정 새 규칙(WI-15·WI-16, ADR-0507 결정 1, SCR-021, FR-022).
// 규칙: 지금 < 오픈 < 판매 종료(공연 시작 24시간 전) ≤ 입장 시작 ≤ 공연 시작, 공연 종료 예정 ≥ 공연 시작 + 러닝타임(없으면 종료 > 시작).
// 공연 등록·회차 더하기는 모두 보고, 회차 고치기는 공연 시작·입장 시작·종료 가운데 하나라도 바꿀 때만 새 규칙 둘을 함께 본다.
// 메모리 저장소로 세 경로를 HTTP로 본다. 실제 DB에서 러닝타임을 읽는지는 test-int/registration.int.test.ts의 WI-15·WI-16이 본다.
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryCatalogRepository } from '../src/modules/catalog/index.js';
import { eventBody, FakeIdentity, NOW_MS, productionBody, quiet } from './support.js';

let svc: Awaited<ReturnType<typeof createService>>;
const repo = new MemoryCatalogRepository();
const identity = new FakeIdentity();
const TENANT = randomUUID();
const PLACE = randomUUID();
const INVALID = 'https://peaket.example/problems/event-schedule-invalid';
// eventBody()의 회차: 2026-12-24 10:00Z 시작, 판매 종료는 그 24시간 전이다
const SALE_END = '2026-12-23T10:00:00Z';
const BEFORE_SALE_END = '2026-12-23T09:59:00Z';
const START = '2026-12-24T10:00:00Z';
/** 시작 + 120분과 그 1분 전 */
const END_120 = '2026-12-24T12:00:00Z';
const END_119 = '2026-12-24T11:59:00Z';

beforeAll(async () => {
  repo.sellerNames.set(TENANT, '(주)피켓공연');
  repo.places.add(PLACE);
  svc = await createService({
    name: 'core-svc',
    module: AppModule.register({ memory: true, catalog: repo }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW_MS }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
});
afterAll(async () => {
  await svc?.close();
});

const send = (method: 'POST' | 'PATCH', url: string, body: unknown, headers: Record<string, string>) =>
  svc.http.inject({ method, url, headers: { ...identity.partner(TENANT, 'partner_admin'), 'content-type': 'application/json', ...headers }, payload: JSON.stringify(body) });
const create = (o: Record<string, unknown>) => send('POST', '/v1/partner/productions', productionBody(PLACE, o), { 'idempotency-key': randomUUID() });
const add = (productionId: string, event: Record<string, unknown>) => send('POST', `/v1/partner/productions/${productionId}/events`, eventBody(event), { 'idempotency-key': randomUUID() });
const patchEvent = (eventId: string, body: unknown, version = 1) => send('PATCH', `/v1/partner/events/${eventId}`, body, { 'if-match': `"${version}"` });
const patchProduction = (productionId: string, body: unknown) => send('PATCH', `/v1/partner/productions/${productionId}`, body, { 'if-match': '"1"' });
const json = (r: { payload: string }) => JSON.parse(r.payload) as { type: string; eventIndex?: number; productionId: string; eventIds: string[] };

/** 공연 하나와 회차 하나를 등록 경로로 만든다 */
async function made(event: Record<string, unknown> = {}, runningMinutes?: number): Promise<{ productionId: string; eventId: string }> {
  const r = await create({ ...(runningMinutes !== undefined ? { runningMinutes } : {}), events: [eventBody(event)] });
  expect(r.statusCode, r.payload).toBe(201);
  return { productionId: json(r).productionId, eventId: json(r).eventIds[0]! };
}
const eventCount = (productionId: string) => [...repo.events.values()].filter((e) => e.productionId === productionId).length;
const invalid = (r: { statusCode: number; payload: string }, eventIndex: number, label?: string) => {
  expect(r.statusCode, `${label ?? ''} ${r.payload}`).toBe(422);
  expect(json(r), label).toMatchObject({ type: INVALID, eventIndex });
};

describe('공연 등록의 회차 일정(WI-15)', () => {
  test('WI-15 ⑤ 입장 시작이 판매 종료 시각과 같으면 등록하고 1분 이르면 그 회차 번호로 422이며 공연을 만들지 않는다', async () => {
    expect((await create({ events: [eventBody({ entryOpensAt: SALE_END })] })).statusCode).toBe(201);
    expect((await create({ events: [eventBody({ entryOpensAt: START })] })).statusCode).toBe(201);
    const before = repo.productions.size;
    invalid(await create({ events: [eventBody(), eventBody({ entryOpensAt: BEFORE_SALE_END })] }), 1);
    expect(repo.productions.size).toBe(before);
  });

  test('WI-15 ⑥ 종료 예정이 시작 + 러닝타임과 같으면 등록하고 1분 이르면 422이며, 러닝타임이 없는 공연은 앞처럼 받는다', async () => {
    expect((await create({ runningMinutes: 120, events: [eventBody({ endsAt: END_120 })] })).statusCode).toBe(201);
    const before = repo.productions.size;
    invalid(await create({ runningMinutes: 120, events: [eventBody({ endsAt: END_120 }), eventBody({ endsAt: END_119 })] }), 1);
    expect(repo.productions.size).toBe(before);
    expect((await create({ events: [eventBody({ endsAt: '2026-12-24T10:01:00Z' })] })).statusCode).toBe(201);
    invalid(await create({ events: [eventBody({ endsAt: START })] }), 0);
  });
});

describe('회차 더하기의 회차 일정(WI-15)', () => {
  test('WI-15 ⑦ 입장 시작이 판매 종료 시각과 같으면 더하고 1분 이르면 422이며 회차가 늘지 않는다', async () => {
    const p = await made();
    expect((await add(p.productionId, { entryOpensAt: SALE_END })).statusCode).toBe(201);
    invalid(await add(p.productionId, { entryOpensAt: BEFORE_SALE_END }), 0);
    expect(eventCount(p.productionId)).toBe(2);
  });

  test('WI-15 ⑧ 그 공연에 저장된 러닝타임으로 종료 예정을 보고, 러닝타임이 없는 공연은 앞처럼 받는다', async () => {
    const p = await made({}, 120);
    expect((await add(p.productionId, { endsAt: END_120 })).statusCode).toBe(201);
    invalid(await add(p.productionId, { endsAt: END_119 }), 0);
    expect(eventCount(p.productionId)).toBe(2);
    const none = await made();
    expect((await add(none.productionId, { endsAt: END_119 })).statusCode).toBe(201);
    invalid(await add(none.productionId, { endsAt: START }), 0);
  });

  test('WI-15 ⑨ 등록 정보에서 러닝타임을 고치거나 지웠으면 고친 값으로 본다', async () => {
    const longer = await made({}, 120);
    expect((await patchProduction(longer.productionId, { runningMinutes: 180 })).statusCode).toBe(200);
    invalid(await add(longer.productionId, { endsAt: '2026-12-24T12:59:00Z' }), 0);
    expect((await add(longer.productionId, { endsAt: '2026-12-24T13:00:00Z' })).statusCode).toBe(201);
    const cleared = await made({}, 120);
    expect((await patchProduction(cleared.productionId, { runningMinutes: null })).statusCode).toBe(200);
    expect((await add(cleared.productionId, { endsAt: END_119 })).statusCode).toBe(201);
  });

  test('WI-15 ⑩ 승인 이력이 있는 공연에 더하는 회차도 같은 규칙으로 막고 변경분과 상태를 바꾸지 않는다', async () => {
    const open = { openAt: '2026-12-01T11:00:00Z' };
    const p = await made(open, 120);
    repo.productions.set(p.productionId, { ...repo.productions.get(p.productionId)!, saleReview: 'APPROVED', saleApprovedAt: new Date(NOW_MS - 86_400_000) });
    invalid(await add(p.productionId, { ...open, entryOpensAt: BEFORE_SALE_END }), 0, '입장 시작');
    invalid(await add(p.productionId, { ...open, endsAt: END_119 }), 0, '종료 예정');
    expect(repo.pending.get(p.productionId) ?? []).toEqual([]);
    expect(repo.productions.get(p.productionId)?.saleReview).toBe('APPROVED');
    expect((await add(p.productionId, { ...open, entryOpensAt: SALE_END, endsAt: END_120 })).statusCode).toBe(201);
    expect(repo.pending.get(p.productionId)).toHaveLength(1);
  });
});

describe('회차 고치기의 새 일정 규칙(WI-16)', () => {
  /** 입장 시작이 판매 종료보다 이른 옛 회차. 지금은 등록할 수 없어 저장된 값을 바꿔 만든다 */
  async function oldEntry(event: Record<string, unknown> = {}): Promise<{ productionId: string; eventId: string }> {
    const p = await made(event);
    repo.details.set(p.eventId, { event: { entryOpensAt: new Date('2026-12-20T10:00:00Z') } });
    return p;
  }
  /** 종료 예정이 시작 + 러닝타임보다 이른 옛 회차. 등록한 뒤 러닝타임을 늘린 공연이다 */
  async function oldEnd(): Promise<{ productionId: string; eventId: string }> {
    const p = await made({ endsAt: END_119 });
    expect((await patchProduction(p.productionId, { runningMinutes: 120 })).statusCode).toBe(200);
    return p;
  }
  const versionOf = (eventId: string) => repo.eventVersions.get(eventId) ?? 1;

  test('WI-16 ② 새 규칙을 어기는 옛 회차도 1인 한도·로비·오픈 시각은 고치고, 관련 칸을 같은 값으로 함께 보내도 받는다', async () => {
    const entry = await oldEntry();
    expect((await patchEvent(entry.eventId, { perPersonLimit: 2 }, 1)).statusCode).toBe(200);
    expect((await patchEvent(entry.eventId, { lobbyMinutes: 15 }, 2)).statusCode).toBe(200);
    expect((await patchEvent(entry.eventId, { openAt: '2026-11-21T11:00:00Z' }, 3)).statusCode).toBe(200);
    expect((await patchEvent(entry.eventId, { entryOpensAt: '2026-12-20T10:00:00Z', perPersonLimit: 3 }, 4)).statusCode).toBe(200);
    expect(repo.details.get(entry.eventId)?.event).toMatchObject({ perPersonLimit: 3, lobbyMinutes: 15, entryOpensAt: new Date('2026-12-20T10:00:00Z') });
    const end = await oldEnd();
    expect((await patchEvent(end.eventId, { perPersonLimit: 2 }, 1)).statusCode).toBe(200);
    expect((await patchEvent(end.eventId, { endsAt: END_119, perPersonLimit: 1 }, 2)).statusCode).toBe(200);
  });

  test('WI-16 ③ 입장 시작을 고치면 판매 종료 시각까지만 받고 1분 이르면 422이며 판이 그대로다', async () => {
    const p = await oldEntry();
    invalid(await patchEvent(p.eventId, { entryOpensAt: BEFORE_SALE_END }), 0);
    expect(versionOf(p.eventId)).toBe(1);
    expect((await patchEvent(p.eventId, { entryOpensAt: SALE_END })).statusCode).toBe(200);
    // 입장 시작을 지우면 볼 하한이 없다
    expect((await patchEvent(p.eventId, { entryOpensAt: null }, 2)).statusCode).toBe(200);
  });

  test('WI-16 ④ 종료 예정을 고치면 시작 + 러닝타임까지만 받고 1분 이르면 422이며 판이 그대로다', async () => {
    const enough = await made({}, 120);
    invalid(await patchEvent(enough.eventId, { endsAt: END_119 }), 0, '맞던 회차');
    expect(versionOf(enough.eventId)).toBe(1);
    const old = await oldEnd();
    invalid(await patchEvent(old.eventId, { endsAt: '2026-12-24T11:58:00Z' }), 0, '옛 회차');
    expect((await patchEvent(old.eventId, { endsAt: END_120 })).statusCode).toBe(200);
  });

  test('WI-16 ⑨ 입장 시작이나 종료 예정만 고쳐도 새 규칙 둘을 함께 봐, 그대로 둔 칸이 어긋난 옛 회차는 422이고 함께 고치면 받는다', async () => {
    const end = await oldEnd();
    invalid(await patchEvent(end.eventId, { entryOpensAt: START }), 0, '종료 예정이 짧은 옛 회차의 입장 시작');
    expect(versionOf(end.eventId)).toBe(1);
    expect((await patchEvent(end.eventId, { entryOpensAt: START, endsAt: END_120 })).statusCode).toBe(200);
    const entry = await oldEntry();
    invalid(await patchEvent(entry.eventId, { endsAt: END_120 }), 0, '입장 시작이 이른 옛 회차의 종료 예정');
    expect(versionOf(entry.eventId)).toBe(1);
    expect((await patchEvent(entry.eventId, { endsAt: END_120, entryOpensAt: SALE_END })).statusCode).toBe(200);
  });

  test('WI-16 ⑤ 공연 시작을 늦춰 입장 시작이나 종료 예정이 새 규칙에 어긋나면 422이고 함께 옮기면 받는다', async () => {
    const entry = await made({ entryOpensAt: SALE_END });
    invalid(await patchEvent(entry.eventId, { startsAt: '2026-12-24T10:01:00Z' }), 0, '입장 시작');
    expect((await patchEvent(entry.eventId, { startsAt: '2026-12-24T10:01:00Z', entryOpensAt: '2026-12-23T10:01:00Z' })).statusCode).toBe(200);
    const end = await made({ endsAt: END_120 }, 120);
    invalid(await patchEvent(end.eventId, { startsAt: '2026-12-24T10:01:00Z' }), 0, '종료 예정');
    expect((await patchEvent(end.eventId, { startsAt: '2026-12-24T10:01:00Z', endsAt: '2026-12-24T12:01:00Z' })).statusCode).toBe(200);
  });

  test('WI-16 ⑥ 승인 이력이 있는 공연도 옛 회차의 1인 한도만 변경분에 두고 어긋난 입장 시작은 두지 않는다', async () => {
    // 공개 중인 공연이 되므로 다른 시험의 오픈과 5분 안으로 겹치지 않는 날을 쓴다
    const p = await oldEntry({ openAt: '2026-12-02T11:00:00Z' });
    repo.productions.set(p.productionId, { ...repo.productions.get(p.productionId)!, saleReview: 'APPROVED', saleApprovedAt: new Date(NOW_MS - 86_400_000) });
    expect((await patchEvent(p.eventId, { perPersonLimit: 2 })).statusCode).toBe(200);
    invalid(await patchEvent(p.eventId, { entryOpensAt: BEFORE_SALE_END }, 2), 0);
    expect(repo.eventChanges.get(p.productionId)).toEqual({ [p.eventId]: { perPersonLimit: 2 } });
  });

  test('WI-16 ⑦ 러닝타임이 없는 공연은 종료 예정이 시작보다 늦기만 하면 고친다', async () => {
    const p = await made();
    expect((await patchEvent(p.eventId, { endsAt: '2026-12-24T10:01:00Z' })).statusCode).toBe(200);
    invalid(await patchEvent(p.eventId, { endsAt: START }, 2), 0);
  });
});
