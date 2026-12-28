// 법정 자료 요청 18경로 가운데 자료 요청 묶음의 HTTP 경계(C-T57·C-T59·C-T62, FR-034, POL-025,
// control-tower §9 P1~P8, openapi /v1/ops/compliance/data-requests*).
// 정상 흐름·권한과 가림·잘못된 전이 409·없는 ID 404·검증 400/422를 한 파일에서 본다.
// 추출 원천(행 수·제출 파일)은 대역이다. 실제 원천은 이번 범위에 없다(보고 참조).
import 'reflect-metadata';
import { createService, fakeClock, ProblemError } from '@peaket/platform';
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryComplianceRecords } from '../src/modules/compliance/adapters/memory-compliance-records.js';
import { FakeIdentity, quiet } from './support.js';

const NOW = Date.parse('2026-11-26T03:00:00.000Z');
const HOUR = 60 * 60 * 1000;
const identity = new FakeIdentity();

interface AuditCall {
  action: string;
  recordId: string;
  actorId: string;
}

class Audit {
  readonly calls: AuditCall[] = [];
  async record(input: { action: string; noticeId: string; actorId: string }) {
    this.calls.push({ action: input.action, recordId: input.noticeId, actorId: input.actorId });
  }
  async event(input: AuditCall) {
    this.calls.push(input);
  }
}

class Reauth {
  readonly tokens = new Map<string, { accountId: string; sessionId: string; act: string; factors: string[] }>();
  issue(accountId: string, sessionId: string, factors = ['password', 'totp', 'passkey'], act = 'AUTHORITY_DATA'): string {
    const token = `reauth-${randomUUID()}`;
    this.tokens.set(token, { accountId, sessionId, act, factors });
    return token;
  }
  async verify(token: string | undefined, o: { sessionId: string; act: string }) {
    const v = token ? this.tokens.get(token) : undefined;
    if (!v || v.sessionId !== o.sessionId || v.act !== o.act) throw new ProblemError({ type: 'reauth-required', status: 403, title: '다시 인증해 주세요' });
    return { accountId: v.accountId, factors: v.factors };
  }
}

const extractor = {
  calls: 0,
  async extract() {
    this.calls += 1;
    return { bytes: Buffer.from('subject,item\naccount-1,booking\n', 'utf8'), mediaType: 'text/csv' as const };
  },
};
const counter = {
  async countRows(input: { dataItems: readonly string[] }) {
    return Object.fromEntries(input.dataItems.map((i) => [i, 1]));
  },
};

let svc: Awaited<ReturnType<typeof createService>>;
let records: MemoryComplianceRecords;
let audit: Audit;
let reauth: Reauth;
const opened: Awaited<ReturnType<typeof createService>>[] = [];
afterAll(async () => {
  for (const s of opened.splice(0)) await s.close();
});

