// 명령 12 → core event.pg_primary·pg_fallback 반영(F-07-4, ADR-0349 결정 5).
// ops-svc만 부르는 내부 경로가 모르는 회차를 404, 모르는 결제사 값을 422로 닫고, 성공하면 정본을 고치고 감사 로그를 남긴다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createService, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryCatalogRepository } from '../src/modules/catalog/index.js';
import { AssignEventPg } from '../src/modules/catalog/application/assign-event-pg.js';
import type { EventPgAssignmentStore } from '../src/modules/catalog/domain/event-pg-assignment.js';
import { FakeIdentity, quiet } from './support.js';

const NOW = Date.parse('2026-12-03T01:00:00.000Z');
const repo = new MemoryCatalogRepository();
const identity = new FakeIdentity();
let svc: Awaited<ReturnType<typeof createService>>;

beforeAll(async () => {
  svc = await createService({
    name: 'core-svc',
    module: AppModule.register({ memory: true, catalog: repo }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
});

afterAll(async () => {
  await svc?.close();
});

const event = () => {
  const eventId = randomUUID();
  const productionId = randomUUID();
  repo.events.set(eventId, { id: eventId, productionId, venueId: null, openAt: new Date(NOW + 3_600_000), startsAt: new Date(NOW + 86_400_000), status: 'SCHEDULED' });
  return { eventId, productionId };
};

const put = (eventId: string, body: unknown) =>
  svc.http.inject({ method: 'PUT', url: `/internal/v1/events/${eventId}/pg-assignment`, headers: { 'content-type': 'application/json' }, payload: JSON.stringify(body) });
const problem = (r: { payload: string }) => JSON.parse(r.payload) as { type: string; status: number; detail?: string };

describe('F-07-4 명령 12 core 회차 결제사 반영(HTTP)', () => {
  test('지정을 바꾸면 event.pg_primary·pg_fallback 정본이 바뀌고, 대체를 빼면 null이 된다', async () => {
    const e = event();
    const r = await put(e.eventId, { primary: 'PORTONE', fallback: 'TOSS', commandId: randomUUID() });
    expect(r.statusCode, r.payload).toBe(200);
    expect(JSON.parse(r.payload)).toEqual({ eventId: e.eventId, primary: 'PORTONE', fallback: 'TOSS' });
    expect(repo.events.get(e.eventId)).toMatchObject({ pgPrimary: 'PORTONE', pgFallback: 'TOSS' });

    const again = await put(e.eventId, { primary: 'TOSS' });
    expect(again.statusCode, again.payload).toBe(200);
    expect(repo.events.get(e.eventId)).toMatchObject({ pgPrimary: 'TOSS' });
    expect(repo.events.get(e.eventId)?.pgFallback).toBeUndefined();
  });

  test('모르는 회차는 404, 모르는 결제사 값과 기본과 같은 대체는 422다', async () => {
    const missing = await put(randomUUID(), { primary: 'TOSS' });
    expect(missing.statusCode).toBe(404);
    expect(problem(missing).type).toMatch(/not-found$/);

    const e = event();
    const unknown = await put(e.eventId, { primary: 'KAKAO' });
    expect(unknown.statusCode).toBe(422);
    // payment-svc 지정 쓰기와 같은 뜻이라 목록의 이름 하나를 쓴다(PRF-192)
    expect(problem(unknown)).toMatchObject({ type: expect.stringMatching(/\/pg-assignment-invalid$/), title: '결제사 지정 입력이 올바르지 않습니다' });
    expect(problem(unknown)).toMatchObject({ detail: 'primary' });

    const same = await put(e.eventId, { primary: 'TOSS', fallback: 'TOSS' });
    expect(same.statusCode).toBe(422);
    expect(problem(same).type).toMatch(/\/pg-assignment-invalid$/);
    expect(problem(same)).toMatchObject({ detail: 'fallback' });
    expect(repo.events.get(e.eventId)?.pgPrimary).toBeUndefined();
  });

  test('모르는 칸이 있으면 400이고 아무것도 바꾸지 않는다', async () => {
    const e = event();
    const r = await put(e.eventId, { primary: 'TOSS', extra: true });
    expect(r.statusCode).toBe(400);
    expect(repo.events.get(e.eventId)?.pgPrimary).toBeUndefined();
  });
});

describe('F-07-4 명령 12 core 회차 결제사 반영 감사 로그', () => {
  test('성공하면 회차·공연·바꾼 값·명령 ID를 남기고 관리 계정 ID는 싣지 않는다', async () => {
    const calls: { o?: Record<string, unknown>; msg?: string }[] = [];
    const store: EventPgAssignmentStore = { assign: async (w) => ({ productionId: 'prod-1', primary: w.primary, fallback: w.fallback ?? null }) };
    const logger = {
      info: (o?: Record<string, unknown>, msg?: string) => void calls.push({ o, msg }),
      warn: () => undefined,
    };
    const useCase = new AssignEventPg(store, fakeClock({ now: NOW }), logger);
    const eventId = randomUUID();
    const commandId = randomUUID();
    await useCase.run({ eventId, primary: 'PORTONE', fallback: 'TOSS', commandId });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.o).toEqual({ event: 'event_pg_assignment_updated', eventId, productionId: 'prod-1', primary: 'PORTONE', fallback: 'TOSS', commandId });
  });
});
