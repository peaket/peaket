// 실패한 뽑기의 다시 뽑기·제출 파일 내려받기 열람 기록 통합 시험(C-T78 ②③·C-T19 ① ⓒ, docs/features/control-tower.md §9 P7·§14,
// docs/data.md admin_data_access, 계획 docs/review/plans/F-03-8-ops-retry.md §5, 감독 결정 R-1~R-5).
//
// 무대(Docker가 필요하다. 없으면 건너뛰지 않고 실패한다. 잠금은 바깥에서 잡고, 컨테이너는 끝나면 rm -f -v로 지운다):
// - ops PostgreSQL 18(migrateOps) + 실제 DrizzleComplianceRecords·감사 체인·admin_data_access(앱 DB 조립)
// - moto S3·KMS: 실제 S3ComplianceDocumentBlobs(SSE-KMS)
// - 자료 주인 둘: identity·core의 실제 gRPC 처리기 + 메모리 저장소를 원본 경로로 가져와 루프백 포트에 올린다(앞쪽 authority-extraction.int.test.ts와 같은 꼴).
//   core는 실제 처리기를 감싸 down이면 UNAVAILABLE로 답한다(서버가 멈춘 것과 같은 원천 실패. 원천 포트 밖이라 ops 업무 로직 모킹이 아니다).
//   예매·결제·접속기록 원천은 이 시험의 항목(관련 게시물)에 쓰이지 않아 배선하지 않는다(ci에서는 missing으로만 남는다).
// - ops-svc 둘: createService + AppModule.register({ database, compliance: complianceExtractionFromEnv(시험 env)의 셈·추출기·파일 저장소 }).
//   정비 작업은 DataRequestExtractRetryJob(svc.app.get(DataRequests))을 만들어 runOnce()를 직접 부른다(타이머는 단위 시험 몫).
//   재인증은 identity 경계 가짜다. ops 쪽 업무 로직은 가짜가 없다.
import 'reflect-metadata';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import type * as grpc from '@grpc/grpc-js';
import { CreateKeyCommand, KMSClient } from '@aws-sdk/client-kms';
import { CreateBucketCommand, GetObjectCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import { createDatabase, createService, fakeClock, ProblemError, startGrpcServer, type Database, type StartedGrpcServer } from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { DataRequestExtractRetryJob } from '../src/jobs/data-request-extract-retry.js';
import { complianceExtractionFromEnv, DataRequests, DrizzleComplianceRecords, type AuthorityExtractionLog } from '../src/modules/compliance/index.js';
import { FakeIdentity, quiet } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import {
  AuthorityDataReads as IdentityReads,
  authorityDataHandlers as identityHandlers,
  identityAuthorityPackage,
  MemoryAuthorityAccounts,
} from '../../identity-svc/src/modules/authority-data/index.js';
import { AuthorityDataReads as CoreReads, authorityDataHandlers as coreHandlers, coreAuthorityPackage, MemoryAuthorityPosts } from '../../core-svc/src/modules/authority-data/index.js';

const MOTO_IMAGE = 'motoserver/moto:5.2.5';
const REGION = 'ap-northeast-2';
const BUCKET = 'peaket-it-compliance-retry';
const NOW = Date.parse('2026-12-05T03:00:00.000Z');
const HOUR = 3_600_000;
/** 선점 창 2분(감독 결정 R-2) + 1초 */
const PAST_CLAIM_WINDOW_MS = 2 * 60_000 + 1_000;
const TOKEN_A = `grpc-${randomUUID()}`;
const TOKEN_B = `http-${randomUUID()}`;
const CLIENT_IP = '203.0.113.60';

const P0 = Date.parse('2026-11-01T00:00:00.000Z');
const P3 = Date.parse('2026-12-01T00:00:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();
const at = (s: string) => new Date(s);

const T1 = 'a1000000-0000-4000-8000-000000000001';
const T2 = 'a1000000-0000-4000-8000-000000000003';
const T2_PHONE = '010-2222-3333';
const R1 = 'c3000000-0000-4000-8000-000000000001';
const R2 = 'c3000000-0000-4000-8000-000000000002';
const EVENT = 'd4000000-0000-4000-8000-000000000001';

const docker = (args: string[]) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 300_000 }).trim();
const ownerLog = { info: () => undefined, warn: () => undefined, error: () => undefined };
const quietLog: AuthorityExtractionLog = { info: () => undefined, warn: () => undefined };

