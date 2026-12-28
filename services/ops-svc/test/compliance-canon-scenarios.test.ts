// 법정 조치의 정본 시나리오를 세부 번호대로 본다(docs/features/control-tower.md §14 C-T23·C-T56·C-T57·C-T59·C-T62·C-T74).
// 앞서 있던 시험은 같은 ID에 다른 뜻의 번호를 달고 있어 장부가 검사하지 않은 세부를 자동 시험으로 셌다(CLEANUP-ops, 2026-12-24).
//
// 약속(.claude/skills/peaket-test-antipatterns):
// - HTTP 경계(createService + ComplianceModule.register)로 부른다. 저장소·감사 체인·열람 기록·경보 기록은 진짜 메모리 구현이고, 가짜는 재인증·자료 원천·악성 코드 검사기·시계뿐이다.
import 'reflect-metadata';
import { GetOpsComplianceDataRequestResponse, ListOpsComplianceDataRequestsResponse } from '@peaket/contracts/openapi/ops';
import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { createService, fakeClock, PlatformMetrics, ProblemError, validateMetricRegistry } from '@peaket/platform';
import { afterAll, describe, expect, test } from 'vitest';
import { MemoryOpsAlertStore, RecordOpsAlert } from '../src/modules/alerts/index.js';
import { MemoryAdminDataAccessStore, MemoryAuditChain, type AdminDataAccessStore } from '../src/modules/audit/index.js';
import { AuditCompliance, ComplianceDocuments, ComplianceModule, MemoryComplianceRecords, PromIncidentSignals } from '../src/modules/compliance/index.js';
import { FakeIdentity } from './support.js';

const identity = new FakeIdentity();
const NOW = Date.parse('2026-11-26T03:00:00.000Z');
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const CLIENT_IP = '203.0.113.50';
const SUBJECT = 'account-secret-1';
const PDF = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n', 'utf8');
const iso = (ms: number) => new Date(ms).toISOString();

type Who = Record<string, string>;

class Reauth {
  readonly tokens = new Map<string, { accountId: string; sessionId: string }>();
  issue(who: Who): string {
    const token = `reauth-${randomUUID()}`;
    this.tokens.set(token, { accountId: who['x-user-id']!, sessionId: who['x-session-id']! });
    return token;
  }
  async verify(token: string | undefined, o: { sessionId: string; act: string }) {
    const v = token ? this.tokens.get(token) : undefined;
    if (!v || v.sessionId !== o.sessionId || o.act !== 'AUTHORITY_DATA') throw new ProblemError({ type: 'reauth-required', status: 403, title: '다시 인증해 주세요' });
    return { accountId: v.accountId, factors: ['password', 'totp', 'passkey'] };
  }
}

const opened: Awaited<ReturnType<typeof createService>>[] = [];
afterAll(async () => {
  for (const s of opened.splice(0)) await s.close();
});

async function harness(o: { dataAccess?: AdminDataAccessStore } = {}) {
  const clock = fakeClock({ now: NOW });
  const chain = new MemoryAuditChain();
  const records = new MemoryComplianceRecords();
  const access = new MemoryAdminDataAccessStore(new MemoryAuditChain());
  const alerts = new MemoryOpsAlertStore();
  const reauth = new Reauth();
  const scanner = { verdict: 'CLEAN' as 'CLEAN' | 'THREAT', scan: async () => scanner.verdict };
  const logs: string[] = [];
  const svc = await createService({
    name: 'ops-svc-compliance-canon',
    module: ComplianceModule.register({
      storage: 'memory',
      records,
      audit: new AuditCompliance(chain),
      reauth,
      documentScanner: scanner,
      authorityData: { countRows: async (i) => Object.fromEntries(i.dataItems.map((x) => [x, 1])) },
      authorityExtractor: { extract: async () => ({ bytes: Buffer.from('subject,item\n', 'utf8'), mediaType: 'text/csv' as const }) },
      dataAccess: o.dataAccess ?? access,
      alerts: new RecordOpsAlert(alerts, () => clock.now()),
    }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: new Writable({
      write(chunk: Buffer, _enc, cb) {
        logs.push(chunk.toString('utf8'));
        cb();
      },
    }),
    adminAuthz: identity,
  });
  opened.push(svc);
  const get = (url: string, who: Who, headers: Record<string, string> = {}) => svc.http.inject({ method: 'GET', url, headers: { ...who, ...headers }, remoteAddress: CLIENT_IP });
  const post = (url: string, who: Who, payload: unknown = {}, token?: string) =>
    svc.http.inject({
      method: 'POST',
      url,
      headers: { ...who, 'content-type': 'application/json', 'idempotency-key': randomUUID(), ...(token ? { 'x-reauth-token': token } : {}) },
      payload: JSON.stringify(payload),
    });
  const upload = (url: string, who: Who, file: { name: string; bytes: Buffer }) => {
    const boundary = `----peaket${randomUUID()}`;
    const payload = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="kind"\r\n\r\nOFFICIAL_LETTER\r\n`),
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\nContent-Type: application/pdf\r\n\r\n`),
      file.bytes,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    return svc.http.inject({ method: 'POST', url, headers: { ...who, 'content-type': `multipart/form-data; boundary=${boundary}`, 'content-length': String(payload.byteLength) }, payload });
  };
  const alertList = () => alerts.list({ resolvedSinceMs: 0, limit: 100 });
  const lines = () => logs.flatMap((l) => l.split('\n')).filter((l) => l.startsWith('{')).map((l) => JSON.parse(l) as Record<string, unknown>);
  return { svc, clock, chain, records, access, reauth, scanner, get, post, upload, alertList, lines };
}
type Harness = Awaited<ReturnType<typeof harness>>;

