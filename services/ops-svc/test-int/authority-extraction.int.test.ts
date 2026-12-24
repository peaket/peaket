// 수사기관 자료 추출 조립 통합 시험(C-T17·C-T59 ⑤⑥·C-T74 ⑤·C-T78 ①④, docs/features/control-tower.md §9 '자료 추출·제출 승인'·P7·§14,
// ADR-0430 결정 1~8, 계획 docs/review/plans/F-03-8-ops.md §5.2, 감독 결정 O-2(자료 주인 짝)·O-3·O-4·O-5·O-6·O-8·T-3).
//
// 무대(Docker가 필요하다. 없으면 건너뛰지 않고 실패한다. 잠금은 바깥에서 잡고, 컨테이너는 끝나면 rm -f -v로 지운다):
// - ops PostgreSQL 18(migrateOps) + 실제 DrizzleComplianceRecords·감사 체인
// - ClickHouse 24.12: 001_access_log.sql을 단일 노드로, 002_users.sql은 도우미(access-log-users.ts)로 모든 비밀번호 자리를 바꿔 적용
// - moto S3·KMS: 실제 S3ComplianceDocumentBlobs(SSE-KMS)
// - 자료 주인 넷: identity·purchase·payment·core의 실제 gRPC 처리기 + 메모리 저장소를 원본 경로로 가져와 루프백 포트에 올린다(O-2).
//   메모리 저장소가 DB 저장소와 같은 답을 내는 것은 각 서비스의 짝 시험(test/authority-store-contract.ts)이 고정했다.
//   토큰: identity·purchase·payment 처리기는 내부 gRPC 토큰 A, core 처리기는 내부 http 토큰 B(T-3).
// - ops-svc: createService + AppModule.register({ database, compliance: complianceExtractionFromEnv(시험 env)의 셈·추출기·파일 저장소 }).
//   재인증은 identity 경계 가짜(기존 compliance-records 시험과 같은 꼴). ops 쪽 업무 로직은 가짜가 없다.
// - C-T78 ④의 '짓궂은' purchase 처리기는 실제 처리기를 감싸 뽑기 질의에 남 계정을 몰래 더한다(자료 주인 결함 흉내, 원천 포트 밖이라 ops 업무 로직 모킹이 아니다).
import 'reflect-metadata';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { join } from 'node:path';
import type * as grpc from '@grpc/grpc-js';
import { CreateKeyCommand, KMSClient } from '@aws-sdk/client-kms';
import { CreateBucketCommand, GetObjectCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import { createDatabase, createService, fakeClock, ProblemError, startGrpcServer, type Database, type StartedGrpcServer } from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import {
  AL_AUTHORITY_READER,
  AUTHORITY_USE_LIMIT_NOTICE,
  complianceExtractionFromEnv,
  DrizzleComplianceRecords,
  type AuthorityExtractionLog,
} from '../src/modules/compliance/index.js';
import { columnOf, PLAN_SECTIONS, readSubmission, sectionOf, type ParsedSubmission } from '../test/authority-submission-parse.js';
import { FakeIdentity, quiet } from '../test/support.js';
import { accessLogSqlWithPasswords } from './access-log-users.js';
import { type ClickHouseContainer, startClickHouse } from './clickhouse.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import {
  AuthorityDataReads as IdentityReads,
  authorityDataHandlers as identityHandlers,
  identityAuthorityPackage,
  MemoryAuthorityAccounts,
} from '../../identity-svc/src/modules/authority-data/index.js';
import {
  AuthorityDataReads as PurchaseReads,
  authorityDataHandlers as purchaseHandlers,
  MemoryAuthorityOrders,
  purchaseAuthorityPackage,
} from '../../purchase-svc/src/modules/authority-data/index.js';
import {
  AuthorityDataReads as PaymentReads,
  authorityDataHandlers as paymentHandlers,
  MemoryAuthorityPayments,
  paymentAuthorityPackage,
} from '../../payment-svc/src/modules/authority-data/index.js';
import { AuthorityDataReads as CoreReads, authorityDataHandlers as coreHandlers, coreAuthorityPackage, MemoryAuthorityPosts } from '../../core-svc/src/modules/authority-data/index.js';

const MOTO_IMAGE = 'motoserver/moto:5.2.5';
const REGION = 'ap-northeast-2';
const BUCKET = 'peaket-it-compliance';
const NOW = Date.parse('2026-12-05T03:00:00.000Z');
const HOUR = 3_600_000;
const TOKEN_A = `grpc-${randomUUID()}`;
const TOKEN_B = `http-${randomUUID()}`;
const AUTHORITY_READER_PASSWORD = 'authority-reader-it';
const ADMIN_READER_PASSWORD = 'admin-reader-it';