const identity = new FakeIdentity();
const clock = fakeClock({ now: NOW });

class Reauth {
  readonly tokens = new Map<string, { accountId: string; sessionId: string; act: string; factors: string[] }>();
  issue(who: Record<string, string>): string {
    const token = `reauth-${randomUUID()}`;
    this.tokens.set(token, { accountId: who['x-user-id']!, sessionId: who['x-session-id']!, act: 'AUTHORITY_DATA', factors: ['password', 'totp', 'passkey'] });
    return token;
  }
  async verify(token: string | undefined, o: { sessionId: string; act: string }) {
    const v = token ? this.tokens.get(token) : undefined;
    if (!v || v.sessionId !== o.sessionId || v.act !== o.act) throw new ProblemError({ type: 'reauth-required', status: 403, title: '다시 인증해 주세요' });
    return { accountId: v.accountId, factors: v.factors };
  }
}
const reauth = new Reauth();

let pgc: PostgresContainer | undefined;
let moto = '';
let motoEndpoint = '';
let kmsKeyId = '';
let db: Database;
let adminDb: pg.Client;
let s3: S3Client;
let records: DrizzleComplianceRecords;
const servers: StartedGrpcServer[] = [];
let identityServer: StartedGrpcServer;
let coreServer: StartedGrpcServer;
/** core 원천이 멈췄는지(UNAVAILABLE로 답한다) */
let coreDown = false;
const closers: (() => Promise<void>)[] = [];
type Ops = Awaited<ReturnType<typeof createService>>;
let opsA: Ops;
let opsB: Ops;

const addr = (s: StartedGrpcServer) => `127.0.0.1:${s.port}`;

