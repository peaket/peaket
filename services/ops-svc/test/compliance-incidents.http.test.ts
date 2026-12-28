// 법정 보안 사고 묶음의 HTTP 경계(C-T57, FR-063, ADR-0049, control-tower §9.1,
// openapi /v1/ops/compliance/incidents*). 정상 흐름·권한과 가림·잘못된 전이 409·없는 ID 404·검증 400/422.
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { FakeIdentity, quiet } from './support.js';

const NOW = Date.parse('2026-11-26T03:00:00.000Z');
const HOUR = 60 * 60 * 1000;
const identity = new FakeIdentity();

class Audit {
  readonly calls: { action: string; recordId: string; actorId: string }[] = [];
  async record() {}
  async event(input: { action: string; recordId: string; actorId: string }) {
    this.calls.push(input);
  }
}

let svc: Awaited<ReturnType<typeof createService>>;
let audit: Audit;
const opened: Awaited<ReturnType<typeof createService>>[] = [];
afterAll(async () => {
  for (const s of opened.splice(0)) await s.close();
});

async function harness() {
  const clock = fakeClock({ now: NOW });
  audit = new Audit();
  svc = await createService({
    name: 'ops-svc-compliance-incidents',
    module: AppModule.register({ memory: true, compliance: { audit } }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
  });
  opened.push(svc);
}

const iso = (ms: number) => new Date(ms).toISOString();
const body = (o: Record<string, unknown> = {}) => ({
  kind: 'INTRUSION',
  awareAt: iso(NOW - HOUR),
  affectedCount: 1200,
  sensitiveOrUnique: true,
  externalAccess: true,
  summary: '서비스 거부 공격으로 2시간 40분 접속 장애',
  ...o,
});
const post = (url: string, who: Record<string, string>, payload: unknown = {}, key: string | null = randomUUID()) =>
  svc.http.inject({ method: 'POST', url, headers: { ...who, 'content-type': 'application/json', ...(key === null ? {} : { 'idempotency-key': key }) }, payload: JSON.stringify(payload) });
const get = (url: string, who: Record<string, string>) => svc.http.inject({ method: 'GET', url, headers: who });
const json = (r: { payload: string }) => JSON.parse(r.payload) as Record<string, unknown>;

async function createIncident(who: Record<string, string>, o: Record<string, unknown> = {}): Promise<string> {
  const r = await post('/v1/ops/compliance/incidents', who, body(o));
  expect(r.statusCode, r.payload).toBe(201);
  expect(r.headers.location).toMatch(/^\/v1\/ops\/compliance\/incidents\//);
  return json(r).incidentId as string;
}

describe('/v1/ops/compliance/incidents', () => {
  test('FR-063-S1 등록 → commander 해당 판단 → 의무별 신고·통지 기록 → 종결이 이어진다', async () => {
    await harness();
    const operator = identity.ops('operator');
    const commander = identity.ops('commander');
    const incidentId = await createIncident(operator);

    const detail = json(await get(`/v1/ops/compliance/incidents/${incidentId}`, operator));
    expect(detail).toMatchObject({ view: 'FULL', incidentId, kind: 'INTRUSION', status: 'OPEN', sensitiveOrUnique: true, externalAccess: true });
    const openList = await get('/v1/ops/compliance/incidents?status=OPEN&sort=DUE_ASC&limit=100', operator);
    expect(openList.statusCode, openList.payload).toBe(200);
    expect((json(openList).items as { incidentId: string }[]).map((x) => x.incidentId)).toContain(incidentId);
    expect((await get('/v1/ops/compliance/incidents?status=ETC', operator)).statusCode).toBe(400);
    const duties = detail.duties as { duty: string; dueAt: string | null }[];
    expect(duties.map((d) => d.duty)).toEqual(['KISA_REPORT_24H', 'ADDITIONAL_24H', 'USER_NOTICE', 'RELIEF_14D']);
    expect(duties.find((d) => d.duty === 'KISA_REPORT_24H')?.dueAt).toBe(iso(NOW - HOUR + 24 * HOUR));
    expect(detail.nextDueAt).toBe(iso(NOW - HOUR));

    const before = await post(`/v1/ops/compliance/incidents/${incidentId}/filings`, operator, { duty: 'KISA_REPORT_24H', channel: 'KISA 전자민원', doneAt: iso(NOW), summary: '24시간 신고' });
    expect(before.statusCode).toBe(409);

    const determinationKey = randomUUID();
    const determined = await post(`/v1/ops/compliance/incidents/${incidentId}/determination`, commander, { outcome: 'APPLICABLE', reason: '이용자 정보보호에 중대한 영향' }, determinationKey);
    expect(determined.statusCode, determined.payload).toBe(200);
    expect(json(determined)).toMatchObject({ incidentId });
    // 같은 키·같은 본문은 같은 200이다
    const replay = await post(`/v1/ops/compliance/incidents/${incidentId}/determination`, commander, { outcome: 'APPLICABLE', reason: '이용자 정보보호에 중대한 영향' }, determinationKey);
    expect(replay.statusCode).toBe(200);
    expect(json(replay).decidedAt).toBe(json(determined).decidedAt);

    for (const [duty, channel] of [
      ['KISA_REPORT_24H', 'KISA 전자민원'],
      ['USER_NOTICE', '이메일·누리집 게시'],
      ['RELIEF_14D', '과학기술정보통신부 제출'],
    ] as const) {
      const filed = await post(`/v1/ops/compliance/incidents/${incidentId}/filings`, operator, { duty, channel, doneAt: iso(NOW), summary: `${duty} 기록` });
      expect(filed.statusCode, filed.payload).toBe(201);
    }
    const filedView = json(await get(`/v1/ops/compliance/incidents/${incidentId}`, operator));
    const filings = filedView.filings as { duty: string; doneAt: string }[];
    expect(filings.map((f) => f.duty)).toEqual(['KISA_REPORT_24H', 'USER_NOTICE', 'RELIEF_14D']);
    expect(filedView.nextDueAt).toBeNull();

    const closureKey = randomUUID();
    const closed = await post(`/v1/ops/compliance/incidents/${incidentId}/closure`, operator, {}, closureKey);
    expect(closed.statusCode, closed.payload).toBe(200);
    expect(json(closed)).toMatchObject({ incidentId });
    expect((json(await get(`/v1/ops/compliance/incidents/${incidentId}`, operator)) as { status: string }).status).toBe('CLOSED');
    const closureReplay = await post(`/v1/ops/compliance/incidents/${incidentId}/closure`, operator, {}, closureKey);
    expect(closureReplay.statusCode).toBe(200);
    expect(json(closureReplay).closedAt).toBe(json(closed).closedAt);
    expect(audit.calls.map((c) => c.action)).toEqual(expect.arrayContaining(['SECURITY_INCIDENT_CREATED', 'SECURITY_INCIDENT_DETERMINED', 'SECURITY_INCIDENT_FILING_RECORDED', 'SECURITY_INCIDENT_CLOSED']));
  });

  test('C-T57 ② viewer·CS는 SUMMARY만 받고 통지 대상·대상 수·의무·기록을 받지 않는다', async () => {
    await harness();
    const operator = identity.ops('operator');
    const incidentId = await createIncident(operator);
    for (const role of ['viewer', 'cs_agent', 'cs_lead'] as const) {
      const who = identity.ops(role);
      const list = await get('/v1/ops/compliance/incidents?limit=100', who);
      expect(list.statusCode).toBe(200);
      expect(list.headers['cache-control']).toContain('private');
      expect(list.headers['cache-control']).toContain('no-store');
      const item = (json(list).items as Record<string, unknown>[])[0]!;
      expect(item).toMatchObject({ view: 'SUMMARY', incidentId, kind: 'INTRUSION', status: 'OPEN' });
      for (const k of ['awareAt', 'affectedCount', 'sensitiveOrUnique', 'externalAccess', 'summary', 'outageStartedAt', 'outageEndedAt', 'decidedAt', 'duties', 'filings']) expect(Object.hasOwn(item, k)).toBe(false);
      const detail = await get(`/v1/ops/compliance/incidents/${incidentId}`, who);
      expect(detail.statusCode).toBe(200);
      expect(json(detail).view).toBe('SUMMARY');
      expect(detail.payload).not.toContain('서비스 거부 공격');
    }
  });

  test('FR-063-S2 해당 판단은 commander만, 통지 기록은 operator 이상만 한다(403)', async () => {
    await harness();
    const incidentId = await createIncident(identity.ops('operator'));
    expect((await post(`/v1/ops/compliance/incidents/${incidentId}/determination`, identity.ops('operator'), { outcome: 'APPLICABLE', reason: '사유' })).statusCode).toBe(403);
    expect((await post(`/v1/ops/compliance/incidents/${incidentId}/determination`, identity.ops('commander'), { outcome: 'APPLICABLE', reason: '사유' })).statusCode).toBe(200);
    for (const role of ['viewer', 'cs_agent', 'cs_lead'] as const) {
      expect((await post(`/v1/ops/compliance/incidents/${incidentId}/filings`, identity.ops(role), { duty: 'USER_NOTICE', channel: '이메일', doneAt: iso(NOW), summary: '기록' })).statusCode).toBe(403);
      expect((await post(`/v1/ops/compliance/incidents/${incidentId}/closure`, identity.ops(role), {})).statusCode).toBe(403);
      expect((await post('/v1/ops/compliance/incidents', identity.ops(role), body())).statusCode).toBe(403);
    }
  });

  test('FR-063-S3 잘못된 전이는 409다: 판단 전 기록·판단 전 종결·남은 의무가 있는 종결·두 번째 판단·해당 없음 기록', async () => {
    await harness();
    const operator = identity.ops('operator');
    const commander = identity.ops('commander');
    const incidentId = await createIncident(operator);
    expect((await post(`/v1/ops/compliance/incidents/${incidentId}/closure`, operator, {})).statusCode).toBe(409);
    expect((await post(`/v1/ops/compliance/incidents/${incidentId}/determination`, commander, { outcome: 'APPLICABLE', reason: '사유' })).statusCode).toBe(200);
    expect((await post(`/v1/ops/compliance/incidents/${incidentId}/determination`, commander, { outcome: 'UNDECIDED', reason: '다른 판단' })).statusCode).toBe(409);
    expect((await post(`/v1/ops/compliance/incidents/${incidentId}/closure`, operator, {})).statusCode).toBe(409);

    const notApplicable = await createIncident(operator, { kind: 'PERSONAL_DATA', sensitiveOrUnique: false, affectedCount: 10 });
    expect((await post(`/v1/ops/compliance/incidents/${notApplicable}/determination`, commander, { outcome: 'NOT_APPLICABLE', reason: '유출 아님' })).statusCode).toBe(200);
    expect((await post(`/v1/ops/compliance/incidents/${notApplicable}/filings`, operator, { duty: 'SUBJECT_NOTICE_72H', channel: '이메일', doneAt: iso(NOW), summary: '기록' })).statusCode).toBe(409);
    expect((await post(`/v1/ops/compliance/incidents/${notApplicable}/closure`, operator, {})).statusCode).toBe(200);
    expect((await post(`/v1/ops/compliance/incidents/${notApplicable}/closure`, operator, {})).statusCode).toBe(409);
  });

  test('FR-063-S6 상세는 판단·근거·판단자를 주고, 해당 없음이면 남은 기한이 없으며 신고 기록 없이 닫힌다', async () => {
    await harness();
    const operator = identity.ops('operator');
    const commander = identity.ops('commander');
    const incidentId = await createIncident(operator);
    const url = `/v1/ops/compliance/incidents/${incidentId}`;
    expect(json(await get(url, operator))).toMatchObject({ decision: null, decisionReason: null, decidedBy: null, nextDueAt: iso(NOW - HOUR) });
    expect((await post(`${url}/determination`, commander, { outcome: 'NOT_APPLICABLE', reason: '정기 점검으로 끊긴 것이다' })).statusCode).toBe(200);
    expect(json(await get(url, operator))).toMatchObject({ decision: 'NOT_APPLICABLE', decisionReason: '정기 점검으로 끊긴 것이다', decidedBy: commander['x-user-id'], nextDueAt: null });
    const summary = await get(url, identity.ops('viewer'));
    expect(json(summary)).toEqual({ view: 'SUMMARY', incidentId, kind: 'INTRUSION', status: 'OPEN', nextDueAt: null });
    expect((await post(`${url}/closure`, operator)).statusCode).toBe(200);
  });

  test('FR-063-S7 신고 기록을 같은 멱등 키로 다시 보내면 한 줄만 남고, 종결한 뒤에도 201이며, 본문이 다르면 422다', async () => {
    await harness();
    const operator = identity.ops('operator');
    const incidentId = await createIncident(operator, { kind: 'PERSONAL_DATA_POSSIBLE' });
    const url = `/v1/ops/compliance/incidents/${incidentId}`;
    await post(`${url}/determination`, identity.ops('commander'), { outcome: 'APPLICABLE', reason: '가능성 있음' });
    const filing = { duty: 'POSSIBILITY_NOTICE_72H', channel: '이메일', doneAt: iso(NOW), summary: '통지' };
    const key = randomUUID();
    const both = await Promise.all([post(`${url}/filings`, operator, filing, key), post(`${url}/filings`, operator, filing, key)]);
    expect(both.map((r) => r.statusCode)).toEqual([201, 201]);
    const filingsOf = async () => json(await get(url, operator)).filings as unknown[];
    expect(await filingsOf()).toHaveLength(1);
    expect((await post(`${url}/filings`, operator, { ...filing, summary: '다른 내용' }, key)).statusCode).toBe(422);
    // 새 키면 재신고로 한 줄을 더 남긴다
    expect((await post(`${url}/filings`, operator, filing)).statusCode).toBe(201);
    expect(await filingsOf()).toHaveLength(2);
    expect((await post(`${url}/closure`, operator)).statusCode).toBe(200);
    expect((await post(`${url}/filings`, operator, filing, key)).statusCode).toBe(201);
    expect(await filingsOf()).toHaveLength(2);
    expect((await post(`${url}/filings`, operator, filing, null)).statusCode).toBe(400);
  });

  test('FR-063-S4 없는 ID는 404다(목록·상세·기록·판단·종결)', async () => {
    await harness();
    const operator = identity.ops('operator');
    const commander = identity.ops('commander');
    const missing = randomUUID();
    expect((await get(`/v1/ops/compliance/incidents/${missing}`, operator)).statusCode).toBe(404);
    expect((await post(`/v1/ops/compliance/incidents/${missing}/filings`, operator, { duty: 'USER_NOTICE', channel: '이메일', doneAt: iso(NOW), summary: '기록' })).statusCode).toBe(404);
    expect((await post(`/v1/ops/compliance/incidents/${missing}/determination`, commander, { outcome: 'APPLICABLE', reason: '사유' })).statusCode).toBe(404);
    expect((await post(`/v1/ops/compliance/incidents/${missing}/closure`, operator, {})).statusCode).toBe(404);
  });

  test('FR-063-S5 본문 형식·멱등 키·의무 값이 400·422로 갈린다', async () => {
    await harness();
    const operator = identity.ops('operator');
    const commander = identity.ops('commander');
    expect((await post('/v1/ops/compliance/incidents', operator, body(), null)).statusCode).toBe(400);
    expect((await post('/v1/ops/compliance/incidents', operator, body({ affectedCount: -1 }))).statusCode).toBe(400);
    expect((await post('/v1/ops/compliance/incidents', operator, body({ summary: '가'.repeat(2_001) }))).statusCode).toBe(400);
    expect((await post('/v1/ops/compliance/incidents', operator, body({ unknown: 1 }))).statusCode).toBe(400);
    expect((await post('/v1/ops/compliance/incidents', operator, body({ kind: 'ETC' }))).statusCode).toBe(400);

    const key = randomUUID();
    const first = await post('/v1/ops/compliance/incidents', operator, body(), key);
    expect(first.statusCode).toBe(201);
    const replay = await post('/v1/ops/compliance/incidents', operator, body(), key);
    expect(replay.statusCode).toBe(201);
    expect(json(replay).incidentId).toBe(json(first).incidentId);
    expect((await post('/v1/ops/compliance/incidents', operator, body({ summary: '다른 사고' }), key)).statusCode).toBe(422);

    const incidentId = json(first).incidentId as string;
    expect((await post(`/v1/ops/compliance/incidents/${incidentId}/determination`, commander, { outcome: 'APPLICABLE', reason: '' })).statusCode).toBe(400);
    expect((await post(`/v1/ops/compliance/incidents/${incidentId}/determination`, commander, { outcome: 'ETC', reason: '사유' })).statusCode).toBe(400);
    expect((await post(`/v1/ops/compliance/incidents/${incidentId}/determination`, commander, { outcome: 'APPLICABLE', reason: '사유' }, null)).statusCode).toBe(400);
    expect((await post(`/v1/ops/compliance/incidents/${incidentId}/determination`, commander, { outcome: 'APPLICABLE', reason: '사유' })).statusCode).toBe(200);
    expect((await post(`/v1/ops/compliance/incidents/${incidentId}/filings`, operator, { duty: 'ETC', channel: '이메일', doneAt: iso(NOW), summary: '기록' })).statusCode).toBe(400);
    expect((await post(`/v1/ops/compliance/incidents/${incidentId}/filings`, operator, { duty: 'USER_NOTICE', channel: '', doneAt: iso(NOW), summary: '기록' })).statusCode).toBe(400);
    expect((await post(`/v1/ops/compliance/incidents/${incidentId}/filings`, operator, { duty: 'SUBJECT_NOTICE_72H', channel: '이메일', doneAt: iso(NOW), summary: '기록' })).statusCode).toBe(422);
  });
});
