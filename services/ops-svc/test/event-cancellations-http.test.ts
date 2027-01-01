// /v1/ops/event-cancellations HTTP(메모리 조립, BAT-420 GAT-110 Q·W·H). 판매 중지는 실제 /v1/ops/commands SALE_STOP으로 걸고,
// 판매 중지 확인·판정 대기 건·판매 재개 막기는 AppModule의 메모리 기본 조립을 쓴다(구현 담당이 잇는다).
// 시험 담당이 구현 전에 썼다(ADR-0270).
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createService, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { UnavailableAdminIdentity } from '../src/modules/admin-accounts/index.js';
import type { Command, CommandExecutor } from '../src/modules/commands/index.js';
import type { EventOwnerLookup, EventRefundReader, EventRefundStarter, EventSaleStopper } from '../src/modules/event-cancellations/index.js';
import { DRY_RUN, JOB, NOW, TENANT, fakeReauth, okHolds, tokenFor } from './event-cancellation-fixtures.js';
import { FakeIdentity, quiet } from './support.js';

const identity = new FakeIdentity();
const executed: Array<{ type: Command['type']; commandId: string }> = [];
const executor: CommandExecutor = {
  execute: async (c) => {
    executed.push({ type: c.type, commandId: c.commandId });
    return { status: 'SUCCEEDED' };
  },
};
const started: string[] = [];
const stopped: string[] = [];
const behaviour = { jobFails: false, jobMissing: false, accountPending: undefined as number | undefined, onsaleDeferral: undefined as { since: string; until: string } | undefined };
const refunds: EventRefundStarter = {
  start: async (i) => (started.push(i.requestId), { jobId: i.requestId, state: 'RUNNING' }),
  pause: async (i) => ({ jobId: i.requestId, state: 'PAUSED' }),
  resume: async (i) => ({ jobId: i.requestId, state: 'RUNNING' }),
};
const reader: EventRefundReader = {
  preview: async () => DRY_RUN,
  job: async () => {
    if (behaviour.jobFails) throw new Error('job down');
    if (behaviour.jobMissing) return undefined;
    // BAT-420-rest 리뷰 반영 RV-05(시험 담당 l3-b420-test): purchase 진행 답의 계좌 대기 수를 읽은 값(어댑터가 accountPending으로 싣는다)
    const answer = behaviour.accountPending === undefined ? JOB : { ...JOB, accountPending: behaviour.accountPending };
    // R-T53 ⑫(F-07-15-defer): 어댑터가 GetEventRefundJob의 미룸 두 칸을 옮긴 값. 기준 트리 포트 타입에는 아직 칸이 없어 펼쳐 붙인다
    const deferral = behaviour.onsaleDeferral === undefined ? {} : { onsaleDeferral: behaviour.onsaleDeferral };
    return { ...answer, ...deferral };
  },
};
const stopper: EventSaleStopper = { stop: async (q) => void stopped.push(q.requestId) };
let svc: Awaited<ReturnType<typeof createService>>;