/** 시험 env로 조립한 ops-svc 하나(같은 DB·버킷·감사 체인을 쓴다) */
async function startOps(): Promise<Ops> {
  const x = complianceExtractionFromEnv(
    {
      PEAKET_ENV: 'ci',
      PEAKET_IDENTITY_GRPC_URL: addr(identityServer),
      PEAKET_CORE_GRPC_URL: addr(coreServer),
      PEAKET_COMPLIANCE_BUCKET: BUCKET,
      PEAKET_COMPLIANCE_KMS_KEY_ID: kmsKeyId,
      PEAKET_COMPLIANCE_S3_ENDPOINT: motoEndpoint,
      PEAKET_INTERNAL_GRPC_TOKEN: TOKEN_A,
      PEAKET_INTERNAL_TOKEN: TOKEN_B,
    },
    { clock, log: quietLog },
  );
  expect(x.missing).not.toContain('PEAKET_CORE_GRPC_URL');
  expect(x.missing).not.toContain('PEAKET_IDENTITY_GRPC_URL');
  expect(x.missing).not.toContain('PEAKET_COMPLIANCE_BUCKET');
  const svc = await createService({
    name: 'ops-svc-authority-extract-retry-it',
    module: AppModule.register({
      database: db,
      nowMs: NOW,
      background: false,
      compliance: { records, reauth, authorityData: x.counter, authorityExtractor: x.extractor, ...(x.documentBlobs ? { documentBlobs: x.documentBlobs } : {}) },
    }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
  });
  closers.push(async () => {
    await svc.close();
    x.close();
  });
  return svc;
}

const jobOf = (svc: Ops) => new DataRequestExtractRetryJob(svc.app.get(DataRequests), svc.logger);

async function serve(definition: grpc.ServiceDefinition, handlers: grpc.UntypedServiceImplementation): Promise<StartedGrpcServer> {
  const s = await startGrpcServer({ host: '127.0.0.1', port: 0, profile: 'service', services: [{ definition, handlers }] });
  servers.push(s);
  return s;
}

/** 실제 단항 처리기를 감싸, isDown()이면 UNAVAILABLE(14)로 답한다 */
function switchable(real: grpc.UntypedServiceImplementation, isDown: () => boolean): grpc.UntypedServiceImplementation {
  const out: grpc.UntypedServiceImplementation = {};
  for (const [name, handler] of Object.entries(real)) {
    const unary = handler as grpc.handleUnaryCall<unknown, unknown>;
    out[name] = (call: grpc.ServerUnaryCall<unknown, unknown>, cb: grpc.sendUnaryData<unknown>) => {
      if (isDown()) cb({ code: 14, details: 'core down' }, null);
      else unary(call, cb);
    };
  }
  return out;
}

beforeAll(async () => {
  vi.stubEnv('AWS_ACCESS_KEY_ID', 'test');
  vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'test');
  vi.stubEnv('AWS_REGION', REGION);
  const prefix = process.env.PEAKET_TEST_CONTAINER_PREFIX ?? 'ops-svc-';
  pgc = await startPostgres();
  await migrateOps(pgc.url);
  db = createDatabase({ url: pgc.url, applicationName: 'ops-svc-authority-extract-retry-it' });
  adminDb = new pg.Client({ connectionString: pgc.url });
  await adminDb.connect();
  records = new DrizzleComplianceRecords(db);

  moto = docker(['run', '-d', '--rm', '--name', `${prefix}moto-retry-${Math.random().toString(36).slice(2, 8)}`, '-p', '127.0.0.1::5000', MOTO_IMAGE]);
  const mapped = docker(['port', moto, '5000/tcp']).split('\n')[0]!;
  motoEndpoint = `http://127.0.0.1:${mapped.slice(mapped.lastIndexOf(':') + 1)}`;
  s3 = new S3Client({ endpoint: motoEndpoint, region: REGION, forcePathStyle: true, credentials: { accessKeyId: 'test', secretAccessKey: 'test' } });
  const kms = new KMSClient({ endpoint: motoEndpoint, region: REGION, credentials: { accessKeyId: 'test', secretAccessKey: 'test' } });
  // moto는 준비 신호가 없다. 버킷 만들기가 될 때까지 다시 해 본다(조건 대기, 앞쪽 시험과 같은 꼴)
  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      await s3.send(new CreateBucketCommand({ Bucket: BUCKET }));
      break;
    } catch (e) {
      if (Date.now() > deadline) throw e;
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  kmsKeyId = (await kms.send(new CreateKeyCommand({ Description: 'peaket-compliance-retry-it' }))).KeyMetadata!.KeyId!;

  identityServer = await serve(
    identityAuthorityPackage().AuthorityDataService.service,
    identityHandlers(
      {
        reads: new IdentityReads(
          new MemoryAuthorityAccounts({
            accounts: [
              { id: T1, email: 't1@example.com', phone: '010-1111-0000', savedBookerName: '홍길동', createdAt: at('2025-01-02T00:00:00.000Z'), status: 'ACTIVE', mergedIntoAccountId: null },
              { id: T2, email: 't2@example.com', phone: T2_PHONE, savedBookerName: '최전화', createdAt: at('2025-03-02T00:00:00.000Z'), status: 'ACTIVE', mergedIntoAccountId: null },
            ],
            merges: [],
          }),
        ),
      },
      { log: ownerLog, internalToken: TOKEN_A },
    ),
  );
  coreServer = await serve(
    coreAuthorityPackage().AuthorityDataService.service,
    switchable(
      coreHandlers(
        {
          reads: new CoreReads(
            new MemoryAuthorityPosts([
              { id: R1, accountId: T1, eventId: EVENT, body: '후기 하나', status: 'VISIBLE', createdAt: at('2026-11-14T00:00:00.000Z') },
              { id: R2, accountId: T2, eventId: EVENT, body: '후기 둘', status: 'VISIBLE', createdAt: at('2026-11-15T00:00:00.000Z') },
            ]),
          ),
        },
        { log: ownerLog, internalToken: TOKEN_B },
      ),
      () => coreDown,
    ),
  );

  opsA = await startOps();
  opsB = await startOps();
}, 300_000);