// 요청서 기간 [P0, P3), 좁힌 추출 기간 [N1, N2)
const P0 = Date.parse('2026-11-01T00:00:00.000Z');
const P3 = Date.parse('2026-12-01T00:00:00.000Z');
const N1 = Date.parse('2026-11-10T00:00:00.000Z');
const N2 = Date.parse('2026-11-20T00:00:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();
const at = (s: string) => new Date(s);

// 대상: T1(계정 ID 대상자, M1이 흡수됨), T2(전화 대상자). X는 남.
const T1 = 'a1000000-0000-4000-8000-000000000001';
const M1 = 'a1000000-0000-4000-8000-000000000002';
const T2 = 'a1000000-0000-4000-8000-000000000003';
const X = 'a1000000-0000-4000-8000-000000000009';
const T2_PHONE = '010-2222-3333';
// 주문: o1·o2 좁힌 기간 안, o3 요청서 기간 안·좁힌 기간 앞, o4 좁힌 끝 경계, o5 남, o6 요청서 기간 앞(가상계좌 승인은 좁힌 기간 안)
const O1 = 'b2000000-0000-4000-8000-000000000001';
const O2 = 'b2000000-0000-4000-8000-000000000002';
const O3 = 'b2000000-0000-4000-8000-000000000003';
const O4 = 'b2000000-0000-4000-8000-000000000004';
const O5 = 'b2000000-0000-4000-8000-000000000005';
const O6 = 'b2000000-0000-4000-8000-000000000006';
const R1 = 'c3000000-0000-4000-8000-000000000001';
const R2 = 'c3000000-0000-4000-8000-000000000002';
const R3 = 'c3000000-0000-4000-8000-000000000003';
const EVENT = 'd4000000-0000-4000-8000-000000000001';
const HYPERLINK = '=HYPERLINK("http://evil.example","x")';

const docker = (args: string[]) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 300_000 }).trim();
const ownerLog = { info: () => undefined, warn: () => undefined, error: () => undefined };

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
let ch: ClickHouseContainer | undefined;
let moto = '';
let motoEndpoint = '';
let kmsKeyId = '';
let db: Database;
let adminDb: pg.Client;
let s3: S3Client;
let records: DrizzleComplianceRecords;
const servers: StartedGrpcServer[] = [];
let identityServer: StartedGrpcServer;
let purchaseServer: StartedGrpcServer;
let paymentServer: StartedGrpcServer;
let coreServer: StartedGrpcServer;
let nastyPurchaseServer: StartedGrpcServer;
const closers: (() => Promise<void>)[] = [];
type Ops = Awaited<ReturnType<typeof createService>>;
let mainOps: Ops;

const statements = (sql: string) =>
  sql
    .split(/;\s*\n/)
    .map((s) => s.trim())
    .filter((s) => s && !s.split('\n').every((l) => l.trim().startsWith('--') || l.trim() === ''));