const json = (r: { payload: string }) => JSON.parse(r.payload) as Record<string, unknown>;
const problemOf = (r: { payload: string }) => String(json(r).type).split('/').at(-1);

const requestBody = (o: Record<string, unknown> = {}) => ({
  requester: 'POLICE',
  agencyName: '서울경찰청',
  kind: 'SUBSCRIBER',
  receivedAt: iso(NOW - HOUR),
  dueAt: iso(NOW + 72 * HOUR),
  legalBasis: '전기통신사업법 제83조 제3항',
  purpose: '수사 대상자 확인',
  subjects: [{ kind: 'ACCOUNT_ID', value: SUBJECT }],
  dataItems: ['SUBSCRIBER_INFO', 'BOOKINGS'],
  // 수사기관의 통신이용자정보 요청은 영장이 있어야 받는다(POL-025). 영장 없는 거절은 compliance-data-requests.http.test.ts가 본다
  checklist: { legalBasisChecked: true, purposeChecked: true, scopeChecked: true, dueChecked: true, courtWarrantAttached: true },
  ...o,
});
const incidentBody = (o: Record<string, unknown> = {}) => ({ kind: 'INTRUSION', awareAt: iso(NOW), sensitiveOrUnique: false, externalAccess: false, summary: '서비스 거부 공격으로 접속 장애', ...o });
const noticeBody = () => ({ requester: 'AGENCY', agencyName: '한국콘텐츠진흥원', receivedAt: iso(NOW - HOUR), deadline: 'H24', reviewIds: [randomUUID()], summary: '통보' });

const REQUESTS = '/v1/ops/compliance/data-requests';
const INCIDENTS = '/v1/ops/compliance/incidents';
const NOTICES = '/v1/ops/compliance/notices';

async function newRequest(h: Harness, who: Who, o: Record<string, unknown> = {}): Promise<string> {
  const r = await h.post(REQUESTS, who, requestBody(o));
  expect(r.statusCode, r.payload).toBe(201);
  return json(r).requestId as string;
}
async function newIncident(h: Harness, who: Who, o: Record<string, unknown> = {}): Promise<string> {
  const r = await h.post(INCIDENTS, who, incidentBody(o));
  expect(r.statusCode, r.payload).toBe(201);
  return json(r).incidentId as string;
}
/** 추출을 요청해 승인 대기로 둔다 */
async function pending(h: Harness, who: Who, o: Record<string, unknown> = {}): Promise<string> {
  const id = await newRequest(h, who, o);
  const r = await h.post(`${REQUESTS}/${id}/extraction-requests`, who, { dataItems: ['BOOKINGS'], reason: '예매 내역만 필요합니다' }, h.reauth.issue(who));
  expect(r.statusCode, r.payload).toBe(202);
  return id;
}