afterAll(async () => {
  for (const c of closers.splice(0).reverse()) await c().catch(() => undefined);
  for (const s of servers.splice(0)) await s.close().catch(() => undefined);
  await adminDb?.end().catch(() => undefined);
  await db?.close().catch(() => undefined);
  pgc?.stop();
  if (moto) {
    try {
      docker(['rm', '-f', '-v', moto]);
    } catch {
      // 이미 멈췄다
    }
  }
  vi.unstubAllEnvs();
});

// ── HTTP 도우미 ──
const post = (svc: Ops, url: string, who: Record<string, string>, payload: unknown = {}, extra: Record<string, string> = {}) =>
  svc.http.inject({ method: 'POST', url, headers: { ...who, 'content-type': 'application/json', 'idempotency-key': randomUUID(), ...extra }, payload: JSON.stringify(payload) });
const json = (r: { payload: string }) => JSON.parse(r.payload) as Record<string, unknown>;
const BASE = '/v1/ops/compliance/data-requests';
const ITEMS = ['POSTS'];

/** 접수 → 추출 요청 → 다른 commander 승인. 승인 응답의 상태를 돌려준다 */
async function approvedThrough(svc: Ops, subjects: { kind: string; value: string }[] = [{ kind: 'ACCOUNT_ID', value: T1 }], o: { fileSource?: 'EVIDENCE_BUNDLE'; dueInMs?: number } = {}) {
  const operator = identity.ops('operator');
  const commander = identity.ops('commander');
  const created = await post(svc, BASE, operator, {
    requester: 'AGENCY',
    agencyName: '한국콘텐츠진흥원',
    kind: 'REPORT',
    receivedAt: iso(clock.now() - HOUR),
    dueAt: iso(clock.now() + (o.dueInMs ?? 72 * HOUR)),
    legalBasis: '공연법 제4조의3',
    purpose: '부정 판매 조사',
    subjects,
    dataItems: ITEMS,
    periodFrom: iso(P0),
    periodTo: iso(P3),
    checklist: { legalBasisChecked: true, purposeChecked: true, scopeChecked: true, dueChecked: true, courtWarrantAttached: false },
  });
  expect(created.statusCode, created.payload).toBe(201);
  const id = json(created).requestId as string;
  const requested = await post(svc, `${BASE}/${id}/extraction-requests`, operator, { dataItems: ITEMS, reason: '필요 최소 범위 CT78' }, { 'x-reauth-token': reauth.issue(operator) });
  expect(requested.statusCode, requested.payload).toBe(202);
  const approved = await post(svc, `${BASE}/${id}/approvals`, commander, o.fileSource ? { fileSource: o.fileSource } : {}, { 'x-reauth-token': reauth.issue(commander) });
  expect(approved.statusCode, approved.payload).toBe(200);
  return { id, operator, status: json(approved).status as string };
}