beforeAll(async () => {
  svc = await createService({
    name: 'ops-svc',
    module: AppModule.register({ memory: true, executor, adminAccounts: { identity: new UnavailableAdminIdentity(), reauth: fakeReauth() }, eventCancellations: { refunds, reauth: fakeReauth(), reader, stopper, holds: okHolds() } }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
});
afterAll(async () => {
  await svc?.close();
});

type Headers = Record<string, string>;
/** 운영 명령 접수(POST /v1/ops/commands)는 Idempotency-Key가 필요하다(ADR-0340 결정 7). 시험이 키를 주지 않았으면 새로 붙인다 */
const post = (url: string, headers: Headers, body: unknown) =>
  svc.http.inject({
    method: 'POST',
    url,
    headers: { ...(url === '/v1/ops/commands' && headers['idempotency-key'] === undefined ? { 'idempotency-key': randomUUID() } : {}), ...headers, 'content-type': 'application/json' },
    payload: JSON.stringify(body),
  });
const get = (url: string, headers: Headers) => svc.http.inject({ method: 'GET', url, headers });
const json = (r: { payload: string }) => JSON.parse(r.payload) as Record<string, unknown>;
const withReauth = (who: Headers, key: string = randomUUID()): Headers => ({ ...who, 'idempotency-key': key, 'x-reauth-token': tokenFor(who['x-user-id']!) });
/** 위험 명령(2인 승인·멈추는 쪽)은 act=OPS_COMMAND 토큰을 함께 보낸다(BAT-045 BOT-140) */
const withCommandReauth = (who: Headers): Headers => ({ ...who, 'x-reauth-token': tokenFor(who['x-user-id']!, { act: 'OPS_COMMAND' }) });

/** 실제 운영 명령 SALE_STOP(2인 승인)으로 판매를 멈춘다 */
async function suspend(eventId: string): Promise<void> {
  const created = await post('/v1/ops/commands', withCommandReauth(identity.ops('commander')), { type: 'SALE_STOP', reason: '판매 중지', params: { eventId, reasonCode: 'LEGAL_REQUEST' } });
  expect(created.statusCode).toBe(201);
  const approved = await post(`/v1/ops/commands/${json(created).commandId as string}/approvals`, withCommandReauth(identity.ops('commander')), {});
  expect(json(approved).state).toBe('SUCCEEDED');
}

/** 판매 중지 → commander 요청 → 판정 → operator 확정 */
async function running(eventId: string, commander: Headers = identity.ops('commander')): Promise<string> {
  await suspend(eventId);
  const r = await post('/v1/ops/event-cancellations', withReauth(commander), { eventId, reason: '공연 취소' });
  expect(r.statusCode).toBe(201);
  const requestId = json(r).requestId as string;
  const j = await post(`/v1/ops/event-cancellations/${requestId}/judgement`, commander, { fault: 'ORGANIZER', reason: '주최 측 귀책', fanNoticeReason: '공연이 취소되었습니다' });
  expect(json(j).status).toBe('PENDING_APPROVAL');
  const a = await post(`/v1/ops/event-cancellations/${requestId}/approvals`, withReauth(identity.ops('operator')), {});
  expect(json(a).status).toBe('RUNNING');
  return requestId;
}

describe('/v1/ops/event-cancellations/{requestId}/final-rejections', () => {
  test('R-T58 ⑩ 총괄 책임자만 재인증하고 끝낼 수 있다. 사유가 비었거나 1,000자를 넘으면 400이다(HTTP)', async () => {
    const eventId = randomUUID();
    await suspend(eventId);
    const commander = identity.ops('commander');
    const requestId = json(await post('/v1/ops/event-cancellations', withReauth(commander), { eventId, reason: '공연 취소' })).requestId as string;
    await post(`/v1/ops/event-cancellations/${requestId}/judgement`, commander, { fault: 'ORGANIZER', reason: '주최 측 귀책', fanNoticeReason: '공연이 취소되었습니다' });
    const send = (who: Headers, body: unknown) => post(`/v1/ops/event-cancellations/${requestId}/final-rejections`, who, body);
    expect((await send(withReauth(identity.ops('operator')), { reason: '유지' })).statusCode).toBe(403);
    expect(json(await send(commander, { reason: '유지' })).type).toMatch(/reauth-required$/);
    for (const reason of ['  ', '가'.repeat(1_001)]) expect((await send(withReauth(commander), { reason })).statusCode).toBe(400);
    behaviour.jobMissing = true;
    const done = await send(withReauth(commander), { reason: '대관 계약이 유지됩니다' });
    behaviour.jobMissing = false;
    expect([done.statusCode, json(done).status, json(done).rejectionReason]).toEqual([200, 'REJECTED', '대관 계약이 유지됩니다']);
  });
});

describe('/v1/ops/event-cancellations [BAT-420 GAT-110]', () => {
  test('GAT-110 Q4 [ASVS v5.0.0-8.2.1] commander 요청은 연기를 받지 않고 operator는 403이다(HTTP)', async () => {
    const eventId = randomUUID();
    await suspend(eventId);
    const operator = identity.ops('operator');
    expect((await post('/v1/ops/event-cancellations', withReauth(operator), { eventId, reason: '공연 취소' })).statusCode).toBe(403);
    expect((await post('/v1/ops/event-cancellations', withReauth(identity.ops('commander')), { eventId, kind: 'POSTPONE', reason: '연기' })).statusCode).toBe(400);
  });

  test('GAT-110 Q2 commander 요청에 Idempotency-Key가 없으면 400 idempotency-key-invalid다(HTTP)', async () => {
    const eventId = randomUUID();
    await suspend(eventId);
    const commander = identity.ops('commander');
    const r = await post('/v1/ops/event-cancellations', { ...commander, 'x-reauth-token': tokenFor(commander['x-user-id']!) }, { eventId, reason: '공연 취소' });
    expect(r.statusCode).toBe(400);
    expect(json(r).type).toMatch(/idempotency-key-invalid$/);
  });

  test('GAT-110 Q1 commander 요청에 재인증 토큰이 없으면 403 reauth-required다(HTTP)', async () => {
    const eventId = randomUUID();
    await suspend(eventId);
    const r = await post('/v1/ops/event-cancellations', { ...identity.ops('commander'), 'idempotency-key': randomUUID() }, { eventId, reason: '공연 취소' });
    expect(r.statusCode).toBe(403);
    expect(json(r).type).toMatch(/reauth-required$/);
  });

  test('R-T23 ⑤ 판매 중지가 아닌 회차의 commander 요청은 409 sale-not-suspended다(HTTP, 명령 기록으로 확인)', async () => {
    const r = await post('/v1/ops/event-cancellations', withReauth(identity.ops('commander')), { eventId: randomUUID(), reason: '공연 취소' });
    expect(r.statusCode).toBe(409);
    expect(json(r).type).toMatch(/sale-not-suspended$/);
  });

  test('R-T23 ⑥ 판매 중지된 회차의 commander 요청은 201 REQUESTED이고 판정·확정으로 일괄 환불이 시작된다(HTTP)', async () => {
    const eventId = randomUUID();
    const requestId = await running(eventId);
    expect(started).toContain(requestId);
    expect(stopped).toContain(requestId);
  });

  test('GAT-110 Q2 같은 Idempotency-Key·같은 본문은 같은 요청 ID를, 다른 본문은 422 idempotency-key-reused를 준다(HTTP)', async () => {
    const eventId = randomUUID();
    await suspend(eventId);
    const commander = identity.ops('commander');
    const key = randomUUID();
    const a = await post('/v1/ops/event-cancellations', withReauth(commander, key), { eventId, reason: '공연 취소' });
    const b = await post('/v1/ops/event-cancellations', withReauth(commander, key), { eventId, reason: '공연 취소' });
    expect(a.statusCode).toBe(201);
    expect(b.statusCode).toBe(201);
    expect(json(b).requestId).toBe(json(a).requestId);
    const c = await post('/v1/ops/event-cancellations', withReauth(commander, key), { eventId, reason: '다른 사유' });
    expect(c.statusCode).toBe(422);
    expect(json(c).type).toMatch(/idempotency-key-reused$/);
    const listed = await get(`/v1/ops/event-cancellations?eventId=${eventId}`, commander);
    expect((json(listed).items as unknown[]).length).toBe(1);
  });

  test('GAT-110 Q3 진행 중 요청이 있으면 409 event-cancellation-active이고 확장 칸 requestId에 기존 요청 ID를 싣는다(HTTP)', async () => {
    const eventId = randomUUID();
    await suspend(eventId);
    const first = await post('/v1/ops/event-cancellations', withReauth(identity.ops('commander')), { eventId, reason: '공연 취소' });
    const second = await post('/v1/ops/event-cancellations', withReauth(identity.ops('commander')), { eventId, reason: '다시' });
    expect(second.statusCode).toBe(409);
    expect(json(second)).toMatchObject({ type: expect.stringMatching(/event-cancellation-active$/), requestId: json(first).requestId });
  });

  test('R-T37 ③ 판정 전 요청을 operator가 반려하면 403 rejection-not-allowed다(HTTP)', async () => {
    const eventId = randomUUID();
    await suspend(eventId);
    const r = await post('/v1/ops/event-cancellations', withReauth(identity.ops('commander')), { eventId, reason: '공연 취소' });
    const rejected = await post(`/v1/ops/event-cancellations/${json(r).requestId as string}/rejections`, identity.ops('operator'), { reason: '근거 없음' });
    expect(rejected.statusCode).toBe(403);
    expect(json(rejected).type).toMatch(/rejection-not-allowed$/);
  });

  test('GAT-110 W1 상세는 dryRun과 결제사별 진행률을 싣고 읽기 실패면 상태만 실으며 목록은 둘 다 싣지 않는다(HTTP)', async () => {
    const eventId = randomUUID();
    const operator = identity.ops('operator');
    const requestId = await running(eventId);
    const detail = await get(`/v1/ops/event-cancellations/${requestId}`, operator);
    expect(detail.statusCode).toBe(200);
    expect(detail.headers['cache-control']).toBe('no-store');
    const body = json(detail);
    expect(body.dryRun).toEqual(DRY_RUN);
    expect(body.progress).toMatchObject({ state: 'RUNNING', total: 30, done: 8, failed: 5 });
    expect((body.progress as { perPg: unknown[] }).perPg).toEqual([
      expect.objectContaining({ pg: 'TOSS', state: 'RUNNING', done: 5, failed: 1, unknown: 2 }),
      expect.objectContaining({ pg: 'PORTONE', state: 'PAUSED', pauseReason: 'MANUAL', done: 3, failed: 4, unknown: 6 }),
    ]);
    behaviour.jobFails = true;
    try {
      const failed = await get(`/v1/ops/event-cancellations/${requestId}`, operator);
      expect(failed.statusCode).toBe(200);
      expect(json(failed).progress).toEqual({ state: 'RUNNING' });
    } finally {
      behaviour.jobFails = false;
    }
    for (const twice of [`eventId=${eventId}&eventId=${eventId}`, 'status=REQUESTED&status=RUNNING', 'limit=1&limit=2']) {
      // 하나만 받는 조건이 두 번 오면 거르지 않은 목록을 주지 않고 거절한다(ASVS v5.0.0-15.3.7)
      expect((await get(`/v1/ops/event-cancellations?${twice}`, operator)).statusCode, twice).toBe(400);
    }
    const list = await get(`/v1/ops/event-cancellations?eventId=${eventId}`, operator);
    const item = (json(list).items as Array<Record<string, unknown>>)[0]!;
    expect(item).not.toHaveProperty('dryRun');
    expect((item.progress as Record<string, unknown> | undefined)?.perPg).toBeUndefined();
  });

  test('R-T37 ⑤ 회차 취소가 확정된 회차의 판매 재개 명령은 만들 때 409 event-cancelled이고 확정 전에 만든 재개는 실행 때 FAILED다(HTTP)', async () => {
    const eventId = randomUUID();
    await suspend(eventId);
    const early = await post('/v1/ops/commands', withCommandReauth(identity.ops('commander')), { type: 'SALE_RESUME', reason: '판매 재개 준비', params: { eventId } });
    expect(early.statusCode).toBe(201);
    expect(json(early).state).toBe('PENDING_APPROVAL');
    const commander = identity.ops('commander');
    const r = await post('/v1/ops/event-cancellations', withReauth(commander), { eventId, reason: '공연 취소' });
    const requestId = json(r).requestId as string;
    await post(`/v1/ops/event-cancellations/${requestId}/judgement`, commander, { fault: 'ORGANIZER', reason: '주최 측 귀책', fanNoticeReason: '공연이 취소되었습니다' });
    expect(json(await post(`/v1/ops/event-cancellations/${requestId}/approvals`, withReauth(identity.ops('operator')), {})).status).toBe('RUNNING');

    const late = await post('/v1/ops/commands', withCommandReauth(identity.ops('commander')), { type: 'SALE_RESUME', reason: '판매 재개', params: { eventId } });
    expect(late.statusCode).toBe(409);
    expect(json(late).type).toMatch(/event-cancelled$/);

    const approved = await post(`/v1/ops/commands/${json(early).commandId as string}/approvals`, withCommandReauth(identity.ops('commander')), {});
    expect(approved.statusCode).toBe(200);
    expect(json(approved)).toMatchObject({ state: 'FAILED', lastError: 'event-cancelled' });
    expect(executed.filter((x) => x.type === 'SALE_RESUME')).toEqual([]);
    // 판매 중지는 막지 않는다
    expect((await post('/v1/ops/commands', withCommandReauth(identity.ops('commander')), { type: 'SALE_STOP', reason: '판매 중지 다시', params: { eventId, reasonCode: 'OTHER' } })).statusCode).toBe(201);
  });

  // BAT-420-rest 리뷰 반영 RV-05 재현(시험 담당 l3-b420-test, 2026-11-19): 정본 payment §6 '계좌 대기' 끝·transfer-refund §11 R-T40 ⑤
  test('R-T40 ⑤ 관제 상세 GET /v1/ops/event-cancellations/{requestId}의 progress.accountPending은 진행 답의 계좌 대기 수(2)이고, 결제사별 몫에는 싣지 않으며, 없으면 칸이 없다', async () => {
    const operator = identity.ops('operator');
    const requestId = await running(randomUUID());
    behaviour.accountPending = 2;
    try {
      const body = json(await get(`/v1/ops/event-cancellations/${requestId}`, operator));
      expect(body.progress).toMatchObject({ state: 'RUNNING', total: 30, done: 8, failed: 5, accountPending: 2 });
      for (const part of (body.progress as { perPg: Record<string, unknown>[] }).perPg) expect(part).not.toHaveProperty('accountPending');
    } finally {
      behaviour.accountPending = undefined;
    }
    const without = json(await get(`/v1/ops/event-cancellations/${requestId}`, operator));
    expect(without.progress).not.toHaveProperty('accountPending');
  });
});

// R-T53 ⑫ 온세일 미룸을 관제 상세 HTTP 응답에 싣고 파트너 응답에는 싣지 않는다(F-07-15-defer, 계획 docs/review/plans/F-07-15-defer.md §3.2 O3·O4).
// 정본: docs/features/transfer-refund.md §5 '관제 진행률에 싣기'·§11 R-T53 ⑫, openapi EventCancellationRequest.progress.onsaleDeferral.
// 가짜는 포트 EventRefundReader(진행 답)뿐이고, 응용 조립·응답 스키마(inbound/views.ts, platform contractRouteSchema)는 진짜다.
// 기준 트리: 상세 조립과 응답 스키마 Progress가 onsaleDeferral을 몰라 HTTP 본문에서 칸이 사라져 O3이 실패한다. O4는 회귀 고정이다.
describe('R-T53 ⑫ 관제 상세·파트너 응답의 온세일 미룸', () => {
  const DEFERRAL = { since: '2026-12-05T10:55:00.250Z', until: '2026-12-05T12:00:00.000Z' };

  test('R-T53 ⑫ 관제 상세 GET의 progress.onsaleDeferral은 진행 답의 미룸이고 HTTP 응답에 남으며, 없으면 칸이 없다', async () => {
    const operator = identity.ops('operator');
    const viewer = identity.ops('viewer');
    const requestId = await running(randomUUID());
    behaviour.onsaleDeferral = DEFERRAL;
    try {
      for (const who of [operator, viewer]) {
        const r = await get(`/v1/ops/event-cancellations/${requestId}`, who);
        expect(r.statusCode).toBe(200);
        const body = json(r);
        expect((body.progress as Record<string, unknown>).onsaleDeferral).toEqual(DEFERRAL);
        // 다른 진행 칸은 그대로다
        expect(body.progress).toMatchObject({ state: 'RUNNING', total: 30, done: 8, failed: 5 });
        for (const part of (body.progress as { perPg: Record<string, unknown>[] }).perPg) expect(part).not.toHaveProperty('onsaleDeferral');
      }
    } finally {
      behaviour.onsaleDeferral = undefined;
    }
    const without = json(await get(`/v1/ops/event-cancellations/${requestId}`, operator));
    expect(without.progress).toMatchObject({ state: 'RUNNING', total: 30, done: 8, failed: 5 });
    expect(without.progress).not.toHaveProperty('onsaleDeferral');
  });

  test('F-07-15 일시정지·재개는 pg를 비우거나 null로 보내면 작업 전체로 받는다(계약과 같다)', async () => {
    const commander = identity.ops('commander');
    const requestId = await running(randomUUID(), commander);
    const base = `/v1/ops/event-cancellations/${requestId}`;
    expect((await post(`${base}/pauses`, commander, { pg: null, reason: '점검' })).statusCode).toBe(200);
    expect((await post(`${base}/resumptions`, commander, { reason: '점검 끝' })).statusCode).toBe(200);
    expect((await post(`${base}/pauses`, commander, { pg: 'OTHER', reason: '점검' })).statusCode).toBe(400);
  });

  describe('파트너 경로(소속 확인이 있는 조립)', () => {
    const partnerIdentity = new FakeIdentity();
    const owned = new Map<string, { promoterId: string; startsAtMs: number; endsAtMs: number; title: string }>();
    const owners: EventOwnerLookup = { find: async (eventId) => owned.get(eventId) };
    const deferringReader: EventRefundReader = {
      preview: async () => DRY_RUN,
      job: async () => {
        const deferral = { onsaleDeferral: DEFERRAL };
        return { ...JOB, ...deferral };
      },
    };
    let partnerSvc: Awaited<ReturnType<typeof createService>>;

    beforeAll(async () => {
      partnerSvc = await createService({
        name: 'ops-svc',
        module: AppModule.register({ memory: true, eventCancellations: { refunds, reauth: fakeReauth(), reader: deferringReader, stopper, owners, holds: okHolds() } }),
        env: { PEAKET_ENV: 'ci' },
        clock: fakeClock({ now: NOW }),
        logDestination: quiet(),
        adminAuthz: partnerIdentity,
      });
    });
    afterAll(async () => {
      await partnerSvc?.close();
    });

    /** 응답 안 모든 깊이의 키 이름 */
    const keysOf = (v: unknown): string[] =>
      Array.isArray(v) ? v.flatMap(keysOf) : typeof v === 'object' && v !== null ? Object.entries(v).flatMap(([k, x]) => [k, ...keysOf(x)]) : [];

    test('R-T53 ⑫ 파트너 상태 응답에는 미룸 칸이 없다', async () => {
      const eventId = randomUUID();
      const startsAtMs = NOW + 10 * 86_400_000;
      owned.set(eventId, { promoterId: TENANT, startsAtMs, endsAtMs: startsAtMs + 3 * 3_600_000, title: '온세일 미룸 파트너 회차' });
      const admin = partnerIdentity.partner(TENANT);
      const inject = (method: 'GET' | 'POST', url: string, headers: Headers, body?: unknown) =>
        partnerSvc.http.inject({ method, url, headers: body === undefined ? headers : { ...headers, 'content-type': 'application/json' }, ...(body === undefined ? {} : { payload: JSON.stringify(body) }) });
      const created = await inject('POST', `/v1/partner/events/${eventId}/cancellation`, { ...admin, 'idempotency-key': randomUUID() }, { kind: 'CANCEL', reason: '공연장 대관 취소', faultOpinion: 'FORCE_MAJEURE', evidenceRef: '대관 취소 통지' });
      expect(created.statusCode).toBe(202);
      const requestId = json(created).requestId as string;
      const commander = partnerIdentity.ops('commander');
      const judged = await inject('POST', `/v1/ops/event-cancellations/${requestId}/judgement`, commander, { fault: 'FORCE_MAJEURE', reason: '불가항력', fanNoticeReason: '공연이 취소되었습니다' });
      expect(json(judged).status).toBe('PENDING_APPROVAL');
      const operator = partnerIdentity.ops('operator');
      const approved = await inject('POST', `/v1/ops/event-cancellations/${requestId}/approvals`, { ...operator, 'x-reauth-token': tokenFor(operator['x-user-id']!) });
      expect(approved.statusCode).toBe(200);

      const status = await inject('GET', `/v1/partner/events/${eventId}/cancellation`, admin);
      expect(status.statusCode).toBe(200);
      const body = json(status);
      // 같은 진행 답(미룸 포함)을 읽은 결과다: 파트너 진행 칸은 total·done·failed만이다
      expect(body).toMatchObject({ requestId, status: 'RUNNING', refundProgress: { total: 30, done: 8, failed: 5 } });
      expect(keysOf(body).filter((k) => /onsale/i.test(k))).toEqual([]);
      expect(status.payload).not.toContain(DEFERRAL.since);
      expect(status.payload).not.toContain(DEFERRAL.until);
    });
  });
});