describe('자료 요청의 commander 승인(정본 C-T59)', () => {
  test('C-T59 ① 추출 요청 전 제출 기록은 409이고, 승인 전 상세에는 제출 파일이 없다', async () => {
    const h = await harness();
    const a = identity.ops('operator');
    const id = await newRequest(h, a);
    const early = await h.post(`${REQUESTS}/${id}/submission`, a, { submittedAt: iso(NOW), recipient: '기관', channel: '방법', fileSha256: 'a'.repeat(64) });
    expect(early.statusCode).toBe(409);
    const waiting = await pending(h, a);
    expect(json(await h.get(`${REQUESTS}/${waiting}`, a))).toMatchObject({ status: 'PENDING_APPROVAL', documents: [], submission: null });
    expect(await h.records.findProvisionLedger(id)).toBeUndefined();
  });

  test('C-T59 ② 추출을 요청한 commander 본인의 승인은 403 data-request-self-approval이고 승인 대기 그대로다', async () => {
    const h = await harness();
    const a = identity.ops('commander');
    const id = await pending(h, a);
    const self = await h.post(`${REQUESTS}/${id}/approvals`, a, {}, h.reauth.issue(a));
    expect([self.statusCode, problemOf(self)]).toEqual([403, 'data-request-self-approval']);
    expect((await h.records.findDataRequest(id))?.status).toBe('PENDING_APPROVAL');
    // 양성 짝: 다른 commander는 된다
    const other = identity.ops('commander');
    expect((await h.post(`${REQUESTS}/${id}/approvals`, other, {}, h.reauth.issue(other))).statusCode).toBe(200);
  });

  test('C-T59 ③ [ASVS v5.0.0-8.2.1] 다른 operator B의 승인·거부는 재인증이 있어도 403이고 승인 대기 그대로다', async () => {
    const h = await harness();
    const id = await pending(h, identity.ops('operator'));
    const b = identity.ops('operator');
    expect((await h.post(`${REQUESTS}/${id}/approvals`, b, {}, h.reauth.issue(b))).statusCode).toBe(403);
    expect((await h.post(`${REQUESTS}/${id}/rejections`, b, { outcome: 'DECLINE', reason: '사유' })).statusCode).toBe(403);
    expect((await h.records.findDataRequest(id))?.status).toBe('PENDING_APPROVAL');
  });

  test('C-T59 ④ commander가 재인증 없이 승인하면 403 reauth-required이고 승인 대기 그대로다', async () => {
    const h = await harness();
    const id = await pending(h, identity.ops('operator'));
    const c = identity.ops('commander');
    const r = await h.post(`${REQUESTS}/${id}/approvals`, c);
    expect([r.statusCode, problemOf(r)]).toEqual([403, 'reauth-required']);
    expect((await h.records.findDataRequest(id))?.status).toBe('PENDING_APPROVAL');
  });

  test('C-T59 ⑦ 승인 대기 24시간이 지나면 RECEIVED로 돌아가고 행위자 SYSTEM의 만료가 감사 기록과 결정 기록에 남는다(1ms 전에는 그대로)', async () => {
    const h = await harness();
    const a = identity.ops('operator');
    const id = await pending(h, a);
    h.clock.advance(24 * HOUR - 1);
    expect(json(await h.get(`${REQUESTS}/${id}`, a)).status).toBe('PENDING_APPROVAL');
    h.clock.advance(1);
    const detail = json(await h.get(`${REQUESTS}/${id}`, a));
    expect(detail).toMatchObject({ status: 'RECEIVED', extraction: null, decisions: [{ decision: 'EXPIRED', deciderRole: 'system' }] });
    const expired = h.chain.entries.map((e) => e.record).filter((r) => JSON.stringify(r).includes('DATA_REQUEST_EXPIRED'));
    expect(expired).toHaveLength(1);
    expect(JSON.stringify(expired[0])).toMatch(/SYSTEM/);
    const c = identity.ops('commander');
    expect((await h.post(`${REQUESTS}/${id}/approvals`, c, {}, h.reauth.issue(c))).statusCode).toBe(409);
  });
});

describe('기관 요청서 PDF 받기(정본 C-T56)', () => {
  const uploadTo = async (h: Harness, who: Who, file: { name: string; bytes: Buffer }) => h.upload(`${REQUESTS}/${await newRequest(h, who)}/documents`, who, file);

  test("C-T56 ① [ASVS v5.0.0-5.4.1] 정상 PDF는 검사가 '위협 없음'인 뒤에만 내려받고, 이름은 서버가 정한 ASCII라 보낸 이름의 경로 문자·한글이 들어가지 않는다 [ASVS v5.0.0-5.3.1] [ASVS v5.0.0-5.4.2]", async () => {
    const h = await harness();
    const a = identity.ops('operator');
    const up = await uploadTo(h, a, { name: '..%2F..\\etc%0d%0aX-Injected: 1 요청서.pdf', bytes: PDF });
    expect(up.statusCode, up.payload).toBe(201);
    const id = json(up).documentId as string;
    expect((await h.get(`/v1/ops/compliance/documents/${id}`, a)).statusCode).toBe(409);
    await h.svc.app!.get(ComplianceDocuments).scan(id);
    const down = await h.get(`/v1/ops/compliance/documents/${id}`, a);
    expect(down.statusCode, down.payload).toBe(200);
    expect(down.headers['content-disposition']).toMatch(/^attachment; filename="[A-Z-]+-[0-9a-f-]+-\d{8}\.pdf"$/);
    expect(down.headers['x-injected']).toBeUndefined();
    expect(await h.alertList()).toEqual([]);
  });

  test('C-T56 ② [ASVS v5.0.0-5.2.2] 확장자는 .pdf인데 첫 바이트가 %PDF-가 아니면 415다', async () => {
    const h = await harness();
    expect((await uploadTo(h, identity.ops('operator'), { name: 'letter.pdf', bytes: Buffer.from('<html>not a pdf</html>') })).statusCode).toBe(415);
  });

  test('C-T56 ③ [ASVS v5.0.0-5.2.2] 첫 바이트는 %PDF-인데 확장자가 다르면 415다', async () => {
    const h = await harness();
    expect((await uploadTo(h, identity.ops('operator'), { name: 'letter.html', bytes: PDF })).statusCode).toBe(415);
  });

  test('C-T56 ④ [ASVS v5.0.0-5.2.1] 20MB를 1바이트 넘으면 413이고, 꼭 20MB는 받는다', async () => {
    const h = await harness();
    const a = identity.ops('operator');
    const sized = (n: number) => Buffer.concat([PDF, Buffer.alloc(n - PDF.byteLength)]);
    expect((await uploadTo(h, a, { name: 'big.pdf', bytes: sized(20 * 1024 * 1024 + 1) })).statusCode).toBe(413);
    expect((await uploadTo(h, a, { name: 'max.pdf', bytes: sized(20 * 1024 * 1024) })).statusCode).toBe(201);
  });

  test('C-T56 ⑤ zip은 이름이 .pdf든 .zip이든 415다', async () => {
    const h = await harness();
    const a = identity.ops('operator');
    const zip = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00]);
    expect((await uploadTo(h, a, { name: 'letter.pdf', bytes: zip })).statusCode).toBe(415);
    expect((await uploadTo(h, a, { name: 'letter.zip', bytes: zip })).statusCode).toBe(415);
  });

  test("C-T56 ⑥ [ASVS v5.0.0-5.4.3] '위협 있음'이면 내려받기가 409로 막히고 SEV2가 한 건 뜨며, 다시 검사해도 경보가 늘지 않는다 [ASVS v5.0.0-16.3.4]", async () => {
    const h = await harness();
    const a = identity.ops('operator');
    h.scanner.verdict = 'THREAT';
    const id = json(await uploadTo(h, a, { name: 'eicar.pdf', bytes: PDF })).documentId as string;
    const documents = h.svc.app!.get(ComplianceDocuments);
    await documents.scan(id);
    await documents.scan(id);
    expect((await h.get(`/v1/ops/compliance/documents/${id}`, a)).statusCode).toBe(409);
    const alerts = await h.alertList();
    expect(alerts.map((x) => [x.severity, x.kind, x.eventKey])).toEqual([['SEV2', 'compliance-document-threat', id]]);
    expect(JSON.stringify(alerts)).not.toContain('eicar');
  });
});