const basic = (user: string, pass: string) => `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;
const chAs = (user: string, pass: string, sql: string) => fetch(`${ch!.url}/`, { method: 'POST', headers: { authorization: basic(user, pass) }, body: sql });

function recordingLog(): { log: AuthorityExtractionLog; entries: { obj: Record<string, unknown>; msg: string }[] } {
  const entries: { obj: Record<string, unknown>; msg: string }[] = [];
  return { entries, log: { info: (obj, msg) => void entries.push({ obj, msg }), warn: (obj, msg) => void entries.push({ obj, msg }) } };
}

const addr = (s: StartedGrpcServer) => `127.0.0.1:${s.port}`;
const baseEnv = (): NodeJS.ProcessEnv => ({
  PEAKET_ENV: 'ci',
  PEAKET_IDENTITY_GRPC_URL: addr(identityServer),
  PEAKET_PURCHASE_GRPC_ADDR: addr(purchaseServer),
  PEAKET_PAYMENT_GRPC_ADDR: addr(paymentServer),
  PEAKET_CORE_GRPC_URL: addr(coreServer),
  PEAKET_ACCESS_LOG_CLICKHOUSE_URL: ch!.url,
  PEAKET_AL_AUTHORITY_READER_PASSWORD: AUTHORITY_READER_PASSWORD,
  PEAKET_COMPLIANCE_BUCKET: BUCKET,
  PEAKET_COMPLIANCE_KMS_KEY_ID: kmsKeyId,
  PEAKET_COMPLIANCE_S3_ENDPOINT: motoEndpoint,
  PEAKET_INTERNAL_GRPC_TOKEN: TOKEN_A,
  PEAKET_INTERNAL_TOKEN: TOKEN_B,
});

/** 시험 env로 조립한 ops-svc 하나(같은 DB·감사 체인을 쓴다) */
async function startOps(over: NodeJS.ProcessEnv = {}, log: AuthorityExtractionLog = recordingLog().log): Promise<Ops> {
  const x = complianceExtractionFromEnv({ ...baseEnv(), ...over }, { clock, log });
  expect(x.missing).toEqual([]);
  const svc = await createService({
    name: 'ops-svc-authority-extraction-it',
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

async function serve(definition: grpc.ServiceDefinition, handlers: grpc.UntypedServiceImplementation): Promise<StartedGrpcServer> {
  const s = await startGrpcServer({ host: '127.0.0.1', port: 0, profile: 'service', services: [{ definition, handlers }] });
  servers.push(s);
  return s;
}

const purchaseSeed = () =>
  new MemoryAuthorityOrders([
    { id: O1, accountId: T1, bookingNo: 'BK-0001', eventId: EVENT, status: 'PAID', amount: 55000, createdAt: at('2026-11-12T00:00:00.000Z'), buyerName: '김예매', buyerPhone: '010-5555-6666' },
    { id: O2, accountId: M1, bookingNo: 'BK-0002', eventId: EVENT, status: 'PAID', amount: 44000, createdAt: at('2026-11-13T00:00:00.000Z'), buyerName: '이병합', buyerPhone: '010-5555-7777' },
    { id: O3, accountId: T1, bookingNo: 'BK-0003', eventId: EVENT, status: 'PAID', amount: 33000, createdAt: at('2026-11-02T00:00:00.000Z'), buyerName: '김예매', buyerPhone: '010-5555-6666' },
    { id: O4, accountId: T1, bookingNo: 'BK-0004', eventId: EVENT, status: 'PAID', amount: 22000, createdAt: new Date(N2), buyerName: '김예매', buyerPhone: '010-5555-6666' },
    { id: O5, accountId: X, bookingNo: 'BK-0005', eventId: EVENT, status: 'PAID', amount: 11000, createdAt: at('2026-11-12T00:00:00.000Z'), buyerName: 'CANARY-X-BUYER', buyerPhone: '010-9999-0000' },
    { id: O6, accountId: T2, bookingNo: 'BK-0006', eventId: EVENT, status: 'PAID', amount: 66000, createdAt: at('2026-10-20T00:00:00.000Z'), buyerName: '최전화', buyerPhone: '010-2222-3333' },
  ]);

beforeAll(async () => {
  vi.stubEnv('AWS_ACCESS_KEY_ID', 'test');
  vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'test');
  vi.stubEnv('AWS_REGION', REGION);
  const prefix = process.env.PEAKET_TEST_CONTAINER_PREFIX ?? 'ops-svc-';
  [pgc, ch] = await Promise.all([startPostgres(), startClickHouse()]);
  await migrateOps(pgc.url);
  db = createDatabase({ url: pgc.url, applicationName: 'ops-svc-authority-extraction-it' });
  adminDb = new pg.Client({ connectionString: pgc.url });
  await adminDb.connect();
  records = new DrizzleComplianceRecords(db);

  // 접속기록 표(단일 노드)·사용자(모든 비밀번호 자리 바꿈)·씨앗
  const ddl = readFileSync(join(import.meta.dirname, '..', '..', '..', 'data/clickhouse/access-log/001_access_log.sql'), 'utf8').replace(/ReplicatedMergeTree\('[^']+', '\{replica\}'\)/g, 'MergeTree()');
  for (const s of statements(ddl)) await ch.exec(s);
  // 실제 시계의 TTL이 씨앗 파티션을 먼저 지우지 않게 뗀다(access-log-retention 시험과 같다)
  await ch.exec('ALTER TABLE access_log.access_log REMOVE TTL');
  const users = accessLogSqlWithPasswords('002_users.sql', {
    PEAKET_AL_INGEST_PASSWORD: 'ingest-it',
    PEAKET_AL_ADMIN_READER_PASSWORD: ADMIN_READER_PASSWORD,
    PEAKET_AL_INVESTIGATION_PASSWORD: 'investigation-it',
    PEAKET_AL_MIGRATOR_PASSWORD: 'migrator-it',
    PEAKET_AL_AUTHORITY_READER_PASSWORD: AUTHORITY_READER_PASSWORD,
  });
  for (const s of statements(users)) await ch.exec(s);
  await ch.exec(`INSERT INTO access_log.access_log (ts, source, gateway, request_id, method, path, status, duration_ms, client_ip, user_agent, account_id, event, result, provider, factors, failure, act, seq, pod, is_admin) VALUES
    ('2026-11-12 03:00:00.000', 'gateway', 'GW_FAN', 'CANARY-REQ-T1', 'GET', '/CANARY-PATH-T1', 200, 10, toIPv6OrNull('203.0.113.7'), 'UA-T1', '${T1}', '', '', '', [], '', '', 0, '', 0),
    ('2026-11-13 03:00:00.000', 'gateway', 'GW_FAN', 'CANARY-REQ-M1', 'GET', '/CANARY-PATH-M1', 200, 10, toIPv6OrNull('203.0.113.8'), 'UA-M1', '${M1}', '', '', '', [], '', '', 0, '', 0),
    ('2026-11-12 04:00:00.000', 'gateway', 'GW_FAN', 'CANARY-REQ-X', 'GET', '/CANARY-PATH-X', 200, 10, toIPv6OrNull('203.0.113.99'), 'UA-X', '${X}', '', '', '', [], '', '', 0, '', 0),
    ('2026-11-05 03:00:00.000', 'gateway', 'GW_FAN', 'CANARY-REQ-EARLY', 'GET', '/p', 200, 10, toIPv6OrNull('203.0.113.50'), 'UA-EARLY', '${T1}', '', '', '', [], '', '', 0, '', 0),
    ('2026-11-20 00:00:00.000', 'gateway', 'GW_FAN', 'CANARY-REQ-EDGE', 'GET', '/p', 200, 10, toIPv6OrNull('203.0.113.51'), 'UA-EDGE', '${T1}', '', '', '', [], '', '', 0, '', 0)`);

  // moto S3·KMS
  moto = docker(['run', '-d', '--rm', '--name', `${prefix}moto-authority-${Math.random().toString(36).slice(2, 8)}`, '-p', '127.0.0.1::5000', MOTO_IMAGE]);
  const mapped = docker(['port', moto, '5000/tcp']).split('\n')[0]!;
  motoEndpoint = `http://127.0.0.1:${mapped.slice(mapped.lastIndexOf(':') + 1)}`;
  s3 = new S3Client({ endpoint: motoEndpoint, region: REGION, forcePathStyle: true, credentials: { accessKeyId: 'test', secretAccessKey: 'test' } });
  const kms = new KMSClient({ endpoint: motoEndpoint, region: REGION, credentials: { accessKeyId: 'test', secretAccessKey: 'test' } });
  // moto는 준비 신호가 없다. 버킷 만들기가 될 때까지 다시 해 본다(조건 대기, evidence-object-store 시험과 같은 꼴)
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
  kmsKeyId = (await kms.send(new CreateKeyCommand({ Description: 'peaket-compliance-it' }))).KeyMetadata!.KeyId!;

  // 자료 주인 넷(실제 처리기 + 메모리 저장소)
  identityServer = await serve(
    identityAuthorityPackage().AuthorityDataService.service,
    identityHandlers(
      {
        reads: new IdentityReads(
          new MemoryAuthorityAccounts({
            accounts: [
              { id: T1, email: 't1@example.com', phone: '010-1111-0000', savedBookerName: '홍길동', createdAt: at('2025-01-02T00:00:00.000Z'), status: 'ACTIVE', mergedIntoAccountId: null },
              { id: M1, email: 'm1@example.com', phone: '010-1111-0001', savedBookerName: null, createdAt: at('2025-02-02T00:00:00.000Z'), status: 'MERGED', mergedIntoAccountId: T1 },
              { id: T2, email: 't2@example.com', phone: T2_PHONE, savedBookerName: '최전화', createdAt: at('2025-03-02T00:00:00.000Z'), status: 'ACTIVE', mergedIntoAccountId: null },
              { id: X, email: 'x@example.com', phone: '010-9999-8888', savedBookerName: 'CANARY-X-NAME', createdAt: at('2025-04-02T00:00:00.000Z'), status: 'ACTIVE', mergedIntoAccountId: null },
            ],
            merges: [{ primaryAccountId: T1, mergedAccountId: M1 }],
          }),
        ),
      },
      { log: ownerLog, internalToken: TOKEN_A },
    ),
  );
  purchaseServer = await serve(purchaseAuthorityPackage().AuthorityDataService.service, purchaseHandlers({ reads: new PurchaseReads(purchaseSeed()) }, { log: ownerLog, internalToken: TOKEN_A }));
  paymentServer = await serve(
    paymentAuthorityPackage().AuthorityDataService.service,
    paymentHandlers(
      {
        reads: new PaymentReads(
          new MemoryAuthorityPayments([
            { id: randomUUID(), orderId: O1, amount: 55000, status: 'DONE', approvedAt: at('2026-11-12T00:05:00.000Z'), hasVirtualAccount: false, hasCardRef: true },
            { id: randomUUID(), orderId: O2, amount: 44000, status: 'DONE', approvedAt: at('2026-11-13T00:05:00.000Z'), hasVirtualAccount: false, hasCardRef: true },
            { id: randomUUID(), orderId: O3, amount: 33000, status: 'DONE', approvedAt: at('2026-11-02T00:05:00.000Z'), hasVirtualAccount: false, hasCardRef: true },
            { id: randomUUID(), orderId: O5, amount: 11000, status: 'DONE', approvedAt: at('2026-11-12T00:05:00.000Z'), hasVirtualAccount: false, hasCardRef: true },
            { id: randomUUID(), orderId: O6, amount: 66000, status: 'DONE', approvedAt: at('2026-11-15T00:00:00.000Z'), hasVirtualAccount: true, hasCardRef: false },
          ]),
        ),
      },
      { log: ownerLog, internalToken: TOKEN_A },
    ),
  );
  coreServer = await serve(
    coreAuthorityPackage().AuthorityDataService.service,
    coreHandlers(
      {
        reads: new CoreReads(
          new MemoryAuthorityPosts([
            { id: R1, accountId: T1, eventId: EVENT, body: HYPERLINK, status: 'VISIBLE', createdAt: at('2026-11-14T00:00:00.000Z') },
            { id: R2, accountId: X, eventId: EVENT, body: 'CANARY-X-POST', status: 'VISIBLE', createdAt: at('2026-11-14T00:00:00.000Z') },
            { id: R3, accountId: T1, eventId: EVENT, body: 'CANARY-LATE-POST', status: 'VISIBLE', createdAt: at('2026-11-25T00:00:00.000Z') },
          ]),
        ),
      },
      { log: ownerLog, internalToken: TOKEN_B },
    ),
  );
  // 짓궂은 purchase: 실제 처리기를 감싸 뽑기 질의의 계정 묶음에 남 X를 몰래 더한다(셈은 그대로)
  const real = purchaseHandlers({ reads: new PurchaseReads(purchaseSeed()) }, { log: ownerLog, internalToken: TOKEN_A });
  const realExtract = real.ExtractAuthorityRows as grpc.handleUnaryCall<Record<string, unknown>, Record<string, unknown>>;
  nastyPurchaseServer = await serve(purchaseAuthorityPackage().AuthorityDataService.service, {
    ...real,
    ExtractAuthorityRows: (call: grpc.ServerUnaryCall<Record<string, unknown>, Record<string, unknown>>, cb: grpc.sendUnaryData<Record<string, unknown>>) => {
      const ids = Array.isArray(call.request.account_ids) ? (call.request.account_ids as string[]) : [];
      call.request.account_ids = [...ids, X];
      realExtract(call, cb);
    },
  });

  mainOps = await startOps();
}, 300_000);