async function objectsOf(requestId: string): Promise<string[]> {
  const out = await s3.send(new ListObjectsV2Command({ Bucket: BUCKET, Prefix: `compliance/data-requests/${requestId}/` }));
  return (out.Contents ?? []).map((o) => o.Key!);
}
async function objectBytes(key: string): Promise<Buffer> {
  const out = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }));
  return Buffer.from(await out.Body!.transformToByteArray());
}
const sha256Hex = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const count = async (sql: string, params: unknown[]) => (await adminDb.query<{ n: number }>(sql, params)).rows[0]!.n;
const statusOf = async (id: string) => (await adminDb.query<{ status: string }>('select status from data_request where id = $1', [id])).rows[0]!.status;
const extractedAudits = (id: string) => count("select count(*)::int as n from audit_chain where record_type = 'DATA_REQUEST_EXTRACTED' and record_id = $1", [id]);
const submissionRows = (id: string) =>
  adminDb.query<{ document_id: string; sha256: string; object_key: string }>(
    "select id::text as document_id, encode(sha256, 'hex') as sha256, object_key from compliance_document where owner_kind = 'DATA_REQUEST' and owner_id = $1 and kind = 'SUBMISSION_FILE'",
    [id],
  );

describe('실패한 뽑기의 다시 뽑기(실제 DB·S3)', () => {
  test('C-T78 ② core가 멈춘 채 승인하면 APPROVED·버킷 객체 0이고, core가 살아난 뒤 선점 창을 넘겨 정비 작업 runOnce를 돌리면 EXTRACTED·버킷 객체 하나·제출 파일 문서 행 하나·SHA-256 같음이다', async () => {
    coreDown = true;
    const { id } = await approvedThrough(opsA);
    expect(await statusOf(id)).toBe('APPROVED');
    expect(await objectsOf(id)).toEqual([]);
    expect((await submissionRows(id)).rows).toEqual([]);

    coreDown = false;
    clock.advance(PAST_CLAIM_WINDOW_MS);
    await jobOf(opsA).runOnce();

    expect(await statusOf(id)).toBe('EXTRACTED');
    const keys = await objectsOf(id);
    expect(keys).toHaveLength(1);
    const docs = (await submissionRows(id)).rows;
    expect(docs).toHaveLength(1);
    const stored = await objectBytes(keys[0]!);
    expect(docs[0]!.object_key).toBe(keys[0]);
    expect(docs[0]!.sha256).toBe(sha256Hex(stored));
    const recorded = (await adminDb.query<{ sha: string }>("select encode(submission_sha256, 'hex') as sha from data_request where id = $1", [id])).rows[0]!.sha;
    expect(recorded).toBe(sha256Hex(stored));
    expect(await extractedAudits(id)).toBe(1);
    expect((await adminDb.query<{ decision: string }>('select decision from data_request_approval where request_id = $1', [id])).rows.map((r) => r.decision)).toEqual(['APPROVED']);
  }, 120_000);

  test('C-T78 ③ ops 서비스 둘(같은 DB·버킷)이 정비 작업 runOnce를 함께 돌려도 EXTRACTED 전이·감사 사건·버킷 객체·제출 파일 문서가 각각 하나다', async () => {
    coreDown = true;
    const { id } = await approvedThrough(opsA);
    expect(await statusOf(id)).toBe('APPROVED');
    coreDown = false;
    clock.advance(PAST_CLAIM_WINDOW_MS);

    await Promise.all([jobOf(opsA).runOnce(), jobOf(opsB).runOnce()]);

    expect(await statusOf(id)).toBe('EXTRACTED');
    expect(await extractedAudits(id)).toBe(1);
    expect(await objectsOf(id)).toHaveLength(1);
    expect((await submissionRows(id)).rows).toHaveLength(1);
  }, 120_000);
});