describe('조회 역할의 칸 가림(정본 C-T57)', () => {
  const RAW_QUERY = 'view=FULL&fields=subjects,documents&include=subjects';

  test('C-T57 ① [ASVS v5.0.0-8.1.2] CS 담당자의 기관 요청 목록·상세는 건 요약뿐이고, 칸을 더 달라는 매개변수로도 대상자가 나오지 않으며, 제출 파일 내려받기는 403이고 요청 줄이 남는다 [ASVS v5.0.0-15.3.1]', async () => {
    const h = await harness();
    const id = await pending(h, identity.ops('operator'));
    const commander = identity.ops('commander');
    const approved = json(await h.post(`${REQUESTS}/${id}/approvals`, commander, {}, h.reauth.issue(commander)));
    const fileId = (approved.documents as { documentId: string }[])[0]!.documentId;
    for (const role of ['cs_agent', 'cs_lead'] as const) {
      const cs = identity.ops(role);
      for (const url of [REQUESTS, `${REQUESTS}/${id}`]) {
        for (const q of ['', `?${RAW_QUERY}`]) {
          const r = await h.get(`${url}${q}`, cs);
          // 매개변수는 무시되거나(200 요약) 계약 밖이라 거절된다(400). 어느 쪽이든 원문은 없다
          expect([200, 400]).toContain(r.statusCode);
          expect(r.payload).not.toContain(SUBJECT);
          expect(r.payload).not.toContain(fileId);
        }
        const view = json(await h.get(url, cs));
        const row = (view.items as Record<string, unknown>[] | undefined)?.[0] ?? view;
        expect(Object.keys(row).sort()).toEqual(['agencyName', 'dueAt', 'kind', 'requestId', 'requester', 'status', 'view']);
      }
      const before = h.lines().length;
      const denied = await h.get(`/v1/ops/compliance/documents/${fileId}`, cs);
      expect(denied.statusCode).toBe(403);
      await expect.poll(() => h.lines().slice(before).filter((l) => l.status === 403 && String(l.route).includes('/documents/'))).toHaveLength(1);
      expect(JSON.stringify(h.lines().slice(before))).not.toContain(cs['x-user-id']!);
    }
    // CS의 열람은 요약이라 개인정보 접속기록에 남지 않는다
    expect(h.access.rows).toEqual([]);
  });

  test('C-T57 ② [ASVS v5.0.0-8.1.2] viewer와 CS 담당자의 보안 사고 목록·상세에는 대상 수·요약·의무·기록이 없다', async () => {
    const h = await harness();
    const id = await newIncident(h, identity.ops('operator'), { affectedCount: 1200 });
    for (const role of ['viewer', 'cs_agent', 'cs_lead'] as const) {
      const who = identity.ops(role);
      for (const url of [INCIDENTS, `${INCIDENTS}/${id}`]) {
        expect((await h.get(`${url}?${RAW_QUERY}`, who)).payload).not.toContain('서비스 거부 공격');
        const view = json(await h.get(url, who));
        const row = (view.items as Record<string, unknown>[] | undefined)?.[0] ?? view;
        expect(Object.keys(row).sort()).toEqual(['incidentId', 'kind', 'nextDueAt', 'status', 'view']);
        expect(row.view).toBe('SUMMARY');
      }
    }
  });

  test('C-T62 ⑥ [ASVS v5.0.0-8.1.2] [ASVS v5.0.0-15.3.1] 자료 요청 목록에는 어느 역할에게도 대상자가 없고 접속기록도 남지 않는다. 대상자는 상세를 열 때 접속기록과 함께 나온다', async () => {
    const h = await harness();
    const a = identity.ops('operator');
    const id = await newRequest(h, a);
    for (const role of ['operator', 'commander', 'cs_lead'] as const) {
      const r = await h.get(REQUESTS, role === 'operator' ? a : identity.ops(role));
      expect(r.statusCode, r.payload).toBe(200);
      const item = (json(r).items as Record<string, unknown>[]).find((x) => x.requestId === id)!;
      expect(item, role).not.toHaveProperty('subjects');
      expect(r.payload, role).not.toContain(SUBJECT);
      // 관제 역할은 대상자 말고는 상세와 같은 칸을 본다
      if (role !== 'cs_lead') expect(item).toMatchObject({ view: 'FULL', purpose: expect.any(String), dataItems: expect.any(Array) });
    }
    expect(h.access.rows).toEqual([]);
    expect(json(await h.get(`${REQUESTS}/${id}`, a))).toMatchObject({ subjects: [{ value: SUBJECT }] });
    expect(h.access.rows).toHaveLength(1);
  });

  test('C-T62 ⑥ 계약의 목록 한 줄은 상세에서 대상자·메모·점검표만 뺀 것이다(칸을 더할 때 한쪽만 고치지 않게)', () => {
    const detail = Object.keys(GetOpsComplianceDataRequestResponse.shape);
    const item = Object.keys(ListOpsComplianceDataRequestsResponse.shape.items.element.shape);
    // 메모에도 대상자를 적었을 수 있고, 점검표는 승인하는 상세에서만 쓴다
    expect(item).toEqual(detail.filter((k) => !['subjects', 'note', 'checklist'].includes(k)));
    expect(detail).toContain('subjects');
  });

  test('C-T57 ③ operator는 원문 칸을 보고, 자료 요청 상세 열람은 접속기록에 남는다', async () => {
    const h = await harness();
    const a = identity.ops('operator');
    const id = await newRequest(h, a);
    expect(json(await h.get(`${REQUESTS}/${id}`, a))).toMatchObject({ view: 'FULL', subjects: [{ value: SUBJECT }] });
    expect(json(await h.get(`${INCIDENTS}/${await newIncident(h, a)}`, a))).toMatchObject({ view: 'FULL', summary: '서비스 거부 공격으로 접속 장애' });
    expect(h.access.rows.map((r) => [r.adminAccountId, r.targetKind])).toEqual([[a['x-user-id'], 'DATA_REQUEST']]);
  });
});

