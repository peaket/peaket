// payment-svc 회차 결제사 지정 내부 HTTP(F-07-4 남은 T2, payment §2.2 '회차별 지정', ADR-0349 결정 5).
// 200 UPSERT, 내부 토큰 없음 401, 미래 시각(지금 + 5분 초과) 422, 같은 값 재호출 멱등을 본다.
// 쓰임새 AssignEventPg는 진짜이고, event_pg_config 표 쓰기(EventPgAssignmentStore)만 포트 짝 가짜다.
import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { createService, fakeClock, INTERNAL_TOKEN, INTERNAL_TOKEN_REQUIRED } from '@peaket/platform';
import { Writable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { AssignEventPg } from '../src/modules/payment/application/assign-event-pg.js';
import type { EventPgAssignmentStore, EventPgAssignmentWrite } from '../src/modules/payment/domain/ports.js';
import { ASSIGN_EVENT_PG, InternalPgAssignmentsController, InternalPgAssignmentsTokenGuard } from '../src/modules/payment/inbound/internal-pg-assignments.controller.js';

const TOKEN = 'internal-pg-assign';
const NOW = Date.parse('2026-12-03T00:00:00.000Z');
const EVENT = '0195f3a0-0000-7000-8000-0000000b3611';
const OTHER = '0195f3a0-0000-7000-8000-0000000b3612';

/** event_pg_config 짝 가짜: 지정 시각이 더 늦을 때만 쓴다(조건부 UPSERT와 같은 규칙) */
class FakeAssignmentStore implements EventPgAssignmentStore {
  readonly rows = new Map<string, { primary: string; fallback?: string; updatedAtMs: number }>();
  async assignEvent(w: EventPgAssignmentWrite): Promise<boolean> {
    const prev = this.rows.get(w.eventId);
    if (prev !== undefined && prev.updatedAtMs >= w.updatedAtMs) return false;
    this.rows.set(w.eventId, { primary: w.primary, ...(w.fallback !== undefined ? { fallback: w.fallback } : {}), updatedAtMs: w.updatedAtMs });
    return true;
  }
}

const quiet = () => new Writable({ write: (_c, _e, cb) => cb() });

let svc: Awaited<ReturnType<typeof createService>>;
const store = new FakeAssignmentStore();

beforeAll(async () => {
  vi.stubEnv('PEAKET_INTERNAL_TOKEN', TOKEN);
  const clock = fakeClock({ now: NOW });
  const assign = new AssignEventPg({ store, clock });
  @Module({
    controllers: [InternalPgAssignmentsController],
    providers: [
      { provide: ASSIGN_EVENT_PG, useValue: assign },
      { provide: INTERNAL_TOKEN, useValue: TOKEN },
      { provide: INTERNAL_TOKEN_REQUIRED, useValue: true },
      InternalPgAssignmentsTokenGuard,
    ],
  })
  class TestModule {}
  svc = await createService({
    name: 'payment-svc',
    module: TestModule,
    env: { PEAKET_ENV: 'ci', PEAKET_INTERNAL_TOKEN: TOKEN, PEAKET_LOG_PSEUDONYM_KEY: Buffer.alloc(32, 7).toString('base64') },
    clock,
    logDestination: quiet(),
    adminAuthz: { getAdminAuthz: async () => ({ valid: false, role: '' }) },
  });
});

afterAll(async () => {
  await svc?.close();
  vi.unstubAllEnvs();
});

const post = (body: unknown, token: string | undefined = TOKEN) =>
  svc.http.inject({
    method: 'POST',
    url: '/internal/v1/events/pg-assignments',
    headers: { 'content-type': 'application/json', ...(token !== undefined ? { 'x-peaket-internal-token': token } : {}) },
    payload: JSON.stringify(body),
  });
const json = (r: { payload: string }) => JSON.parse(r.payload) as Record<string, unknown>;

describe('F-07-4 payment 회차 결제사 지정 내부 HTTP', () => {
  test('F-07-4-PG-A1 200 UPSERT: 단건과 묶음을 받고 결과를 돌려준다', async () => {
    const single = await post({ eventId: EVENT, primary: 'PORTONE', fallback: 'TOSS', updatedAtMs: NOW });
    expect(single.statusCode).toBe(200);
    expect(json(single)).toEqual({ results: [{ eventId: EVENT, written: true }] });
    expect(store.rows.get(EVENT)).toEqual({ primary: 'PORTONE', fallback: 'TOSS', updatedAtMs: NOW });

    const batch = await post({ assignments: [{ eventId: OTHER, primary: 'TOSS', updatedAtMs: NOW + 1 }] });
    expect(batch.statusCode).toBe(200);
    expect(json(batch)).toEqual({ results: [{ eventId: OTHER, written: true }] });
    expect(store.rows.get(OTHER)).toEqual({ primary: 'TOSS', updatedAtMs: NOW + 1 });
  });

  test('F-07-4-PG-A2 내부 토큰이 없거나 틀리면 401이고 표를 바꾸지 않는다', async () => {
    // ci는 내부 토큰이 선택(플랫폼 기본)이라 HTTP에서 없는 토큰은 열린다. 운영과 같은 required=true 가드는 직접 본다.
    const guard = new InternalPgAssignmentsTokenGuard(TOKEN, true);
    expect(() => guard.canActivate({ switchToHttp: () => ({ getRequest: () => ({ headers: {} }) }) } as never)).toThrow();
    expect((await post({ eventId: EVENT, primary: 'TOSS', updatedAtMs: NOW + 2 }, 'wrong')).statusCode).toBe(401);
    expect(store.rows.get(EVENT)?.primary).toBe('PORTONE');
  });

  test('F-07-4-PG-A3 지금 + 5분을 넘는 지정 시각은 422이고 표를 바꾸지 않는다', async () => {
    const future = await post({ eventId: EVENT, primary: 'TOSS', updatedAtMs: NOW + 5 * 60_000 + 1 });
    expect(future.statusCode).toBe(422);
    expect(String((json(future).type as string | undefined) ?? '')).toContain('pg-assignment-invalid');
    expect(store.rows.get(EVENT)?.primary).toBe('PORTONE');

    // 정확히 지금 + 5분은 받는다(경계 포함)
    expect((await post({ eventId: EVENT, primary: 'TOSS', updatedAtMs: NOW + 5 * 60_000 })).statusCode).toBe(200);
  });

  test('F-07-4-PG-A4 같은 값·같거나 오래된 시각 재호출은 멱등이다', async () => {
    const r1 = await post({ eventId: OTHER, primary: 'PORTONE', updatedAtMs: NOW + 1_000 });
    expect(r1.statusCode).toBe(200);
    expect(json(r1)).toEqual({ results: [{ eventId: OTHER, written: true }] });
    const r2 = await post({ eventId: OTHER, primary: 'PORTONE', updatedAtMs: NOW + 1_000 });
    expect(r2.statusCode).toBe(200);
    expect(json(r2)).toEqual({ results: [{ eventId: OTHER, written: false }] });
    expect(store.rows.get(OTHER)).toEqual({ primary: 'PORTONE', updatedAtMs: NOW + 1_000 });
  });
});
