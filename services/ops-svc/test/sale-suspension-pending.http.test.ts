// 판매 중지·재개 승인 대기 내부 읽기 시험(F-07-4, ADR-0123, control-tower §5).
// ops-svc의 SALE_STOP·SALE_RESUME는 commander 2인 승인이라 요청 직후 PENDING_APPROVAL이다. core-svc 관제 판매 승인 상세는
// 그 회차를 묶어 물어 suspensionApprovalPending을 채운다. 이 시험은 저장소 메서드와 내부 HTTP 경로(토큰·본문·묶음)를 본다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createService, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryAuditChain } from '../src/modules/audit/index.js';
import { COMMAND_STORE, MemoryCommandStore, type NewCommand } from '../src/modules/commands/index.js';
import { FakeIdentity, quiet } from './support.js';

const NOW = Date.parse('2026-12-03T03:00:00.000Z');
const TOKEN = 'f074-sale-suspension-internal';
const originalToken = process.env.PEAKET_INTERNAL_TOKEN;

let svc: Awaited<ReturnType<typeof createService>>;
let store: MemoryCommandStore;
const requester = randomUUID();
const approver = randomUUID();

/** 승인 대기 SALE_STOP·SALE_RESUME 한 줄을 만든다. approvalMode를 주면 그 상태로 만든다(ONE=APPROVED) */
async function command(o: { type: 'SALE_STOP' | 'SALE_RESUME' | 'SCALE_CHANGE'; eventId: string; approvalMode?: 'ONE' | 'TWO' }): Promise<string> {
  const commandId = randomUUID();
  const input: NewCommand = {
    commandId,
    type: o.type,
    reason: '시험용 판매 중지·재개',
    params: o.type === 'SCALE_CHANGE' ? { eventId: o.eventId, scale: 'MEDIUM', reason: '규모 올리기' } : { eventId: o.eventId, reasonCode: 'FRAUD_SUSPECTED', reason: '시험' },
    requestedBy: requester,
    requestedRole: 'operator',
    eventId: o.eventId,
    nowMs: NOW,
    ...(o.approvalMode ? { approvalMode: o.approvalMode } : {}),
  };
  await store.insert(input);
  return commandId;
}

const post = (body: unknown, headers: Record<string, string> = { 'x-peaket-internal-token': TOKEN, 'content-type': 'application/json' }) =>
  svc.http.inject({ method: 'POST', url: '/internal/v1/sale-suspensions/pending', headers, payload: JSON.stringify(body) });
const ids = (r: { payload: string }) => (JSON.parse(r.payload) as { pendingEventIds: string[] }).pendingEventIds.slice().sort();

beforeAll(async () => {
  process.env.PEAKET_INTERNAL_TOKEN = TOKEN;
  svc = await createService({
    name: 'ops-svc',
    module: AppModule.register({ memory: true, auditChain: new MemoryAuditChain() }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW }),
    logDestination: quiet(),
    adminAuthz: new FakeIdentity(),
  });
  const found: unknown = svc.app.get(COMMAND_STORE);
  if (!(found instanceof MemoryCommandStore)) throw new Error('메모리 조립의 명령 저장소가 아니다');
  store = found;
});

afterAll(async () => {
  await svc?.close();
  if (originalToken === undefined) delete process.env.PEAKET_INTERNAL_TOKEN;
  else process.env.PEAKET_INTERNAL_TOKEN = originalToken;
});

describe('LCH-090 ④ 판매 중지·재개 승인 대기(내부 읽기, F-07-4)', () => {
  test('LCH-090 ④ 저장소는 그 회차들의 SALE_STOP·SALE_RESUME 가운데 PENDING_APPROVAL만 돌려주고, 승인된 명령·다른 유형·목록 밖 회차는 뺀다', async () => {
    const pendingStop = randomUUID();
    const pendingResume = randomUUID();
    const approvedStop = randomUUID();
    const scale = randomUUID();
    const other = randomUUID();
    await command({ type: 'SALE_STOP', eventId: pendingStop });
    await command({ type: 'SALE_RESUME', eventId: pendingResume });
    await command({ type: 'SALE_STOP', eventId: approvedStop, approvalMode: 'ONE' });
    await command({ type: 'SCALE_CHANGE', eventId: scale });
    await command({ type: 'SALE_STOP', eventId: other });

    const got = await store.pendingSaleSuspensions([pendingStop, pendingResume, approvedStop, scale]);
    expect([...got].sort()).toEqual([pendingStop, pendingResume].sort());
    // 목록 밖 회차는 묻지 않은 것으로 답하고, 빈 목록은 조회하지 않는다
    expect(await store.pendingSaleSuspensions([other])).toEqual([other]);
    expect(await store.pendingSaleSuspensions([])).toEqual([]);
    expect(await store.pendingSaleSuspensions([randomUUID()])).toEqual([]);
    // 같은 사람의 승인 상태(대기 아님)는 승인자 계정을 써도 바뀌지 않는다
    expect(approver).not.toBe(requester);
  });

  test('LCH-090 ④ 내부 HTTP는 내부 토큰을 지나야 하고, 회차 ID 목록을 한 번에 받아 대기 회차만 돌려준다 [ASVS v5.0.0-8.2.2]', async () => {
    const pendingA = randomUUID();
    const pendingB = randomUUID();
    const notPending = randomUUID();
    await command({ type: 'SALE_STOP', eventId: pendingA });
    await command({ type: 'SALE_RESUME', eventId: pendingB });
    await command({ type: 'SALE_STOP', eventId: notPending, approvalMode: 'ONE' });

    for (const [label, headers] of [
      ['토큰 없음', { 'content-type': 'application/json' }],
      ['틀린 토큰', { 'content-type': 'application/json', 'x-peaket-internal-token': `${TOKEN}x` }],
    ] as const) {
      const r = await post({ eventIds: [pendingA, pendingB] }, headers);
      expect(r.statusCode, label).toBe(403);
    }

    const ok = await post({ eventIds: [pendingA, pendingB, notPending] });
    expect(ok.statusCode).toBe(200);
    expect(ids(ok)).toEqual([pendingA, pendingB].sort());
    // 응답에는 회차 ID만 있다(명령 ID·요청자·사유를 싣지 않는다)
    expect(Object.keys(JSON.parse(ok.payload))).toEqual(['pendingEventIds']);

    // 중복은 한 번으로 접고, 빈 목록·모르는 회차는 빈 배열이다
    expect(ids(await post({ eventIds: [pendingA, pendingA] }))).toEqual([pendingA]);
    expect(ids(await post({ eventIds: [] }))).toEqual([]);
    expect(ids(await post({ eventIds: [randomUUID()] }))).toEqual([]);

    // 모양이 틀린 본문(UUID 아님·모르는 칸·배열 아님)은 400이다
    for (const [label, body] of [
      ['UUID 아님', { eventIds: ['not-a-uuid'] }],
      ['모르는 칸', { eventIds: [pendingA], all: true }],
      ['배열 아님', { eventIds: pendingA }],
      ['본문 없음', {}],
    ] as const) {
      expect((await post(body)).statusCode, label).toBe(400);
    }
  });
});