describe('증거 묶음으로 내기로 한 요청은 다시 뽑지 않는다(ADR-0620)', () => {
  test('FX-T20 C-T78 다시 뽑기와 머문 건수는 증거 묶음을 기다리는 요청만 빼고, 고르는 칸이 없던 때의 승인은 그대로 센다', async () => {
    coreDown = true;
    const waiting = await approvedThrough(opsA, undefined, { fileSource: 'EVIDENCE_BUNDLE', dueInMs: 24 * HOUR });
    const stuck = await approvedThrough(opsA);
    const old = await approvedThrough(opsA);
    await adminDb.query("update data_request set extraction_scope = extraction_scope - 'fileSource' where id = $1", [old.id]);
    const scopes = await adminDb.query<{ source: string | null }>("select extraction_scope ->> 'fileSource' as source from data_request where id = any($1::uuid[]) order by array_position($1::uuid[], id)", [[waiting.id, stuck.id, old.id]]);
    expect(scopes.rows.map((r) => r.source)).toEqual(['EVIDENCE_BUNDLE', 'EXTRACTION', null]);

    // 제출 기한은 묶음을 기다리는 요청도 지켜야 하므로 가장 이른 기한에는 넣는다
    const approvedAt = clock.now();
    expect(await records.approvedExtractionBacklog()).toEqual({ count: 2, oldestApprovedAtMs: approvedAt, earliestDueAtMs: approvedAt + 24 * HOUR });

    coreDown = false;
    clock.advance(PAST_CLAIM_WINDOW_MS);
    // 기한이 가장 이른 묶음 요청이 한 자리를 차지해 뒤의 요청을 막지 않는다
    expect(await opsA.app.get(DataRequests).retryExtractions({ limit: 1 })).toEqual({ picked: 1, extracted: 1, failed: 0 });
    await jobOf(opsA).runOnce();
    expect(await Promise.all([waiting.id, stuck.id, old.id].map(statusOf))).toEqual(['APPROVED', 'EXTRACTED', 'EXTRACTED']);
    expect(await objectsOf(waiting.id)).toEqual([]);
    expect(await records.approvedExtractionBacklog()).toMatchObject({ count: 0, earliestDueAtMs: approvedAt + 24 * HOUR });
  }, 120_000);
});

describe('C-T19 ① ⓒ 제출 파일 내려받기의 열람 기록(DB 조립)', () => {
  test('C-T19 ① ⓒ DB 조립에서 제출 파일을 내려받으면 admin_data_access 행 하나(DATA_EXPORT·DATA_REQUEST·접속지)와 그 행의 체인 기록 하나가 남고, 행 filter에 대상자 값이 없다', async () => {
    coreDown = false;
    const { id, operator, status } = await approvedThrough(opsA, [
      { kind: 'ACCOUNT_ID', value: T1 },
      { kind: 'PHONE', value: T2_PHONE },
    ]);
    expect(status).toBe('EXTRACTED');
    const doc = (await submissionRows(id)).rows[0]!;

    const r = await opsA.http.inject({ method: 'GET', url: `/v1/ops/compliance/documents/${doc.document_id}`, headers: operator, remoteAddress: CLIENT_IP });
    expect(r.statusCode, r.payload).toBe(200);
    expect(sha256Hex(r.rawPayload)).toBe(doc.sha256);

    const rows = (
      await adminDb.query<{ id: string; admin_account_id: string; actor_role: string; action: string; target_kind: string; source_ip: string; source_service: string; format: string; target_count: number; filter: string }>(
        "select id::text as id, admin_account_id::text as admin_account_id, actor_role, action, target_kind, host(source_ip) as source_ip, source_service, format, target_count, filter::text as filter from admin_data_access where filter->>'requestId' = $1",
        [id],
      )
    ).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      admin_account_id: operator['x-user-id'],
      actor_role: 'operator',
      action: 'DATA_EXPORT',
      target_kind: 'DATA_REQUEST',
      source_ip: CLIENT_IP,
      source_service: 'ops-svc',
      format: 'CSV',
      target_count: 2,
    });
    expect(JSON.parse(rows[0]!.filter)).toMatchObject({ requestId: id, documentId: doc.document_id });
    for (const secret of [T1, T2_PHONE, '01022223333']) expect({ secret, found: rows[0]!.filter.includes(secret) }).toEqual({ secret, found: false });
    expect(await count("select count(*)::int as n from audit_chain where record_type = 'ADMIN_DATA_ACCESS_RECORDED' and record_id = $1", [rows[0]!.id])).toBe(1);
  }, 120_000);
});