describe('법정 조치 목록·상세 조회(정본 C-T62)', () => {
  const LISTS = [
    { url: NOTICES, id: 'noticeId', make: (h: Harness, who: Who, i: number) => h.post(NOTICES, who, { ...noticeBody(), receivedAt: iso(NOW - (i % 7) * HOUR - i * 1000) }) },
    { url: REQUESTS, id: 'requestId', make: (h: Harness, who: Who, i: number) => h.post(REQUESTS, who, requestBody({ dueAt: iso(NOW + ((i * 37) % 150) * HOUR) })) },
    { url: INCIDENTS, id: 'incidentId', make: (h: Harness, who: Who, i: number) => h.post(INCIDENTS, who, incidentBody({ kind: 'PERSONAL_DATA', awareAt: iso(NOW - ((i * 37) % 150) * MINUTE) })) },
  ] as const;

  test('C-T62 ① operator가 limit 100으로 끝까지 읽으면 두 페이지 합이 150건이고 빠짐·겹침이 없으며, 기본 순서가 기한이 가까운 순이다', { timeout: 60_000 }, async () => {
    const h = await harness();
    const a = identity.ops('operator');
    for (const list of LISTS) {
      const made = new Set<string>();
      for (let i = 0; i < 150; i += 1) {
        const r = await list.make(h, a, i);
        expect(r.statusCode, r.payload).toBe(201);
        made.add(json(r)[list.id] as string);
      }
      const seen: Record<string, unknown>[] = [];
      const sizes: number[] = [];
      let cursor: string | null = null;
      do {
        const page = json(await h.get(`${list.url}?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, a)) as { items: Record<string, unknown>[]; nextCursor: string | null };
        sizes.push(page.items.length);
        seen.push(...page.items);
        cursor = page.nextCursor;
      } while (cursor);
      expect({ url: list.url, sizes }).toEqual({ url: list.url, sizes: [100, 50] });
      expect(new Set(seen.map((x) => x[list.id]))).toEqual(made);
      const due = seen.map((x) => Date.parse(String(x.dueAt ?? x.nextDueAt ?? x.deadlineAt)));
      expect(due.every((d) => Number.isFinite(d)), `${list.url} 기한 칸`).toBe(true);
      expect(due).toEqual([...due].sort((x, y) => x - y));
    }
  });

  test('C-T62 ② limit 101은 세 목록 모두 400이다', async () => {
    const h = await harness();
    const a = identity.ops('operator');
    for (const list of LISTS) expect((await h.get(`${list.url}?limit=101`, a)).statusCode, list.url).toBe(400);
  });

  test('C-T62 ③ viewer는 통보·자료 요청이 403이고 보안 사고는 SUMMARY만 받는다', async () => {
    const h = await harness();
    await newIncident(h, identity.ops('operator'));
    const viewer = identity.ops('viewer');
    expect((await h.get(NOTICES, viewer)).statusCode).toBe(403);
    expect((await h.get(REQUESTS, viewer)).statusCode).toBe(403);
    expect((json(await h.get(INCIDENTS, viewer)).items as { view: string }[]).map((x) => x.view)).toEqual(['SUMMARY']);
  });

  test('C-T62 ④⑤ CS 담당자는 세 목록과 상세가 모두 SUMMARY이고, 모든 응답의 머리는 private, no-store다', async () => {
    const h = await harness();
    const a = identity.ops('operator');
    const cs = identity.ops('cs_agent');
    for (const list of LISTS) {
      const id = json(await list.make(h, a, 1))[list.id] as string;
      const page = await h.get(list.url, cs);
      const detail = await h.get(`${list.url}/${id}`, cs);
      expect((json(page).items as { view: string }[]).map((x) => x.view), list.url).toEqual(['SUMMARY']);
      expect(json(detail).view, list.url).toBe('SUMMARY');
      for (const r of [page, detail, await h.get(list.url, a), await h.get(`${list.url}/${id}`, a)]) expect(r.headers['cache-control'], list.url).toBe('private, no-store');
    }
  });

  test('C-T62 ⑥ 없는 ID의 상세는 404이고 접속기록을 남기지 않으며, operator·commander가 자료 요청 상세를 열면 한 번에 한 행이 남는다(대상자 값 없음)', async () => {
    const h = await harness();
    const a = identity.ops('operator');
    for (const list of LISTS) expect((await h.get(`${list.url}/${randomUUID()}`, a)).statusCode, list.url).toBe(404);
    expect(h.access.rows).toEqual([]);

    const id = await newRequest(h, a, { subjects: [{ kind: 'ACCOUNT_ID', value: SUBJECT }, { kind: 'EMAIL', value: 'fan@example.com' }] });
    const c = identity.ops('commander');
    expect((await h.get(`${REQUESTS}/${id}`, a)).statusCode).toBe(200);
    expect((await h.get(`${REQUESTS}/${id}`, c)).statusCode).toBe(200);
    expect(h.access.rows.map((r) => [r.adminAccountId, r.actorRole])).toEqual([
      [a['x-user-id'], 'operator'],
      [c['x-user-id'], 'commander'],
    ]);
    expect(h.access.rows[0]).toMatchObject({ action: 'VIEW_UNMASKED', targetKind: 'DATA_REQUEST', filter: { requestId: id }, targetCount: 2, sourceIp: CLIENT_IP, sourceService: 'ops-svc', occurredAtMs: NOW, retainUntilMs: Date.parse('2028-11-26T03:00:00.000Z') });
    expect(JSON.stringify(h.access.rows)).not.toContain(SUBJECT);
    expect(JSON.stringify(h.access.rows)).not.toContain('fan@example.com');
  });

  test('C-T62 ⑥ 접속기록을 남기지 못하면(던짐·다른 내용) 자료 요청 상세는 503이고 대상자를 주지 않는다. CS의 요약은 그대로다', async () => {
    for (const mode of ['throw', 'conflict'] as const) {
      const broken: AdminDataAccessStore = {
        record: async () => {
          if (mode === 'throw') throw new Error('접속기록 저장소가 멈췄다');
          return 'conflict';
        },
        between: async () => [],
      };
      const h = await harness({ dataAccess: broken });
      const id = await newRequest(h, identity.ops('operator'));
      const r = await h.get(`${REQUESTS}/${id}`, identity.ops('operator'));
      expect(r.statusCode).toBe(503);
      expect(r.payload).not.toContain(SUBJECT);
      expect((await h.get(`${REQUESTS}/${id}`, identity.ops('cs_agent'))).statusCode).toBe(200);
    }
  });
});

describe('점검표에 더한 넷(정본 C-T74)', () => {
  const PERFORMANCE_LAW = { kind: 'REPORT', requester: 'AGENCY', legalBasis: '공연법 제4조의3 제3항' };
  const refusals = (h: Harness) => h.chain.entries.map((e) => JSON.stringify(e.record)).filter((r) => r.includes('DATA_REQUEST_REFUSED'));

  test('C-T74 ① 수사협조·사실조회 공문만 있는 요청은 운영자가 점검을 모두 표시해도 422이고 거부 사유가 감사 기록에 남는다', async () => {
    const h = await harness();
    const a = identity.ops('operator');
    for (const legalBasis of ['수사협조 공문', '사실조회 요청서(공문 2026-1234)', '수사 협조 의뢰']) {
      const r = await h.post(REQUESTS, a, requestBody({ legalBasis }));
      expect([r.statusCode, problemOf(r)], legalBasis).toEqual([422, 'data-request-checklist-failed']);
      expect(json(r).detail).toContain('공문만으로는 내지 않습니다');
    }
    expect(refusals(h)).toHaveLength(3);
    expect(refusals(h)[0]).toContain('legalBasisCooperationLetterOnly');
    expect((json(await h.get(REQUESTS, a)).items as unknown[]).length).toBe(0);
  });

  test('C-T74 ② 영장을 형사소송법 제215조 제1항으로 적으면 제2항으로 고치라는 실패 항목이 남고, 제2항은 받는다', async () => {
    const h = await harness();
    const a = identity.ops('operator');
    for (const legalBasis of ['형사소송법 제215조 제1항', '형사소송법 제215조제1항 압수수색영장', '형소법 215조 1항']) {
      const r = await h.post(REQUESTS, a, requestBody({ legalBasis }));
      expect([r.statusCode, problemOf(r)], legalBasis).toEqual([422, 'data-request-checklist-failed']);
      expect(json(r).detail).toContain('제215조 제2항');
    }
    expect(refusals(h)[0]).toContain('legalBasisWarrantArticle');
    await newRequest(h, a, { legalBasis: '형사소송법 제215조 제2항' });
  });

  test('C-T74 ③ 기한이 빠진 공연법 요청은 운영자가 기한 점검을 표시하지 않으면 422로 거부 사유가 남고, 기한 칸이 없으면 400이다', async () => {
    const h = await harness();
    const a = identity.ops('operator');
    const full = requestBody(PERFORMANCE_LAW);
    const unchecked = await h.post(REQUESTS, a, { ...full, checklist: { ...full.checklist, dueChecked: false } });
    expect([unchecked.statusCode, problemOf(unchecked)]).toEqual([422, 'data-request-checklist-failed']);
    expect(refusals(h)[0]).toContain('dueChecked');
    const missing: Record<string, unknown> = { ...full };
    delete missing.dueAt;
    expect((await h.post(REQUESTS, a, missing)).statusCode).toBe(400);
  });

  test('C-T74 ④ 연결 그래프·행동 요약·TLS 지문·봇 라벨·조사관 의견은 요청 항목으로도 추출 범위로도 고를 수 없고, 법이 정한 항목만 고를 수 있다', async () => {
    const h = await harness();
    const a = identity.ops('operator');
    const id = await newRequest(h, a, { ...PERFORMANCE_LAW, dataItems: ['BOOKINGS', 'BUYER_INFO', 'ACCESS_LOGS', 'POSTS'] });
    for (const item of ['FRAUD_GRAPH', 'BEHAVIOR_SUMMARY', 'TLS_FINGERPRINT', 'BOT_LABEL', 'INVESTIGATOR_OPINION']) {
      expect((await h.post(REQUESTS, a, requestBody({ ...PERFORMANCE_LAW, dataItems: ['BOOKINGS', item] }))).statusCode, item).toBe(400);
      expect((await h.post(`${REQUESTS}/${id}/extraction-requests`, a, { dataItems: [item], reason: '사유' }, h.reauth.issue(a))).statusCode, item).toBe(400);
    }
    expect((await h.post(`${REQUESTS}/${id}/extraction-requests`, a, { dataItems: ['BOOKINGS', 'ACCESS_LOGS'], reason: '사유' }, h.reauth.issue(a))).statusCode).toBe(202);
  });
});

describe('보안 사고 신고·통지 기한(정본 C-T23)', () => {
  /** 경보 규칙 ops-100-legal이 읽는 지표 값. 규칙 자체의 문턱(22시간·60시간 경과)은 promtool 시험 V-T52 ⑤가 본다 */
  async function metric(h: Harness, name: string): Promise<Record<string, number>> {
    const registry = new PlatformMetrics('ops-svc').registry;
    new PromIncidentSignals(h.records, { now: () => h.clock.now() }).register(registry);
    expect(validateMetricRegistry(registry)).toEqual([]);
    const m = (await registry.getMetricsAsJSON()).find((x) => x.name === name) as { values: { value: number; labels: Record<string, string> }[] } | undefined;
    return Object.fromEntries((m?.values ?? []).map((v) => [v.labels.duty ?? v.labels.kind ?? '', v.value]));
  }
  const duties = async (h: Harness, who: Who, id: string) => Object.fromEntries((json(await h.get(`${INCIDENTS}/${id}`, who)).duties as { duty: string; dueAt: string | null }[]).map((d) => [d.duty, d.dueAt]));

  test('C-T23 침해사고를 등록하면 SEV1이 뜨고 24시간 신고 기한이 생기며, 22시간이 지나면 남은 시간이 SEV2 문턱(2시간)에 닿고, 종결하면 경보가 풀린다', async () => {
    const h = await harness();
    const a = identity.ops('operator');
    const c = identity.ops('commander');
    const id = await newIncident(h, a);
    expect((await h.alertList()).map((x) => [x.severity, x.kind, x.eventKey, x.resolvedAtMs])).toEqual([['SEV1', 'security-incident', id, undefined]]);
    expect(JSON.stringify(await h.alertList())).not.toContain('서비스 거부 공격');
    expect(await duties(h, a, id)).toMatchObject({ KISA_REPORT_24H: iso(NOW + 24 * HOUR) });
    expect(await metric(h, 'security_incident_open')).toMatchObject({ intrusion: 1, personal_data: 0 });

    h.clock.advance(22 * HOUR);
    expect((await metric(h, 'security_incident_duty_due_seconds')).breach_report).toBe(2 * 3600);
    h.clock.advance(1000);
    expect((await metric(h, 'security_incident_duty_due_seconds')).breach_report).toBeLessThan(7200);
    expect((await metric(h, 'security_incident_duty_breached_total')).breach_report).toBe(0);

    // 신고를 기록하면 남은 의무에서 빠지고, 피해구제 조치는 신고일부터 14일이다
    expect((await h.post(`${INCIDENTS}/${id}/determination`, c, { outcome: 'APPLICABLE', reason: '중대한 영향' })).statusCode).toBe(200);
    const reportedAt = h.clock.now();
    expect(await duties(h, a, id)).toMatchObject({ RELIEF_14D: null });
    for (const duty of ['KISA_REPORT_24H', 'USER_NOTICE']) expect((await h.post(`${INCIDENTS}/${id}/filings`, a, { duty, channel: 'KISA 전자민원', doneAt: iso(reportedAt), summary: '신고' })).statusCode).toBe(201);
    expect(await duties(h, a, id)).toMatchObject({ RELIEF_14D: iso(reportedAt + 14 * 24 * HOUR) });
    expect((await metric(h, 'security_incident_duty_due_seconds')).breach_report).toBeUndefined();
    expect((await h.post(`${INCIDENTS}/${id}/closure`, a)).statusCode).toBe(409);
    expect((await h.post(`${INCIDENTS}/${id}/filings`, a, { duty: 'RELIEF_14D', channel: '과학기술정보통신부', doneAt: iso(reportedAt), summary: '제출' })).statusCode).toBe(201);
    expect((await h.post(`${INCIDENTS}/${id}/closure`, a)).statusCode).toBe(200);
    expect((await h.alertList()).map((x) => x.resolvedAtMs)).toEqual([reportedAt]);
    expect((await metric(h, 'security_incident_open')).intrusion).toBe(0);
    // 신고·통지 기록이 감사 저장소에 남는다
    expect(h.chain.entries.map((e) => JSON.stringify(e.record)).filter((r) => r.includes('SECURITY_INCIDENT_FILING_RECORDED'))).toHaveLength(3);
  });

  test('C-T23 1,200명 유출은 통지와 신고의 72시간 기한이 함께 생기고, 800명·민감정보 없음·외부 접근 없음은 통지 기한만 생긴다', async () => {
    const h = await harness();
    const a = identity.ops('operator');
    const due = iso(NOW + 72 * HOUR);
    expect(await duties(h, a, await newIncident(h, a, { kind: 'PERSONAL_DATA', affectedCount: 1200 }))).toEqual({ SUBJECT_NOTICE_72H: due, PIPC_REPORT_72H: due });
    expect(await duties(h, a, await newIncident(h, a, { kind: 'PERSONAL_DATA', affectedCount: 800 }))).toEqual({ SUBJECT_NOTICE_72H: due });
  });

  test("C-T23 기한을 넘긴 의무는 누적 수로 남고 늦게 기록하거나 뒤에 '해당 없음'으로 판단해도 줄지 않는다(카운터가 줄면 헛경보가 난다)", async () => {
    const h = await harness();
    const a = identity.ops('operator');
    const c = identity.ops('commander');
    const late = await newIncident(h, a, { kind: 'PERSONAL_DATA', affectedCount: 800 });
    const notApplicable = await newIncident(h, a, { kind: 'PERSONAL_DATA', affectedCount: 800 });
    h.clock.advance(72 * HOUR);
    expect((await metric(h, 'security_incident_duty_breached_total')).personal_data_subject_notice).toBe(0);
    h.clock.advance(1);
    expect((await metric(h, 'security_incident_duty_breached_total')).personal_data_subject_notice).toBe(2);
    await h.post(`${INCIDENTS}/${late}/determination`, c, { outcome: 'APPLICABLE', reason: '유출' });
    // 한 시각을 기한 안으로 적어도 기한 뒤에 기록했다
    expect((await h.post(`${INCIDENTS}/${late}/filings`, a, { duty: 'SUBJECT_NOTICE_72H', channel: '이메일', doneAt: iso(NOW + HOUR), summary: '통지' })).statusCode).toBe(201);
    await h.post(`${INCIDENTS}/${notApplicable}/determination`, c, { outcome: 'NOT_APPLICABLE', reason: '유출 아님' });
    expect((await metric(h, 'security_incident_duty_breached_total')).personal_data_subject_notice).toBe(2);
    expect((await metric(h, 'security_incident_duty_due_seconds')).personal_data_subject_notice).toBeUndefined();
  });
});