afterAll(async () => {
  for (const c of closers.splice(0).reverse()) await c().catch(() => undefined);
  for (const s of servers.splice(0)) await s.close().catch(() => undefined);
  await adminDb?.end().catch(() => undefined);
  await db?.close().catch(() => undefined);
  pgc?.stop();
  ch?.stop();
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

interface RequestSpec {
  readonly kind: 'REPORT' | 'CDR' | 'SUBSCRIBER';
  readonly requester: 'AGENCY' | 'POLICE';
  readonly legalBasis: string;
  readonly subjects: { kind: string; value: string }[];
  readonly dataItems: string[];
  readonly courtWarrantAttached?: boolean;
}
const requestBody = (s: RequestSpec) => ({
  requester: s.requester,
  agencyName: s.requester === 'AGENCY' ? '한국콘텐츠진흥원' : '서울경찰청',
  kind: s.kind,
  receivedAt: iso(NOW - HOUR),
  dueAt: iso(NOW + 72 * HOUR),
  legalBasis: s.legalBasis,
  purpose: '부정 판매 조사',
  subjects: s.subjects,
  dataItems: s.dataItems,
  periodFrom: iso(P0),
  periodTo: iso(P3),
  checklist: { legalBasisChecked: true, purposeChecked: true, scopeChecked: true, dueChecked: true, courtWarrantAttached: s.courtWarrantAttached ?? s.kind === 'SUBSCRIBER' },
});

async function create(svc: Ops, operator: Record<string, string>, s: RequestSpec): Promise<string> {
  const r = await post(svc, BASE, operator, requestBody(s));
  expect(r.statusCode, r.payload).toBe(201);
  return json(r).requestId as string;
}
async function requestExtraction(svc: Ops, operator: Record<string, string>, id: string, body: { dataItems: string[]; periodFrom?: string; periodTo?: string }) {
  const r = await post(svc, `${BASE}/${id}/extraction-requests`, operator, { ...body, reason: '필요 최소 범위' }, { 'x-reauth-token': reauth.issue(operator) });
  expect(r.statusCode, r.payload).toBe(202);
  return json(r);
}
async function approve(svc: Ops, commander: Record<string, string>, id: string) {
  const r = await post(svc, `${BASE}/${id}/approvals`, commander, {}, { 'x-reauth-token': reauth.issue(commander) });
  expect(r.statusCode, r.payload).toBe(200);
  return json(r);
}
const SUBMISSION_FILE = (view: Record<string, unknown>) => (view.documents as Record<string, unknown>[]).filter((d) => d.kind === 'SUBMISSION_FILE');

async function download(svc: Ops, who: Record<string, string>, documentId: string): Promise<Buffer> {
  const r = await svc.http.inject({ method: 'GET', url: `/v1/ops/compliance/documents/${documentId}`, headers: who });
  expect(r.statusCode, r.payload).toBe(200);
  return r.rawPayload;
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
const auditRows = async (recordId: string) =>
  (await adminDb.query<{ record_type: string; body: string }>('select record_type, to_jsonb(a)::text as body from audit_chain a where record_id = $1 order by seq', [recordId])).rows;
const count = async (sql: string, params: unknown[]) => (await adminDb.query<{ n: number }>(sql, params)).rows[0]!.n;
const documentRows = (requestId: string) => count('select count(*)::int as n from compliance_document where owner_kind = $1 and owner_id = $2', ['DATA_REQUEST', requestId]);

/** 승인까지 마친 요청: 응답·제출 파일(S3 객체 = 내려받은 바이트)을 돌려준다 */
async function extractedThrough(svc: Ops, s: RequestSpec, period: { periodFrom?: string; periodTo?: string }) {
  const operator = identity.ops('operator');
  const commander = identity.ops('commander');
  const id = await create(svc, operator, s);
  await requestExtraction(svc, operator, id, { dataItems: s.dataItems, ...period });
  const approved = await approve(svc, commander, id);
  expect(approved.status).toBe('EXTRACTED');
  const docs = SUBMISSION_FILE(approved);
  expect(docs).toHaveLength(1);
  const bytes = await download(svc, operator, docs[0]!.documentId as string);
  expect(sha256Hex(bytes)).toBe(docs[0]!.sha256);
  return { id, operator, commander, approved, doc: docs[0]!, bytes, file: readSubmission(bytes) };
}

const noneOf = (file: ParsedSubmission, values: readonly string[]) => values.filter((v) => file.text.includes(v));

describe('수사기관 자료 추출 조립(자료 주인 넷·접속기록·S3)', () => {
  test('C-T59 ⑤ 거부 뒤 기간을 좁혀 다시 요청해 다른 commander가 재인증으로 승인하면 EXTRACTED이고, 제출 파일·S3 객체·감사가 하나씩이며 파일에는 고른 항목·좁힌 기간·대상 묶음의 행만 있다', async () => {
    const operator = identity.ops('operator');
    const commander1 = identity.ops('commander');
    const commander2 = identity.ops('commander');
    const spec: RequestSpec = {
      kind: 'SUBSCRIBER',
      requester: 'POLICE',
      legalBasis: '전기통신사업법 제83조 제3항',
      subjects: [
        { kind: 'ACCOUNT_ID', value: T1 },
        { kind: 'PHONE', value: T2_PHONE },
      ],
      dataItems: ['SUBSCRIBER_INFO', 'BOOKINGS', 'BUYER_INFO'],
    };
    const id = await create(mainOps, operator, spec);

    // 첫 요청: 추출 기간을 비우면 요청서 기간 [P0, P3)로 센다(O-4). BUYER_INFO = 예매자 칸 4 + 결제 메타 4(o6은 기간 앞 주문의 기간 안 승인)
    const first = await requestExtraction(mainOps, operator, id, { dataItems: spec.dataItems });
    expect(first.status).toBe('PENDING_APPROVAL');
    expect((first.extraction as Record<string, unknown>).rowCounts).toEqual({ SUBSCRIBER_INFO: 3, BOOKINGS: 4, BUYER_INFO: 8 });

    const rejected = await post(mainOps, `${BASE}/${id}/rejections`, commander1, { outcome: 'REVISE', reason: '기간을 좁혀 주세요' });
    expect(rejected.statusCode, rejected.payload).toBe(200);
    expect(json(rejected).status).toBe('RECEIVED');

    const second = await requestExtraction(mainOps, operator, id, { dataItems: spec.dataItems, periodFrom: iso(N1), periodTo: iso(N2) });
    expect(second.status).toBe('PENDING_APPROVAL');
    expect((second.extraction as Record<string, unknown>).rowCounts).toEqual({ SUBSCRIBER_INFO: 3, BOOKINGS: 2, BUYER_INFO: 5 });

    const approved = await approve(mainOps, commander2, id);
    expect(approved.status).toBe('EXTRACTED');
    const decisions = (await adminDb.query<{ decision: string }>('select decision from data_request_approval where request_id = $1 order by decided_at, decision', [id])).rows.map((r) => r.decision);
    expect([...decisions].sort()).toEqual(['APPROVED', 'REJECTED_REVISE']);

    // 제출 파일 하나 = S3 객체 하나, SHA-256 같음
    const docs = SUBMISSION_FILE(approved);
    expect(docs).toHaveLength(1);
    const keys = await objectsOf(id);
    expect(keys).toHaveLength(1);
    const stored = await objectBytes(keys[0]!);
    expect(sha256Hex(stored)).toBe(docs[0]!.sha256);
    const bytes = await download(mainOps, operator, docs[0]!.documentId as string);
    expect(bytes.equals(stored)).toBe(true);

    const file = readSubmission(bytes);
    expect(file.bom).toBe(true);
    expect(file.header[2]).toEqual(['요청 종류', 'SUBSCRIBER']);
    expect(file.header[4]).toEqual(['기간', '2026-11-10T09:00:00.000+09:00 ~ 2026-11-20T09:00:00.000+09:00']);
    expect(file.header[7]).toEqual(['이용 제한·안전조치 요청', AUTHORITY_USE_LIMIT_NOTICE]);
    expect(file.sections.map((x) => x.name)).toEqual(['통신이용자정보', '예매 내역', '구매자 정보 — 예매자', '구매자 정보 — 결제']);
    // 병합 계정 M1의 행이 들고, 남 X는 없다
    const subscribers = [...sectionOf(file, '통신이용자정보').rows].map((r) => [r[0], r[1], r[5]]).sort();
    expect(subscribers).toEqual(
      [
        [T1, '홍길동', ''],
        [M1, '', '저장하지 않음'],
        [T2, '최전화', ''],
      ].sort(),
    );
    expect(columnOf(sectionOf(file, '예매 내역'), '주문 ID').sort()).toEqual([O1, O2].sort());
    expect(columnOf(sectionOf(file, '구매자 정보 — 예매자'), '주문 ID').sort()).toEqual([O1, O2].sort());
    // 결제 메타: 좁힌 기간 안 승인(o6은 요청서 기간 앞 주문이지만 승인이 기간 안이라 든다, O-3)
    expect(columnOf(sectionOf(file, '구매자 정보 — 결제'), '주문 ID').sort()).toEqual([O1, O2, O6].sort());
    expect(noneOf(file, [X, O3, O4, O5, 'CANARY-X-BUYER', 'CANARY-X-NAME', 'BK-0003', 'BK-0004'])).toEqual([]);

    // 감사: EXTRACTED 하나, 그 줄에 대상자 값·계정 ID가 없다
    const extracted = (await auditRows(id)).filter((r) => r.record_type === 'DATA_REQUEST_EXTRACTED');
    expect(extracted).toHaveLength(1);
    for (const v of [T1, M1, T2, T2_PHONE, '01022223333']) expect({ v, leaked: extracted[0]!.body.includes(v) }).toEqual({ v, leaked: false });
  });

  test('C-T59 ⑥ 승인 뒤 다른 SHA-256으로 제출을 기록하면 422 data-request-submission-mismatch이고 대장 행이 없으며, 같은 SHA-256이면 SUBMITTED이고 대장 행이 하나다', async () => {
    const done = await extractedThrough(
      mainOps,
      { kind: 'SUBSCRIBER', requester: 'POLICE', legalBasis: '전기통신사업법 제83조 제3항', subjects: [{ kind: 'ACCOUNT_ID', value: T1 }], dataItems: ['SUBSCRIBER_INFO'] },
      {},
    );
    const sha = done.doc.sha256 as string;
    const other = `${sha.slice(0, -1)}${sha.endsWith('0') ? '1' : '0'}`;
    const submission = (fileSha256: string) => ({ submittedAt: iso(NOW), recipient: '서울경찰청', channel: '암호화 파일', fileSha256 });
    const bad = await post(mainOps, `${BASE}/${done.id}/submission`, done.operator, submission(other));
    expect(bad.statusCode, bad.payload).toBe(422);
    expect(String(json(bad).type)).toContain('data-request-submission-mismatch');
    expect(await count('select count(*)::int as n from provision_ledger where request_id = $1', [done.id])).toBe(0);

    const ok = await post(mainOps, `${BASE}/${done.id}/submission`, done.operator, submission(sha));
    expect(ok.statusCode, ok.payload).toBe(200);
    expect(json(ok).status).toBe('SUBMITTED');
    expect(await count('select count(*)::int as n from provision_ledger where request_id = $1', [done.id])).toBe(1);
  });

  test('C-T17 ⓓ 법원 허가서 없는 통신사실확인자료(CDR) 요청은 422 점검표 실패이고 요청 행이 없으며 거부 감사 사건 하나에 까닭 courtWarrantAttached가 남는다', async () => {
    const operator = identity.ops('operator');
    const before = await count('select count(*)::int as n from data_request', []);
    const refusedBefore = await count("select count(*)::int as n from audit_chain where record_type = 'DATA_REQUEST_REFUSED'", []);
    const r = await post(
      mainOps,
      BASE,
      operator,
      requestBody({ kind: 'CDR', requester: 'POLICE', legalBasis: '통신비밀보호법 제13조', subjects: [{ kind: 'ACCOUNT_ID', value: T1 }], dataItems: ['ACCESS_LOGS'], courtWarrantAttached: false }),
    );
    expect(r.statusCode, r.payload).toBe(422);
    expect(String(json(r).type)).toContain('data-request-checklist-failed');
    expect(await count('select count(*)::int as n from data_request', [])).toBe(before);
    const refused = (await adminDb.query<{ body: string }>("select to_jsonb(a)::text as body from audit_chain a where record_type = 'DATA_REQUEST_REFUSED' order by seq")).rows;
    expect(refused).toHaveLength(refusedBefore + 1);
    expect(refused[refused.length - 1]!.body).toContain('courtWarrantAttached');
  });

  test('C-T17 ⓔ 허가서 있는 CDR(접속기록·예매 내역)을 끝까지 내면 접속기록 구역은 대상 묶음·기간 안 줄만이고 네 칸뿐이며, 제출 기록 뒤 대장에 SHA-256·제출 일시·받는 기관이 남는다', async () => {
    const done = await extractedThrough(
      mainOps,
      { kind: 'CDR', requester: 'POLICE', legalBasis: '통신비밀보호법 제13조', subjects: [{ kind: 'ACCOUNT_ID', value: T1 }], dataItems: ['ACCESS_LOGS', 'BOOKINGS'], courtWarrantAttached: true },
      { periodFrom: iso(N1), periodTo: iso(N2) },
    );
    const access = sectionOf(done.file, '접속기록');
    expect(access.columns).toEqual(PLAN_SECTIONS['접속기록']);
    expect([...access.rows].map((r) => [...r]).sort()).toEqual(
      [
        [T1, '2026-11-12T12:00:00.000+09:00', '203.0.113.7', 'UA-T1'],
        [M1, '2026-11-13T12:00:00.000+09:00', '203.0.113.8', 'UA-M1'],
      ].sort(),
    );
    expect(columnOf(sectionOf(done.file, '예매 내역'), '주문 ID').sort()).toEqual([O1, O2].sort());
    // 남 계정·기간 밖·끝 경계 줄과, 읽을 수 없는 칸(path·request_id)의 카나리아가 파일 어디에도 없다
    expect(noneOf(done.file, [X, '203.0.113.99', '203.0.113.50', '203.0.113.51', 'CANARY-PATH', 'CANARY-REQ', 'UA-X', 'UA-EARLY', 'UA-EDGE'])).toEqual([]);

    const submittedAt = iso(NOW);
    const ok = await post(mainOps, `${BASE}/${done.id}/submission`, done.operator, { submittedAt, recipient: '서울경찰청 사이버수사대', channel: '암호화 파일', fileSha256: done.doc.sha256 });
    expect(ok.statusCode, ok.payload).toBe(200);
    const ledger = (
      await adminDb.query<{ sha: string; submitted_at: Date; recipient: string }>("select encode(file_sha256, 'hex') as sha, submitted_at, recipient from provision_ledger where request_id = $1", [done.id])
    ).rows;
    expect(ledger.map((l) => ({ sha: l.sha, submittedAt: l.submitted_at.toISOString(), recipient: l.recipient }))).toEqual([
      { sha: sha256Hex(done.bytes), submittedAt, recipient: '서울경찰청 사이버수사대' },
    ]);
  });

  test('C-T17 ⓕ al_authority_reader는 path를 못 읽고 네 칸 읽기와 셈은 되며, 관리 계정 행 정책이 있는 표에서 팬 줄이 보인다', async () => {
    const asReader = (sql: string) => chAs(AL_AUTHORITY_READER, AUTHORITY_READER_PASSWORD, sql);
    expect(AL_AUTHORITY_READER).toBe('al_authority_reader');
    const denied = await asReader('SELECT path FROM access_log.access_log LIMIT 1');
    expect(denied.ok).toBe(false);
    expect(await denied.text()).toMatch(/ACCESS_DENIED|privileges/i);

    // ⓑ 팬 줄(is_admin=0)이 보인다
    const four = await asReader(`SELECT ts, client_ip, user_agent, account_id FROM access_log.access_log WHERE account_id = '${X}' FORMAT JSONEachRow`);
    const fourText = await four.text();
    expect(four.status, fourText).toBe(200);
    expect(fourText.trim().split('\n').map((l) => (JSON.parse(l) as { user_agent: string }).user_agent)).toEqual(['UA-X']);
    // ⓐ 칸 단위 권한 아래 셈(구현은 count()이 안 되면 count(ts)로 쓴다)
    const counted = await asReader(`SELECT count(ts) FROM access_log.access_log WHERE account_id IN ('${T1}', '${M1}') AND ts >= toDateTime64('2026-11-10 00:00:00', 3, 'UTC') AND ts < toDateTime64('2026-11-20 00:00:00', 3, 'UTC')`);
    const countedText = await counted.text();
    expect(counted.status, countedText).toBe(200);
    expect(countedText.trim()).toBe('2');

    // 양성 짝: 행 정책이 걸린 al_admin_reader는 같은 팬 줄을 보지 못한다(정책이 실제로 있다)
    const admin = await chAs('al_admin_reader', ADMIN_READER_PASSWORD, `SELECT count() FROM access_log.access_log WHERE account_id = '${X}'`);
    const adminText = await admin.text();
    expect(admin.status, adminText).toBe(200);
    expect(adminText.trim()).toBe('0');
  });

  test('C-T74 ⑤ 기재 사항을 갖춘 공연법 요청(관련 게시물·구매자 정보)을 끝까지 내면 파일 머리에 문구가 있고, 칸은 계획 목록뿐이며 수식은 정화되고 결제 수단은 정해진 세 값이다', async () => {
    const done = await extractedThrough(
      mainOps,
      { kind: 'REPORT', requester: 'AGENCY', legalBasis: '공연법 제4조의3', subjects: [{ kind: 'ACCOUNT_ID', value: T1 }], dataItems: ['POSTS', 'BUYER_INFO'] },
      { periodFrom: iso(N1), periodTo: iso(N2) },
    );
    const file = done.file;
    expect(file.header[7]).toEqual(['이용 제한·안전조치 요청', AUTHORITY_USE_LIMIT_NOTICE]);
    expect(file.sections.map((x) => x.name)).toEqual(['관련 게시물', '구매자 정보 — 예매자', '구매자 정보 — 결제']);
    for (const section of file.sections) expect({ name: section.name, columns: section.columns }).toEqual({ name: section.name, columns: PLAN_SECTIONS[section.name] });
    const labels = file.sections.flatMap((x) => x.columns);
    for (const word of ['위험', '점수', '봇', 'TLS', 'JA4', '그래프', '행동', '의견', '카드', '가상계좌', '결제 키', '경로']) expect({ word, hits: labels.filter((l) => l.includes(word)) }).toEqual({ word, hits: [] });

    const posts = sectionOf(file, '관련 게시물');
    expect(posts.rows.map((r) => [r[1], r[3]])).toEqual([[R1, `'${HYPERLINK}`]]);
    expect(noneOf(file, [R2, R3, 'CANARY-X-POST', 'CANARY-LATE-POST'])).toEqual([]);
    const methods = columnOf(sectionOf(file, '구매자 정보 — 결제'), '결제 수단');
    expect(methods).toHaveLength(2);
    for (const m of methods) expect(['CARD', 'VIRTUAL_ACCOUNT', 'UNKNOWN']).toContain(m);
  });

  test('C-T78 ① core 서버가 멈춘 채 승인하면 APPROVED에 남고 S3 객체·제출 파일 문서·추출 감사가 없으며, core에 grpc 토큰(A)을 싣는 조립도 같다', async () => {
    // 멈춘 core: 빈 포트를 잡았다 닫는다(그 자리에는 아무도 듣지 않는다)
    const probe = createServer();
    await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
    const deadPort = (probe.address() as AddressInfo).port;
    await new Promise<void>((resolve) => probe.close(() => resolve()));
    const coreDown = await startOps({ PEAKET_CORE_GRPC_URL: `127.0.0.1:${deadPort}` });
    const wrongToken = await startOps({ PEAKET_INTERNAL_TOKEN: TOKEN_A });
    const spec: RequestSpec = { kind: 'REPORT', requester: 'AGENCY', legalBasis: '공연법 제4조의3', subjects: [{ kind: 'ACCOUNT_ID', value: T1 }], dataItems: ['POSTS'] };

    for (const [label, svc] of [
      ['core 멈춤', coreDown],
      ['core에 토큰 A', wrongToken],
    ] as const) {
      const operator = identity.ops('operator');
      const commander = identity.ops('commander');
      const id = await create(svc, operator, spec);
      const requested = await requestExtraction(svc, operator, id, { dataItems: spec.dataItems, periodFrom: iso(N1), periodTo: iso(N2) });
      // 셈도 원천이 답하지 않으면 행 수 없이 받는다(O-7)
      expect({ label, rowCounts: (requested.extraction as Record<string, unknown>).rowCounts }).toEqual({ label, rowCounts: undefined });
      const approved = await approve(svc, commander, id);
      expect({ label, status: approved.status, files: SUBMISSION_FILE(approved).length }).toEqual({ label, status: 'APPROVED', files: 0 });
      expect({ label, objects: await objectsOf(id), documents: await documentRows(id) }).toEqual({ label, objects: [], documents: 0 });
      expect({ label, extracted: (await auditRows(id)).filter((r) => r.record_type === 'DATA_REQUEST_EXTRACTED').length }).toEqual({ label, extracted: 0 });
    }

    // 양성 짝: 바른 조립(core에 토큰 B)은 같은 요청을 EXTRACTED로 낸다
    const ok = await extractedThrough(mainOps, spec, { periodFrom: iso(N1), periodTo: iso(N2) });
    expect(await objectsOf(ok.id)).toHaveLength(1);
    expect(columnOf(sectionOf(ok.file, '관련 게시물'), '후기 ID')).toEqual([R1]);
  }, 60_000);

  test('C-T78 ④ purchase가 남 계정 예매 행을 섞어 주면 뽑기 실패로 APPROVED에 남고 S3 객체·제출 파일 문서가 없으며 실패 로그 줄에 out-of-scope가 있다', async () => {
    const log = recordingLog();
    const nasty = await startOps({ PEAKET_PURCHASE_GRPC_ADDR: addr(nastyPurchaseServer) }, log.log);
    const spec: RequestSpec = { kind: 'SUBSCRIBER', requester: 'POLICE', legalBasis: '전기통신사업법 제83조 제3항', subjects: [{ kind: 'ACCOUNT_ID', value: T1 }], dataItems: ['BOOKINGS'] };
    const operator = identity.ops('operator');
    const commander = identity.ops('commander');
    const id = await create(nasty, operator, spec);
    await requestExtraction(nasty, operator, id, { dataItems: spec.dataItems });
    const approved = await approve(nasty, commander, id);
    expect({ status: approved.status, files: SUBMISSION_FILE(approved).length }).toEqual({ status: 'APPROVED', files: 0 });
    expect({ objects: await objectsOf(id), documents: await documentRows(id) }).toEqual({ objects: [], documents: 0 });
    expect(JSON.stringify(log.entries)).toContain('out-of-scope');

    // 양성 짝: 정직한 purchase로는 같은 요청이 EXTRACTED이고 X의 주문이 없다
    const ok = await extractedThrough(mainOps, spec, {});
    expect(columnOf(sectionOf(ok.file, '예매 내역'), '주문 ID').sort()).toEqual([O1, O2, O3, O4].sort());
    expect(noneOf(ok.file, [X, O5])).toEqual([]);
  }, 60_000);
});