async function harness(o: { demoMode?: boolean } = {}) {
  const clock = fakeClock({ now: NOW });
  records = new MemoryComplianceRecords();
  audit = new Audit();
  reauth = new Reauth();
  extractor.calls = 0;
  svc = await createService({
    name: 'ops-svc-compliance-data-requests',
    module: AppModule.register({ memory: true, compliance: { records, audit, reauth, authorityData: counter, authorityExtractor: extractor, demoMode: o.demoMode === true } }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
  });
  opened.push(svc);
  return clock;
}

const iso = (ms: number) => new Date(ms).toISOString();
const body = (o: Record<string, unknown> = {}) => ({
  requester: 'POLICE',
  agencyName: '서울경찰청',
  kind: 'CDR',
  receivedAt: iso(NOW - HOUR),
  dueAt: iso(NOW + 48 * HOUR),
  legalBasis: '통신비밀보호법 제13조',
  purpose: '수사 대상자의 예매·접속 기록 확인',
  subjects: [{ kind: 'ACCOUNT_ID', value: 'account-1' }],
  dataItems: ['BOOKINGS', 'ACCESS_LOGS'],
  checklist: { legalBasisChecked: true, purposeChecked: true, scopeChecked: true, dueChecked: true, courtWarrantAttached: true },
  ...o,
});
const post = (url: string, who: Record<string, string>, payload: unknown, extra: Record<string, string> = {}) =>
  svc.http.inject({ method: 'POST', url, headers: { ...who, 'content-type': 'application/json', 'idempotency-key': randomUUID(), ...extra }, payload: JSON.stringify(payload) });
const get = (url: string, who: Record<string, string>) => svc.http.inject({ method: 'GET', url, headers: who });
const json = (r: { payload: string }) => JSON.parse(r.payload) as Record<string, unknown>;

async function createRequest(who: Record<string, string>, o: Record<string, unknown> = {}): Promise<string> {
  const r = await post('/v1/ops/compliance/data-requests', who, body(o));
  expect(r.statusCode, r.payload).toBe(201);
  return json(r).requestId as string;
}

describe('/v1/ops/compliance/data-requests', () => {
  test('C-T59 operator 등록 → 재인증 추출 요청 → 다른 commander 승인(제출 파일) → operator 제출 기록이 P1~P8로 이어진다', async () => {
    await harness();
    const operator = identity.ops('operator');
    const commander = identity.ops('commander');
    const requestId = await createRequest(operator);
    const created = json(await get(`/v1/ops/compliance/data-requests/${requestId}`, operator));
    expect(created).toMatchObject({ view: 'FULL', status: 'RECEIVED', requestId, kind: 'CDR', subjects: [{ kind: 'ACCOUNT_ID', value: 'account-1' }] });

    const noToken = await post(`/v1/ops/compliance/data-requests/${requestId}/extraction-requests`, operator, { dataItems: ['BOOKINGS'], reason: '최소 범위' });
    expect(noToken.statusCode).toBe(403);
    const extractToken = reauth.issue(operator['x-user-id']!, operator['x-session-id']!);
    const extracted = await post(
      `/v1/ops/compliance/data-requests/${requestId}/extraction-requests`,
      operator,
      { dataItems: ['BOOKINGS'], reason: '예매 내역만 필요합니다' },
      { 'x-reauth-token': extractToken },
    );
    expect(extracted.statusCode, extracted.payload).toBe(202);
    expect(json(extracted)).toMatchObject({ status: 'PENDING_APPROVAL', extraction: { dataItems: ['BOOKINGS'], rowCounts: { BOOKINGS: 1 }, requesterRole: 'operator' } });

    const approveToken = reauth.issue(commander['x-user-id']!, commander['x-session-id']!);
    const pendingList = await get('/v1/ops/compliance/data-requests?status=PENDING_APPROVAL', operator);
    expect(pendingList.statusCode, pendingList.payload).toBe(200);
    expect((json(pendingList).items as { requestId: string }[]).map((x) => x.requestId)).toEqual([requestId]);
    expect((await get('/v1/ops/compliance/data-requests?status=OPEN', operator)).statusCode).toBe(400);
    expect((await get('/v1/ops/compliance/data-requests?sort=OLDEST', operator)).statusCode).toBe(400);
    const approved = await post(`/v1/ops/compliance/data-requests/${requestId}/approvals`, commander, {}, { 'x-reauth-token': approveToken });
    expect(approved.statusCode, approved.payload).toBe(200);
    const approvedView = json(approved);
    expect(approvedView).toMatchObject({ status: 'EXTRACTED', decisions: [{ decision: 'APPROVED', deciderRole: 'commander' }] });
    expect(extractor.calls).toBe(1);
    const docs = approvedView.documents as { documentId: string; kind: string; mediaType: string; sha256: string; scanStatus: string }[];
    expect(docs).toHaveLength(1);
    expect(docs[0]).toMatchObject({ kind: 'SUBMISSION_FILE', mediaType: 'text/csv', scanStatus: 'CLEAN' });

    const mismatch = await post(`/v1/ops/compliance/data-requests/${requestId}/submission`, operator, {
      submittedAt: iso(NOW),
      recipient: '서울경찰청 사이버수사과',
      channel: '암호화한 파일 전달',
      fileSha256: '0'.repeat(64),
    });
    expect(mismatch.statusCode).toBe(422);

    const submit = await post(`/v1/ops/compliance/data-requests/${requestId}/submission`, operator, {
      submittedAt: iso(NOW),
      recipient: '서울경찰청 사이버수사과',
      channel: '암호화한 파일 전달',
      fileSha256: docs[0]!.sha256,
    });
    expect(submit.statusCode, submit.payload).toBe(200);
    expect(json(submit)).toMatchObject({ status: 'SUBMITTED', submission: { recipient: '서울경찰청 사이버수사과', channel: '암호화한 파일 전달', fileSha256: docs[0]!.sha256 } });
    const retain = Date.parse(json(submit).retainUntil as string);
    // 달력으로 7년이다. 365일로 세면 윤년만큼 일찍 끝난다(control-tower 14.2.7)
    expect(new Date(retain as number).toISOString()).toBe(new Date(NOW).toISOString().replace(/^\d{4}/, (y) => String(Number(y) + 7)));
    expect((await records.findProvisionLedger(requestId))?.recipient).toBe('서울경찰청 사이버수사과');
    expect(audit.calls.map((c) => c.action)).toEqual(expect.arrayContaining(['DATA_REQUEST_CREATED', 'DATA_REQUEST_VIEWED', 'DATA_REQUEST_EXTRACTION_REQUESTED', 'DATA_REQUEST_APPROVED', 'DATA_REQUEST_EXTRACTED', 'DATA_REQUEST_SUBMITTED']));
  });

  test('C-T57 ① CS는 SUMMARY만, viewer는 403이고 SUMMARY에 대상자·범위·문서·사유가 없다', async () => {
    await harness();
    const operator = identity.ops('operator');
    const requestId = await createRequest(operator);
    const cs = identity.ops('cs_agent');
    const list = await get('/v1/ops/compliance/data-requests?limit=100', cs);
    expect(list.statusCode).toBe(200);
    expect(list.headers['cache-control']).toContain('private');
    expect(list.headers['cache-control']).toContain('no-store');
    const summary = (json(list).items as Record<string, unknown>[])[0]!;
    expect(summary).toMatchObject({ view: 'SUMMARY', requestId, requester: 'POLICE', agencyName: '서울경찰청', kind: 'CDR', status: 'RECEIVED' });
    for (const k of ['receivedAt', 'legalBasis', 'purpose', 'subjects', 'dataItems', 'documents', 'decisions', 'submission', 'retainUntil']) expect(Object.hasOwn(summary, k)).toBe(false);
    expect(list.payload).not.toContain('account-1');

    const detail = await get(`/v1/ops/compliance/data-requests/${requestId}`, cs);
    expect(detail.statusCode).toBe(200);
    expect(json(detail).view).toBe('SUMMARY');
    expect(detail.payload).not.toContain('account-1');

    expect((await get('/v1/ops/compliance/data-requests', identity.ops('viewer'))).statusCode).toBe(403);
    expect((await get(`/v1/ops/compliance/data-requests/${requestId}`, identity.ops('viewer'))).statusCode).toBe(403);
    expect((await post('/v1/ops/compliance/data-requests', cs, body())).statusCode).toBe(403);
    expect((await post('/v1/ops/compliance/data-requests', identity.ops('cs_lead'), body())).statusCode).toBe(403);
  });

  test('ADR-0620 증거 묶음으로 승인하면 자동 추출을 돌리지 않고 APPROVED에 두며, 본문 없이 다시 승인하면 자동 추출로 바뀐다', async () => {
    await harness();
    const operator = identity.ops('operator');
    const commander = identity.ops('commander');
    const token = (who: Record<string, string>) => ({ 'x-reauth-token': reauth.issue(who['x-user-id']!, who['x-session-id']!) });
    const requestId = await createRequest(operator);
    const url = `/v1/ops/compliance/data-requests/${requestId}`;
    expect((await post(`${url}/extraction-requests`, operator, { dataItems: ['BOOKINGS'], reason: '사유' }, token(operator))).statusCode).toBe(202);
    expect((await post(`${url}/approvals`, commander, { fileSource: 'OTHER' }, token(commander))).statusCode).toBe(400);
    const approved = await post(`${url}/approvals`, commander, { fileSource: 'EVIDENCE_BUNDLE' }, token(commander));
    expect(approved.statusCode, approved.payload).toBe(200);
    expect(json(approved)).toMatchObject({ status: 'APPROVED', documents: [], extraction: { fileSource: 'EVIDENCE_BUNDLE' } });
    expect(extractor.calls).toBe(0);
    const switched = await svc.http.inject({ method: 'POST', url: `${url}/approvals`, headers: { ...commander, ...token(commander) } });
    expect(switched.statusCode, switched.payload).toBe(200);
    expect(json(switched)).toMatchObject({ status: 'EXTRACTED', extraction: { fileSource: 'EXTRACTION' } });
    expect(extractor.calls).toBe(1);
  });

  test('FR-034 상세는 점검표 결과·메모와 내가 요청한 추출인지를 주고, 목록에는 메모와 점검표가 없다', async () => {
    await harness();
    const requester = identity.ops('commander');
    const requestId = await createRequest(requester, { note: '담당자가 전화로 확인함' });
    const url = `/v1/ops/compliance/data-requests/${requestId}`;
    const token = { 'x-reauth-token': reauth.issue(requester['x-user-id']!, requester['x-session-id']!) };
    const asked = await post(`${url}/extraction-requests`, requester, { dataItems: ['BOOKINGS'], reason: '사유' }, token);
    expect(json(asked)).toMatchObject({ extraction: { requestedBySelf: true } });
    expect(json(await get(url, requester))).toMatchObject({ note: '담당자가 전화로 확인함', checklist: body().checklist, extraction: { requestedBySelf: true } });
    expect(json(await get(url, identity.ops('operator')))).toMatchObject({ extraction: { requestedBySelf: false } });
    const list = await get('/v1/ops/compliance/data-requests', requester);
    expect(list.statusCode, list.payload).toBe(200);
    expect(list.payload).not.toContain('전화로 확인함');
    expect(list.payload).not.toContain('legalBasisChecked');
  });

  test('C-T59 요청자 본인과 다른 역할은 승인·거부할 수 없다(403)', async () => {
    await harness();
    const operator = identity.ops('operator');
    const commander = identity.ops('commander');
    const requestId = await createRequest(operator);
    const token = reauth.issue(operator['x-user-id']!, operator['x-session-id']!);
    expect((await post(`/v1/ops/compliance/data-requests/${requestId}/extraction-requests`, operator, { dataItems: ['BOOKINGS'], reason: '사유' }, { 'x-reauth-token': token })).statusCode).toBe(202);
    const selfToken = reauth.issue(operator['x-user-id']!, operator['x-session-id']!);
    expect((await post(`/v1/ops/compliance/data-requests/${requestId}/approvals`, operator, {}, { 'x-reauth-token': selfToken })).statusCode).toBe(403);
    const commanderToken = reauth.issue(commander['x-user-id']!, commander['x-session-id']!);
    expect((await post(`/v1/ops/compliance/data-requests/${requestId}/approvals`, operator, { outcome: 'REVISE', reason: '범위 축소' }, { 'x-reauth-token': commanderToken })).statusCode).toBe(403);
    expect((await post(`/v1/ops/compliance/data-requests/${requestId}/rejections`, operator, { outcome: 'REVISE', reason: '범위 축소' })).statusCode).toBe(403);
  });

  test('C-T59 잘못된 전이는 409다: 두 번 추출·승인 전 거부·승인 뒤 재승인·제출 전 제출 기록', async () => {
    await harness();
    const operator = identity.ops('operator');
    const commander = identity.ops('commander');
    const requestId = await createRequest(operator);
    const opToken = reauth.issue(operator['x-user-id']!, operator['x-session-id']!);
    expect((await post(`/v1/ops/compliance/data-requests/${requestId}/approvals`, commander, {}, { 'x-reauth-token': reauth.issue(commander['x-user-id']!, commander['x-session-id']!) })).statusCode).toBe(409);
    expect((await post(`/v1/ops/compliance/data-requests/${requestId}/rejections`, commander, { outcome: 'REVISE', reason: '사유' })).statusCode).toBe(409);
    expect((await post(`/v1/ops/compliance/data-requests/${requestId}/submission`, operator, { submittedAt: iso(NOW), recipient: '기관', channel: '방법', fileSha256: 'a'.repeat(64) })).statusCode).toBe(409);
    expect((await post(`/v1/ops/compliance/data-requests/${requestId}/extraction-requests`, operator, { dataItems: ['BOOKINGS'], reason: '사유' }, { 'x-reauth-token': opToken })).statusCode).toBe(202);
    expect((await post(`/v1/ops/compliance/data-requests/${requestId}/extraction-requests`, operator, { dataItems: ['BOOKINGS'], reason: '다시' }, { 'x-reauth-token': opToken })).statusCode).toBe(409);
    const approveToken = reauth.issue(commander['x-user-id']!, commander['x-session-id']!);
    expect((await post(`/v1/ops/compliance/data-requests/${requestId}/approvals`, commander, {}, { 'x-reauth-token': approveToken })).statusCode).toBe(200);
    expect((await post(`/v1/ops/compliance/data-requests/${requestId}/approvals`, commander, {}, { 'x-reauth-token': approveToken })).statusCode).toBe(409);
    expect((await post(`/v1/ops/compliance/data-requests/${requestId}/rejections`, commander, { outcome: 'DECLINE', reason: '사유' })).statusCode).toBe(409);
  });

  test('C-T59 ⑦ 승인 대기는 24시간(또는 제출 기한)에 만료되어 RECEIVED로 돌아가고 만료 결정이 남는다', async () => {
    const clock = await harness();
    const operator = identity.ops('operator');
    const commander = identity.ops('commander');
    const requestId = await createRequest(operator);
    const opToken = reauth.issue(operator['x-user-id']!, operator['x-session-id']!);
    expect((await post(`/v1/ops/compliance/data-requests/${requestId}/extraction-requests`, operator, { dataItems: ['BOOKINGS'], reason: '사유' }, { 'x-reauth-token': opToken })).statusCode).toBe(202);
    clock.advance(25 * HOUR);
    const detail = json(await get(`/v1/ops/compliance/data-requests/${requestId}`, operator));
    expect(detail.status).toBe('RECEIVED');
    expect(detail.extraction).toBeNull();
    expect(detail.decisions).toEqual([expect.objectContaining({ decision: 'EXPIRED', deciderRole: 'system' })]);
    const approveToken = reauth.issue(commander['x-user-id']!, commander['x-session-id']!);
    expect((await post(`/v1/ops/compliance/data-requests/${requestId}/approvals`, commander, {}, { 'x-reauth-token': approveToken })).statusCode).toBe(409);
    expect(audit.calls.map((c) => c.action)).toContain('DATA_REQUEST_EXPIRED');
  });

  test('C-T59 없는 ID는 404다(재인증을 먼저 통과한 요청 포함)', async () => {
    await harness();
    const operator = identity.ops('operator');
    const commander = identity.ops('commander');
    const missing = randomUUID();
    expect((await get(`/v1/ops/compliance/data-requests/${missing}`, operator)).statusCode).toBe(404);
    const opToken = reauth.issue(operator['x-user-id']!, operator['x-session-id']!);
    expect((await post(`/v1/ops/compliance/data-requests/${missing}/extraction-requests`, operator, { dataItems: ['BOOKINGS'], reason: '사유' }, { 'x-reauth-token': opToken })).statusCode).toBe(404);
    expect((await post(`/v1/ops/compliance/data-requests/${missing}/approvals`, commander, {}, { 'x-reauth-token': reauth.issue(commander['x-user-id']!, commander['x-session-id']!) })).statusCode).toBe(404);
    expect((await post(`/v1/ops/compliance/data-requests/${missing}/rejections`, commander, { outcome: 'REVISE', reason: '사유' })).statusCode).toBe(404);
    expect((await post(`/v1/ops/compliance/data-requests/${missing}/submission`, operator, { submittedAt: iso(NOW), recipient: '기관', channel: '방법', fileSha256: 'a'.repeat(64) })).statusCode).toBe(404);
  });

  test('FR-034-S1 점검표 실패·범위 밖·본문 형식·멱등 키가 400·422로 갈린다', async () => {
    await harness();
    const operator = identity.ops('operator');
    const key = randomUUID();
    const noKey = await svc.http.inject({ method: 'POST', url: '/v1/ops/compliance/data-requests', headers: { ...operator, 'content-type': 'application/json' }, payload: JSON.stringify(body()) });
    expect(noKey.statusCode).toBe(400);
    expect((await post('/v1/ops/compliance/data-requests', operator, { ...body(), unknown: 1 }, { 'idempotency-key': key })).statusCode).toBe(400);
    expect((await post('/v1/ops/compliance/data-requests', operator, body({ agencyName: '' }))).statusCode).toBe(400);
    expect((await post('/v1/ops/compliance/data-requests', operator, body({ agencyName: '가'.repeat(101) }))).statusCode).toBe(400);
    expect((await post('/v1/ops/compliance/data-requests', operator, body({ subjects: [] }))).statusCode).toBe(400);
    expect((await post('/v1/ops/compliance/data-requests', operator, body({ dataItems: ['BOOKINGS', 'BOOKINGS'] }))).statusCode).toBe(400);
    expect((await post('/v1/ops/compliance/data-requests', operator, body({ kind: 'ETC' }))).statusCode).toBe(400);

    const failed = await post('/v1/ops/compliance/data-requests', operator, body({ checklist: { legalBasisChecked: false, purposeChecked: true, scopeChecked: true, dueChecked: true, courtWarrantAttached: true } }));
    expect(failed.statusCode).toBe(422);
    expect(json(failed)).toMatchObject({ type: expect.stringContaining('data-request-checklist-failed') });
    expect((await post('/v1/ops/compliance/data-requests', operator, body({ checklist: { legalBasisChecked: true, purposeChecked: true, scopeChecked: true, dueChecked: true, courtWarrantAttached: false } }))).statusCode).toBe(422);
    // POL-025(2026-12-24): 통신이용자정보도 영장 없이는 내지 않고, 신고기관의 공연법 요청만 허가서 없이 받는다
    const noWarrant = { legalBasisChecked: true, purposeChecked: true, scopeChecked: true, dueChecked: true, courtWarrantAttached: false };
    for (const [over, status] of [
      [{ kind: 'SUBSCRIBER' }, 422],
      [{ kind: 'REPORT' }, 422],
      [{ kind: 'SUBSCRIBER', requester: 'AGENCY' }, 422],
      [{ kind: 'REPORT', requester: 'AGENCY' }, 201],
    ] as const) {
      expect((await post('/v1/ops/compliance/data-requests', operator, body({ ...over, checklist: noWarrant }))).statusCode, JSON.stringify(over)).toBe(status);
    }

    // 설정을 열지 않은 조립은 긴급 요청도 받지 않는다(ADR-0549, 기본 닫힘)
    expect((await post('/v1/ops/compliance/data-requests', operator, body({ checklist: noWarrant, emergency: { basis: 'LIFE_THREAT', letterChecked: true, identityChecked: true } }))).statusCode).toBe(422);

    const first = await post('/v1/ops/compliance/data-requests', operator, body(), { 'idempotency-key': key });
    expect(first.statusCode).toBe(201);
    const replay = await post('/v1/ops/compliance/data-requests', operator, body(), { 'idempotency-key': key });
    expect(replay.statusCode).toBe(201);
    expect(json(replay).requestId).toBe(json(first).requestId);
    expect((await post('/v1/ops/compliance/data-requests', operator, body({ purpose: '다른 목적' }), { 'idempotency-key': key })).statusCode).toBe(422);

    const requestId = json(first).requestId as string;
    const token = reauth.issue(operator['x-user-id']!, operator['x-session-id']!);
    const outside = await post(`/v1/ops/compliance/data-requests/${requestId}/extraction-requests`, operator, { dataItems: ['BUYER_INFO'], reason: '사유' }, { 'x-reauth-token': token });
    expect(outside.statusCode).toBe(422);
    expect(json(outside)).toMatchObject({ type: expect.stringContaining('data-request-scope-invalid') });

    const periodId = await createRequest(operator, { periodFrom: iso(NOW - 10 * HOUR), periodTo: iso(NOW) });
    const periodOutside = await post(
      `/v1/ops/compliance/data-requests/${periodId}/extraction-requests`,
      operator,
      { dataItems: ['BOOKINGS'], periodFrom: iso(NOW - 100 * HOUR), reason: '사유' },
      { 'x-reauth-token': token },
    );
    expect(periodOutside.statusCode).toBe(422);
  });
});
