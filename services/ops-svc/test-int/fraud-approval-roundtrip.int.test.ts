// F-04-15-stage 부정 예매 조치 승인 왕복 통합 시험(LCH-310, C-T64·C-T65·C-T68·C-T73).
// 실제 PostgreSQL 18(ops·identity DB) + Valkey 8.1 + 실제 identity-svc(HTTP·gRPC) + 실제 ops-svc(AppModule DB 조립) 위에서
// 첫 열람 기록 → KST → 409 다시 불러오기 → 재인증(비밀번호·TOTP·패스키) → 승인 실행을 끝까지 본다.
// 정본: docs/review/plans/F-04-15-stage.md §4.2, docs/features/control-tower.md:435~445·:558~567(C-T64·65·68·73),
// docs/api/openapi.yaml ApprovalRequest·summaryViewedAt·FAILED 다시 실행(916·6584), docs/data.md:2869~2873.
// 시각: ops는 가짜 시계로 기한 경계를 옮기고, identity는 시작 시각에 고정한 가짜 시계를 TOTP 창마다 30초씩만 올린다.
// 재인증 토큰은 identity가 실제 서명기·실제 DB로 내고, ops JwksApprovalVerifier가 identity JWKS로 확인한다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import {
  createDatabase,
  createHotRedis,
  createService,
  ensureOutboxPartitions,
  fakeClock,
  PROBLEM_TYPE_BASE,
  RedisReauthJtiStore,
  startGrpcServer,
  type Database,
  type FakeClock,
  type ProblemType,
  type StartedGrpcServer,
} from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { GrpcAdminAuthz } from '../src/adapters/identity-admin-authz.js';
import { GrpcIdentityAdminAccounts } from '../src/modules/admin-accounts/adapters/grpc-identity-admin-accounts.js';
import { weekendOnlyCalendar } from '../src/modules/cases/index.js';
import {
  AdminFraudApproverDirectory,
  AuditFraudApproverIdentity,
  DrizzleFraudApprovalStore,
  DrizzleFraudRestrictions,
  DrizzleInvestigationStore,
  GrpcFraudCancellations,
  GrpcFraudRestrictions,
  type FraudCaseNotifier,
  type InvestigationsModuleDeps,
} from '../src/modules/investigations/index.js';
import { JwksApprovalVerifier } from '../src/modules/payouts/adapters/jwks-approval-verifier.js';
import { quiet } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { startValkey, type ValkeyContainer } from './valkey.js';
// identity-svc 원본(의존 선언 밖 상대 경로, CLAUDE.md '큰 그림' 끝)
import { migrateIdentity } from '../../identity-svc/scripts/migrate.mjs';
import { AppModule as IdentityAppModule } from '../../identity-svc/src/app.module.js';
import {
  adminAccountHandlers,
  adminAuthzHandlers,
  adminDesignationHandlers,
  BeginTotpEnrollment,
  ConfirmTotpEnrollment,
  DEFAULT_ADMIN_AUTH_CONFIG,
  DrizzleAdminAccountStore,
  GetAdminAuthz,
  JoseAdminReauthVerifier,
  JoseAdminTokenSigner,
  loadPolicyLists,
  ManageAdminAccounts,
  Pbkdf2AdminPasswords,
  RedisLoginCounters,
  RedisPasskeyChallenges,
} from '../../identity-svc/src/modules/admin/index.js';
import { LocalPepper } from '../../identity-svc/src/modules/admin/adapters/local-pepper.js';
import { LocalTotpSeedCipher } from '../../identity-svc/src/modules/admin/adapters/local-totp-seed-cipher.js';
import { base32Decode, stepOf, totpAt } from '../../identity-svc/src/modules/admin/domain/totp.js';
import { identityPackage, JoseTokenSigner, TokenKeyRing } from '../../identity-svc/src/modules/session/index.js';
import { HmacIdentityHashers, restrictedCiHoldHandlers, SetRestrictedCiHold } from '../../identity-svc/src/modules/verification/index.js';
import { fanKey, ISSUER, recordingSignals, testAgency, testDeviceRefs } from '../../identity-svc/test/support.js';
import { SoftAuthenticator } from '../../identity-svc/test/soft-authenticator.js';
import { applyFraudApprovalSeed, identitySeedRowsFor, syntheticFraudApprovals } from '../../../tools/local/fraud-approval-seed.mjs';
// queue-svc·purchase-svc 원본(예매 제한 사본 처리기)
import { bookingRestrictionHandlers as queueRestrictionHandlers, MemoryBookingRestrictions as QueueRestrictions } from '../../queue-svc/src/modules/admission/index.js';
import { queuePackage } from '../../queue-svc/src/grpc-package.js';
import { bookingRestrictionHandlers as purchaseRestrictionHandlers, bookingRestrictionPackage, DrizzleOrderStore, MemoryBookingRestrictions as PurchaseRestrictions } from '../../purchase-svc/src/modules/booking/index.js';
import { migratePurchase } from '../../purchase-svc/scripts/migrate.mjs';
import { MemorySeatMap } from '../../purchase-svc/src/modules/inventory/index.js';
import {
  CancelFraudTickets,
  DrizzleCancellationOrders,
  DrizzleCancellationWrites,
  DrizzleFraudCancellationStore,
  fraudCancellationHandlers,
  fraudCancellationPackage,
  GetFraudCancellation,
  WeekendBusinessCalendar,
} from '../../purchase-svc/src/modules/refund/index.js';

const MS = 1;
const SEC = 1_000;
const MIN = 60 * SEC;
const DAY = 24 * 60 * MIN;
const EVENT = randomUUID();
const PW = '봄비내리는월요일아침의커피한잔';
const REASON = '요약을 보고 같은 기기·결제 수단이 겹치는 것을 확인했습니다';

let container: PostgresContainer | undefined;
let valkey: ValkeyContainer | undefined;
let redis: Awaited<ReturnType<typeof createHotRedis>> | undefined;
let admin: pg.Client;
let identityAdmin: pg.Client;
let opsDb: Database;
let idDb: Database;
let opsSvc: Awaited<ReturnType<typeof createService>>;
let idSvc: Awaited<ReturnType<typeof createService>>;
let queueServer: StartedGrpcServer | undefined;
let purchaseServer: StartedGrpcServer | undefined;
let idGrpc: StartedGrpcServer | undefined;
let idAuthzGrpc: StartedGrpcServer | undefined;
let idGrpcPort = 0;
/** 표 취소를 보낼 곳. 비어 있으면 닫힌 포트로 가서 끊긴 것과 같다 */
let liveCancellations: GrpcFraudCancellations | undefined;
let cancelServer: StartedGrpcServer | undefined;
let purchaseDb: Database | undefined;
let queueStore: QueueRestrictions;
let purchaseStore: PurchaseRestrictions;
const clients: { close(): void }[] = [];
const opsClock: FakeClock = fakeClock({ now: Date.now() });
const idClock: FakeClock = fakeClock({ now: opsClock.now() });
const labels = { calls: 0 };
const notifier = { calls: 0 };

type Account = {
  id: string;
  email: string;
  role: 'commander' | 'cs_lead';
  totpSeed: Buffer;
  authenticator: SoftAuthenticator;
  session: { accountId: string; sessionId: string; headers: Record<string, string> };
};

const accounts: Account[] = [];
const json = (r: { payload: string }) => (r.payload === '' ? {} : (JSON.parse(r.payload) as Record<string, any>));
const iso = (ms: number) => new Date(ms).toISOString();
const idOfTag = (tag: string) => `f0415-${tag}`;

const idPost = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  idSvc.http.inject({
    method: 'POST',
    url,
    headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.10', ...headers },
    ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
  });

/** 다음 TOTP 칸(항상 한 칸 앞으로). identity 시계는 TOTP 창만큼만 움직인다 */
const nextCode = (a: Account) => {
  idClock.advance(30 * SEC);
  return totpAt(a.totpSeed, stepOf(idClock.now()));
};

const login = async (a: Account) => {
  const first = await idPost('/v1/ops/auth/sessions', { email: a.email, password: PW });
  expect(first.statusCode, first.payload).toBe(200);
  const { loginStep } = json(first);
  const second = await idPost('/v1/ops/auth/sessions', { loginStep, code: nextCode(a) });
  expect(second.statusCode, second.payload).toBe(200);
  const raw = Array.isArray(second.headers['set-cookie']) ? second.headers['set-cookie'].join('\n') : String(second.headers['set-cookie'] ?? '');
  const token = raw.match(/__Host-peaket_ops_at=([^;]+)/)?.[1];
  expect(token).toBeTruthy();
  const payload = JSON.parse(Buffer.from(token!.split('.')[1]!, 'base64url').toString('utf8')) as { sub: string; sid: string };
  a.session = {
    accountId: payload.sub,
    sessionId: payload.sid,
    headers: { 'x-user-id': payload.sub, 'x-session-id': payload.sid, 'x-user-aud': 'ops', 'x-user-scope': '' },
  };
};

const reauth = async (a: Account, act: 'APPROVAL' | 'OPS_COMMAND' | 'ACCOUNT_SECURITY', withPasskey = true) => {
  const first = await idPost('/v1/ops/auth/reauthentications', { act, password: PW, code: nextCode(a), withPasskey }, a.session.headers);
  if (!withPasskey) {
    expect(first.statusCode, first.payload).toBe(200);
    return json(first).reauthToken as string;
  }
  expect(first.statusCode, first.payload).toBe(200);
  expect(json(first).next).toBe('PASSKEY');
  const credential = a.authenticator.assert(json(first).publicKey);
  const second = await idPost('/v1/ops/auth/reauthentications', { reauthStep: json(first).reauthStep, credential }, a.session.headers);
  expect(second.statusCode, second.payload).toBe(200);
  expect(json(second).factors).toContain('passkey');
  return json(second).reauthToken as string;
};

const installPasskey = async (a: Account) => {
  const token = await reauth(a, 'ACCOUNT_SECURITY', false);
  const begin = await idPost('/v1/ops/auth/passkey-registrations', undefined, { ...a.session.headers, 'x-reauth-token': token });
  expect(begin.statusCode, begin.payload).toBe(201);
  const credential = a.authenticator.register(json(begin).publicKey);
  const created = await idPost('/v1/ops/auth/passkeys', { registrationId: json(begin).registrationId, credential, name: '시험 인증기' }, a.session.headers);
  expect(created.statusCode, created.payload).toBe(201);
};

const makeAccount = async (i: { role: 'commander' | 'cs_lead'; email: string }) => {
  const auth = new SoftAuthenticator({ origin: 'https://console.peaket.example' });
  const a: Account = {
    id: randomUUID(),
    email: i.email,
    role: i.role,
    totpSeed: Buffer.alloc(20),
    authenticator: auth,
    session: { accountId: '', sessionId: '', headers: {} },
  };
  accounts.push(a);
  return a;
};

const seedFraud = async (tag: string, variants: readonly ('restrict' | 'cancel' | 'own')[], i: { requesterId?: string; ownerId?: string } = {}) => {
  const records = syntheticFraudApprovals({
    tag: idOfTag(tag),
    eventId: EVENT,
    variants,
    nowMs: opsClock.now(),
    requesterId: i.requesterId ?? accounts[3]!.id,
    ...(i.ownerId ? { ownerId: i.ownerId } : {}),
  });
  const written = await applyFraudApprovalSeed({
    investigations: new DrizzleInvestigationStore(opsDb),
    approvals: new DrizzleFraudApprovalStore(opsDb),
    records,
    nowMs: opsClock.now(),
  });
  const rows = identitySeedRowsFor(records.verificationAccounts, idOfTag(tag));
  for (const row of rows.accounts) {
    await identityAdmin.query("insert into account (id, status, created_at) values ($1, 'ACTIVE', now()) on conflict do nothing", [row.id]);
  }
  for (const row of rows.verifications) {
    await identityAdmin.query(
      'insert into identity_verification (account_id, ci_hmac, ci_hmac_key_version, pid, pid_key_version, verified_at, source_record) values ($1,$2,$3,$4,$5,now(),$6) on conflict do nothing',
      [row.accountId, row.ciHmac, row.ciHmacKeyVersion, row.pid, row.pidKeyVersion, row.sourceRecord],
    );
  }
  return { records, written };
};

/** 응답의 type은 오류 이름의 주소다(ADR-0723) */
const problemUri = (name: ProblemType) => `${PROBLEM_TYPE_BASE}${name}`;

const opsCall = (method: 'GET' | 'POST', url: string, a: Account, body?: unknown, extra: Record<string, string> = {}) =>
  opsSvc.http.inject({
    method,
    url,
    headers: { ...a.session.headers, ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...extra },
    ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
  });

const listApprovals = async (a: Account) => {
  const r = await opsCall('GET', '/v1/ops/approval-requests?limit=100', a);
  expect(r.statusCode, r.payload).toBe(200);
  return json(r).items as Record<string, any>[];
};

const getApproval = async (id: string, a: Account) => {
  const r = await opsCall('GET', `/v1/ops/approval-requests/${id}`, a);
  expect(r.statusCode, r.payload).toBe(200);
  return json(r);
};

const approve = (id: string, a: Account, token: string | undefined, body: Record<string, unknown> = { reason: REASON }) =>
  opsCall('POST', `/v1/ops/approval-requests/${id}/approvals`, a, body, token ? { 'x-reauth-token': token } : {});

const approvalRow = async (id: string) =>
  (await admin.query<{ status: string; close_reason: string | null; version: string }>('select status, close_reason, version::text as version from approval_request where id = $1', [id])).rows[0];
const caseRow = async (id: string) =>
  (await admin.query<{ status: string; version: string }>('select status, version::text as version from fraud_case where id = $1', [id])).rows[0];
const eventCount = async (caseId: string, kind?: string) =>
  (await admin.query<{ n: number }>(`select count(*)::int as n from fraud_case_event where case_id = $1${kind ? ' and kind = $2' : ''}`, kind ? [caseId, kind] : [caseId])).rows[0]!.n;
const viewRows = async (approvalId: string) =>
  (
    await admin.query<{ admin_account_id: string; first_viewed_at: Date }>(
      'select admin_account_id, first_viewed_at from approval_summary_view where approval_id = $1 order by first_viewed_at, admin_account_id',
      [approvalId],
    )
  ).rows;

const first = async (tag: string, variants: readonly ('restrict' | 'cancel' | 'own')[], i: { requesterId?: string; ownerId?: string } = {}) => {
  const seeded = await seedFraud(tag, variants, i);
  const approval = seeded.records.approvals[0]!;
  return { ...seeded, approvalId: approval.approvalId as string, caseId: approval.caseId as string, approval, case: seeded.records.cases[0]! };
};

beforeAll(async () => {
  container = await startPostgres({ name: `peaket-f0415-stage-${process.pid}` });
  await migrateOps(container.url);
  admin = new pg.Client({ connectionString: container.url });
  await admin.connect();
  await admin.query('create database identity');
  const idUrl = container.url.replace(/\/peaket$/, '/identity');
  await migrateIdentity(idUrl);
  identityAdmin = new pg.Client({ connectionString: idUrl });
  await identityAdmin.connect();
  opsDb = createDatabase({ url: container.url, applicationName: 'ops-svc-f0415-stage-int', max: 8 });
  idDb = createDatabase({ url: idUrl, applicationName: 'identity-f0415-stage-int', max: 8 });
  valkey = await startValkey();
  redis = await createHotRedis({ url: valkey.url });

  const fan = await fanKey();
  const adminKey = await fanKey();
  const keys = await TokenKeyRing.fromEnv({
    PEAKET_ENV: 'ci',
    PEAKET_FAN_TOKEN_KEY: JSON.stringify(fan.privateJwk),
    PEAKET_ADMIN_TOKEN_KEY: JSON.stringify({ ...adminKey.privateJwk, kid: 'admin-f0415' }),
  });
  const signer = new JoseTokenSigner(keys, ISSUER);
  const adminSigner = new JoseAdminTokenSigner(keys, ISSUER);
  const pepper = new LocalPepper(new Map([[1, Buffer.alloc(32, 8)]]), 1);
  const authzHolder: { port?: GetAdminAuthz } = {};

  idSvc = await createService({
    name: 'identity-svc',
    module: IdentityAppModule.register({
      database: idDb,
      session: { signer, keys, deviceRefs: testDeviceRefs(), signals: recordingSignals() },
      verification: { provider: testAgency(idClock), hashers: HmacIdentityHashers.single(Buffer.alloc(32, 4), Buffer.alloc(32, 5)) },
      admin: {
        config: DEFAULT_ADMIN_AUTH_CONFIG,
        lists: loadPolicyLists({}),
        pepper,
        iterations: 1_000,
        breaches: { isBreached: async () => false },
        humanCheck: { verify: async () => 'OK' },
        signals: { failure: () => undefined, alert: () => undefined },
        totpCipher: new LocalTotpSeedCipher(Buffer.alloc(32, 6)),
        signer: adminSigner,
        reauthVerifier: new JoseAdminReauthVerifier(keys, ISSUER, idClock),
        consoleOrigins: { partner: 'https://partner.peaket.example', ops: 'https://console.peaket.example' },
        counters: new RedisLoginCounters(redis),
        passkeyChallenges: new RedisPasskeyChallenges(redis),
      },
    }),
    env: { PEAKET_ENV: 'ci' },
    clock: idClock,
    logDestination: quiet(),
    adminAuthz: { getAdminAuthz: (q) => authzHolder.port!.getAdminAuthz(q) },
  });
  authzHolder.port = idSvc.app.get(GetAdminAuthz);
  const { port: idHttpPort } = await idSvc.listen('127.0.0.1');

  const adminStore = idSvc.app.get<DrizzleAdminAccountStore>(DrizzleAdminAccountStore);
  const passwords = new Pbkdf2AdminPasswords(pepper, { iterations: 1_000 });
  const defs: { role: 'commander' | 'cs_lead'; email: string }[] = [
    { role: 'commander', email: 'e.commander@f0415.test' },
    { role: 'commander', email: 'f.commander@f0415.test' },
    { role: 'commander', email: 'p.pseudonym@f0415.test' },
    { role: 'cs_lead', email: 'q.requester@f0415.test' },
  ];
  for (const d of defs) {
    const a = await makeAccount(d);
    await adminStore.create({ id: a.id, role: d.role, email: d.email, status: 'ACTIVE', displayName: d.email, now: idClock.now() });
    await adminStore.setPassword({ id: a.id, phc: await passwords.hash(a.id, PW), breachCheckedAt: idClock.now(), now: idClock.now() });
    const begun = await idSvc.app.get(BeginTotpEnrollment).run({ accountId: a.id });
    a.totpSeed = base32Decode(new URL(begun.otpauthUri).searchParams.get('secret')!);
    await idSvc.app.get(ConfirmTotpEnrollment).run({ accountId: a.id, code: totpAt(a.totpSeed, stepOf(idClock.now())) });
  }
  for (const a of accounts) await login(a);
  const designated = await idSvc.app.get(ManageAdminAccounts).designate({
    requestId: randomUUID(),
    actedBy: accounts[0]!.id,
    accountId: accounts[2]!.id,
    kind: 'PSEUDONYM_HANDLER',
    basis: 'F-04-15-stage 시험 지정',
  });
  expect(designated.result).toBe('OK');
  for (const a of accounts) await installPasskey(a);

  queueStore = new QueueRestrictions();
  purchaseStore = new PurchaseRestrictions();
  queueServer = await startGrpcServer({
    host: '127.0.0.1',
    port: 0,
    profile: 'service',
    drainMs: 0,
    services: [{ definition: queuePackage().BookingRestrictionService.service, handlers: queueRestrictionHandlers({ apply: (i) => queueStore.apply(i) }, () => undefined) }],
  });
  purchaseServer = await startGrpcServer({
    host: '127.0.0.1',
    port: 0,
    profile: 'service',
    drainMs: 0,
    services: [{ definition: bookingRestrictionPackage().BookingRestrictionService.service, handlers: purchaseRestrictionHandlers({ apply: (i) => purchaseStore.apply(i) }, () => undefined) }],
  });

  const startIdGrpc = async () => {
    idGrpc = await startGrpcServer({
      host: '127.0.0.1',
      port: idGrpcPort,
      profile: 'service',
      drainMs: 0,
      services: [
        { definition: identityPackage().AdminAccountService.service, handlers: adminAccountHandlers({ manage: idSvc.app.get(ManageAdminAccounts) }, () => undefined) },
        { definition: identityPackage().AdminDesignationService.service, handlers: adminDesignationHandlers({ manage: idSvc.app.get(ManageAdminAccounts) }, () => undefined) },
        { definition: identityPackage().RestrictedCiHoldService.service, handlers: restrictedCiHoldHandlers({ hold: idSvc.app.get(SetRestrictedCiHold) }, () => undefined) },
      ],
    });
    idGrpcPort = idGrpc.port;
  };
  await startIdGrpc();
  idAuthzGrpc = await startGrpcServer({
    host: '127.0.0.1',
    port: 0,
    profile: 'service',
    drainMs: 0,
    services: [{ definition: identityPackage().AdminAuthzService.service, handlers: adminAuthzHandlers({ authz: idSvc.app.get(GetAdminAuthz) }, () => undefined) }],
  });

  const adminIdentity = new GrpcIdentityAdminAccounts(`127.0.0.1:${idGrpcPort}`);
  clients.push(adminIdentity);
  const authz = new GrpcAdminAuthz(`127.0.0.1:${idAuthzGrpc.port}`);
  clients.push(authz);
  const fraudRestrictions = new GrpcFraudRestrictions({
    identityAddress: `127.0.0.1:${idGrpcPort}`,
    queueAddress: `127.0.0.1:${queueServer.port}`,
    purchaseAddress: `127.0.0.1:${purchaseServer.port}`,
    rows: new DrizzleFraudRestrictions(opsDb),
  });
  clients.push(fraudRestrictions);
  const parked = await startGrpcServer({
    host: '127.0.0.1',
    port: 0,
    profile: 'service',
    drainMs: 0,
    services: [{ definition: bookingRestrictionPackage().BookingRestrictionService.service, handlers: purchaseRestrictionHandlers({ apply: async () => ({ changed: false }) }, () => undefined) }],
  });
  const closedCancelPort = parked.port;
  await parked.close();
  const fraudCancellations = new GrpcFraudCancellations({ address: `127.0.0.1:${closedCancelPort}` });
  clients.push(fraudCancellations);
  const reauthVerifier = new JwksApprovalVerifier({
    jwksUrl: `http://127.0.0.1:${idHttpPort}/internal/jwks/admin.json`,
    issuer: ISSUER,
    clock: idClock,
    jti: new RedisReauthJtiStore(redis),
  });

  const notifierPort: FraudCaseNotifier = {
    holderNotice: async () => {
      notifier.calls += 1;
    },
    actionNotice: async () => {
      notifier.calls += 1;
    },
    holderResult: async () => {
      notifier.calls += 1;
    },
    objectionDecided: async () => {
      notifier.calls += 1;
    },
    restrictionLifted: async () => {
      notifier.calls += 1;
    },
    transferLockReleased: async () => {
      notifier.calls += 1;
    },
    deadlineNotice: async () => {
      notifier.calls += 1;
    },
  };

  const investigationsBase: Omit<InvestigationsModuleDeps, 'identity' | 'audit'> = {
    store: new DrizzleInvestigationStore(opsDb),
    schedule: { get: async () => undefined },
    locks: { set: async () => ({ lockedTicketCount: 0, withdrawnOfferCount: 0, holders: [] }), release: async () => undefined },
    notifier: notifierPort,
    labels: {
      apply: async () => {
        labels.calls += 1;
      },
    },
    alerts: { raise: async () => undefined },
    access: { record: async () => undefined },
    events: { emit: () => undefined },
    verifier: { verify: async () => ({ ok: true, mismatchedTables: [] }) },
    now: () => opsClock.now(),
  };
  // AppModule이 fraudActionsOf에서 읽는 추가 조립(타입은 공개 deps 밖이라 변수로 넓혀 넘긴다)
  const investigations = {
    ...investigationsBase,
    calendar: weekendOnlyCalendar,
    fraudRestrictions,
    fraudCancellations: { cancel: (i: Parameters<GrpcFraudCancellations['cancel']>[0]) => (liveCancellations ?? fraudCancellations).cancel(i) },
    fraudApproverIdentity: new AuditFraudApproverIdentity({ identity: adminIdentity, database: opsDb }),
    fraudApproverDirectory: new AdminFraudApproverDirectory(adminIdentity),
  };

  opsSvc = await createService({
    name: 'ops-svc',
    module: AppModule.register({
      database: opsDb,
      background: false,
      calendar: weekendOnlyCalendar,
      adminAccounts: { identity: adminIdentity },
      approvals: { reauth: reauthVerifier },
      investigations,
    }),
    env: { PEAKET_ENV: 'ci' },
    clock: opsClock,
    logDestination: quiet(),
    adminAuthz: authz,
  });
}, 300_000);

afterAll(async () => {
  for (const c of clients) c.close();
  await Promise.all([queueServer?.close(), purchaseServer?.close(), idGrpc?.close(), idAuthzGrpc?.close(), cancelServer?.close()]);
  await opsSvc?.close().catch(() => undefined);
  await idSvc?.close().catch(() => undefined);
  await admin?.end().catch(() => undefined);
  await identityAdmin?.end().catch(() => undefined);
  await opsDb?.close();
  await idDb?.close();
  await purchaseDb?.close();
  await redis?.close();
  valkey?.stop();
  container?.stop();
});

describe('F-04-15-stage 실제 ops·identity·PostgreSQL 왕복', () => {
  test('C-T73 ① 상세를 열지 않은 승인자는 409이고 아무것도 바뀌지 않는다', async () => {
    const s = await first('c-t73-1', ['restrict']);
    const e = accounts[0]!;
    const before = { status: (await approvalRow(s.approvalId))!.status, version: (await caseRow(s.caseId))!.version, events: await eventCount(s.caseId) };
    expect(before).toEqual({ status: 'PENDING_APPROVAL', version: '2', events: 3 });
    const token = await reauth(e, 'APPROVAL');
    const r = await approve(s.approvalId, e, token);
    expect([r.statusCode, json(r).type], r.payload).toEqual([409, problemUri('fraud-summary-not-viewed')]);
    expect((await approvalRow(s.approvalId))!.status).toBe('PENDING_APPROVAL');
    expect((await caseRow(s.caseId))!.version).toBe('2');
    expect(await eventCount(s.caseId)).toBe(3);
    expect(await eventCount(s.caseId, 'ACTION_APPROVED')).toBe(0);
    expect(await viewRows(s.approvalId)).toEqual([]);
    const audit = await admin.query('select count(*)::int as n from audit_chain where record_id = $1::uuid', [s.approvalId]);
    expect(audit.rows[0]!.n).toBe(0);
    // 대조: GET으로 첫 열람을 남긴 뒤 새 토큰이면 200
    const viewed = await getApproval(s.approvalId, e);
    expect(typeof viewed.summaryViewedAt).toBe('string');
    const again = await approve(s.approvalId, e, await reauth(e, 'APPROVAL'));
    expect([again.statusCode, json(again).status], again.payload).toEqual([200, 'DONE']);
  }, 120_000);

  test('C-T73 ② 다른 commander가 연 기록은 내 기록이 아니다', async () => {
    const s = await first('c-t73-2', ['restrict']);
    const e = accounts[0]!;
    const f = accounts[1]!;
    const fView = await getApproval(s.approvalId, f);
    expect(typeof fView.summaryViewedAt).toBe('string');
    opsClock.advance(MIN);
    const firstTry = await approve(s.approvalId, e, await reauth(e, 'APPROVAL'));
    expect([firstTry.statusCode, json(firstTry).type], firstTry.payload).toEqual([409, problemUri('fraud-summary-not-viewed')]);
    const eView = await getApproval(s.approvalId, e);
    expect(typeof eView.summaryViewedAt).toBe('string');
    expect(Date.parse(eView.summaryViewedAt)).toBe(opsClock.now());
    expect(eView.summaryViewedAt).not.toBe(fView.summaryViewedAt);
    const rows = await viewRows(s.approvalId);
    expect(rows.map((r) => [r.admin_account_id, iso(r.first_viewed_at.getTime())])).toEqual([
      [f.id, fView.summaryViewedAt],
      [e.id, eView.summaryViewedAt],
    ]);
    expect(Date.parse(eView.summaryViewedAt) - Date.parse(fView.summaryViewedAt)).toBe(MIN);
    const ok = await approve(s.approvalId, e, await reauth(e, 'APPROVAL'));
    expect([ok.statusCode, json(ok).status], ok.payload).toEqual([200, 'DONE']);
  }, 120_000);

  test('LCH-310-S ③ 두 번째 열람은 첫 열람 시각을 바꾸지 않는다', async () => {
    const s = await first('lch310-s3', ['restrict']);
    const e = accounts[0]!;
    const one = await getApproval(s.approvalId, e);
    const t1 = one.summaryViewedAt as string;
    expect(Date.parse(t1)).toBe(opsClock.now());
    opsClock.advance(60 * MIN);
    const two = await getApproval(s.approvalId, e);
    expect(two.summaryViewedAt).toBe(t1);
    expect((await viewRows(s.approvalId)).length).toBe(1);
    const ok = await approve(s.approvalId, e, await reauth(e, 'APPROVAL'));
    expect([ok.statusCode, json(ok).status], ok.payload).toEqual([200, 'DONE']);
    const ev = await admin.query<{ detail: Record<string, any> }>("select detail from fraud_case_event where case_id = $1 and kind = 'ACTION_APPROVED'", [s.caseId]);
    expect(ev.rows).toHaveLength(1);
    expect(ev.rows[0]!.detail.summaryViewedAt).toBe(t1);
  }, 120_000);

  test('C-T64 요청자는 열람 기록이 남지 않고 승인하지 못한다', async () => {
    const q = accounts[3]!;
    const s = await first('c-t64', ['restrict'], { requesterId: q.id });
    const view = await getApproval(s.approvalId, q);
    expect(view.summaryViewedAt).toBeNull();
    expect(view.canApprove).toBe(false);
    expect(await viewRows(s.approvalId)).toEqual([]);
    const r = await approve(s.approvalId, q, await reauth(q, 'APPROVAL'));
    expect([r.statusCode, json(r).type], r.payload).toEqual([403, problemUri('fraud-approver-ineligible')]);
    expect((await approvalRow(s.approvalId))!.status).toBe('PENDING_APPROVAL');
    expect((await caseRow(s.caseId))!.version).toBe('2');
    expect(await eventCount(s.caseId)).toBe(3);
  }, 120_000);

  test('C-T65 가명정보 취급자 commander는 상세 404·승인 403', async () => {
    const p = accounts[2]!;
    const s = await first('c-t65', ['restrict']);
    const r = await opsCall('GET', `/v1/ops/approval-requests/${s.approvalId}`, p);
    expect(r.statusCode, r.payload).toBe(404);
    expect(await viewRows(s.approvalId)).toEqual([]);
    const a = await approve(s.approvalId, p, await reauth(p, 'APPROVAL'));
    expect([a.statusCode, json(a).type], a.payload).toEqual([403, problemUri('fraud-approver-ineligible')]);
    expect((await approvalRow(s.approvalId))!.status).toBe('PENDING_APPROVAL');
    // 대조: 지정이 없는 E는 200
    const e = accounts[0]!;
    const ok = await opsCall('GET', `/v1/ops/approval-requests/${s.approvalId}`, e);
    expect(ok.statusCode, ok.payload).toBe(200);
  }, 120_000);

  // RV-01: 빈 칸·공백만 422 approval-reason-required이고(control-tower.md:567, d5:3507),
  // 1,000자 초과는 형식 오류라 400 invalid-body다(api/guidelines.md:294, openapi ApprovalDecisionBody.reason maxLength 1000).
  test('C-T73 ③ 판단 이유는 1~1,000자', async () => {
    const e = accounts[0]!;
    for (const [tag, reason] of [
      ['empty', ''],
      ['blank', '   '],
    ] as const) {
      const s = await first(`c-t73-3-${tag}`, ['restrict']);
      const r = await approve(s.approvalId, e, await reauth(e, 'APPROVAL'), { reason });
      expect([r.statusCode, json(r).type], r.payload).toEqual([422, problemUri('approval-reason-required')]);
      expect((await approvalRow(s.approvalId))!.status).toBe('PENDING_APPROVAL');
      expect((await caseRow(s.caseId))!.version).toBe('2');
      expect(await eventCount(s.caseId)).toBe(3);
    }
    const over = await first('c-t73-3-too-long', ['restrict']);
    const tooLong = await approve(over.approvalId, e, await reauth(e, 'APPROVAL'), { reason: '가'.repeat(1_001) });
    expect([tooLong.statusCode, String(json(tooLong).type).split('/').pop()], tooLong.payload).toEqual([400, 'invalid-body']);
    expect((await approvalRow(over.approvalId))!.status).toBe('PENDING_APPROVAL');
    expect((await caseRow(over.caseId))!.version).toBe('2');
    expect(await eventCount(over.caseId)).toBe(3);
    const long = await first('c-t73-3-1000', ['restrict']);
    await getApproval(long.approvalId, e);
    const okLong = await approve(long.approvalId, e, await reauth(e, 'APPROVAL'), { reason: '가'.repeat(1_000) });
    expect([okLong.statusCode, json(okLong).status], okLong.payload).toEqual([200, 'DONE']);
    const short = await first('c-t73-3-1', ['restrict']);
    await getApproval(short.approvalId, e);
    const okShort = await approve(short.approvalId, e, await reauth(e, 'APPROVAL'), { reason: '가' });
    expect([okShort.statusCode, json(okShort).status], okShort.payload).toEqual([200, 'DONE']);
  }, 180_000);

  test('LCH-310-S ⑦ 재인증 토큰은 그 사람·APPROVAL·한 번', async () => {
    const e = accounts[0]!;
    const f = accounts[1]!;
    const one = await first('lch310-s7-a', ['restrict']);
    const two = await first('lch310-s7-b', ['restrict']);
    const three = await first('lch310-s7-c', ['restrict']);
    const none = await approve(one.approvalId, e, undefined);
    expect([none.statusCode, json(none).type], none.payload).toEqual([403, problemUri('reauth-required')]);
    const wrongAct = await approve(one.approvalId, e, await reauth(e, 'OPS_COMMAND'));
    expect([wrongAct.statusCode, json(wrongAct).type], wrongAct.payload).toEqual([403, problemUri('reauth-required')]);
    const wrongPerson = await approve(one.approvalId, e, await reauth(f, 'APPROVAL'));
    expect([wrongPerson.statusCode, json(wrongPerson).type], wrongPerson.payload).toEqual([403, problemUri('reauth-required')]);
    const used = await reauth(e, 'APPROVAL');
    const consumed = await approve(two.approvalId, e, used);
    expect([consumed.statusCode, json(consumed).type], consumed.payload).toEqual([409, problemUri('fraud-summary-not-viewed')]);
    const reused = await approve(three.approvalId, e, used);
    expect([reused.statusCode, json(reused).type], reused.payload).toEqual([403, problemUri('reauth-required')]);
    for (const s of [one, two, three]) {
      expect((await approvalRow(s.approvalId))!.status).toBe('PENDING_APPROVAL');
      expect((await caseRow(s.caseId))!.version).toBe('2');
      expect(await eventCount(s.caseId)).toBe(3);
    }
    const control = await first('lch310-s7-ok', ['restrict']);
    await getApproval(control.approvalId, e);
    const ok = await approve(control.approvalId, e, await reauth(e, 'APPROVAL'));
    expect([ok.statusCode, json(ok).status], ok.payload).toEqual([200, 'DONE']);
  }, 180_000);

  test('C-T68 ④ 승인 기한 경계', async () => {
    const e = accounts[0]!;
    const restrictA = await first('c-t68-restrict-ok', ['restrict']);
    const dueA = (await admin.query<{ due_at: Date }>('select due_at from approval_request where id = $1', [restrictA.approvalId])).rows[0]!.due_at.getTime();
    opsClock.advance(dueA - MS - opsClock.now());
    await getApproval(restrictA.approvalId, e);
    const okRestrict = await approve(restrictA.approvalId, e, await reauth(e, 'APPROVAL'));
    expect([okRestrict.statusCode, json(okRestrict).status], okRestrict.payload).toEqual([200, 'DONE']);

    const restrictB = await first('c-t68-restrict-exp', ['restrict']);
    const dueB = (await admin.query<{ due_at: Date }>('select due_at from approval_request where id = $1', [restrictB.approvalId])).rows[0]!.due_at.getTime();
    opsClock.advance(dueB - opsClock.now());
    await getApproval(restrictB.approvalId, e);
    const expired = await approve(restrictB.approvalId, e, await reauth(e, 'APPROVAL'));
    expect([expired.statusCode, json(expired).type], expired.payload).toEqual([409, problemUri('approval-not-pending')]);
    expect((await approvalRow(restrictB.approvalId))!.status).toBe('EXPIRED');
    expect((await admin.query('select count(*)::int as n from booking_restriction where fraud_case_id = $1', [restrictB.caseId])).rows[0]!.n).toBe(0);
    expect((await identityAdmin.query('select count(*)::int as n from restricted_ci_hold where fraud_case_id = $1', [restrictB.caseId])).rows[0]!.n).toBe(0);

    const cancelA = await first('c-t68-cancel-ok', ['cancel']);
    const deadlineA = (await admin.query<{ cancel_deadline_at: Date }>('select cancel_deadline_at from fraud_case where id = $1', [cancelA.caseId])).rows[0]!.cancel_deadline_at.getTime();
    opsClock.advance(deadlineA - MS - opsClock.now());
    await getApproval(cancelA.approvalId, e);
    const okCancel = await approve(cancelA.approvalId, e, await reauth(e, 'APPROVAL'));
    expect([okCancel.statusCode, json(okCancel).status], okCancel.payload).toEqual([200, 'FAILED']);
    expect(json(okCancel).type).not.toBe(problemUri('cancel-deadline-passed'));

    const cancelB = await first('c-t68-cancel-exp', ['cancel']);
    const deadlineB = (await admin.query<{ cancel_deadline_at: Date }>('select cancel_deadline_at from fraud_case where id = $1', [cancelB.caseId])).rows[0]!.cancel_deadline_at.getTime();
    opsClock.advance(deadlineB - opsClock.now());
    await getApproval(cancelB.approvalId, e);
    const passed = await approve(cancelB.approvalId, e, await reauth(e, 'APPROVAL'));
    expect([passed.statusCode, json(passed).type], passed.payload).toEqual([409, problemUri('cancel-deadline-passed')]);
    // RV-05: 만료 작업을 이 시험이 돌리지 않으므로 중간 상태(PENDING_APPROVAL·사건 기록 수)를 고정하지 않는다.
    // 정본 기대는 "승인해도 실행하지 않는다"뿐이다(control-tower.md:562 C-T68 ③·④, 계획 §4.2 C-T68 ④).
    expect((await approvalRow(cancelB.approvalId))!.status).not.toBe('DONE');
    expect(await eventCount(cancelB.caseId, 'ACTION_APPROVED')).toBe(0);
    expect(await eventCount(cancelB.caseId, 'ACTION_FAILED')).toBe(0);
  }, 180_000);

  test('LCH-310-S ⑨ 실제 identity로 왕복: 목록 → 요약 → 재인증 → 범위 줄여 승인 → DONE', async () => {
    const e = accounts[0]!;
    const s = await first('lch310-s9', ['restrict']);
    const items = await listApprovals(e);
    const item = items.find((x) => x.approvalId === s.approvalId);
    expect(item, '목록에 승인 업무가 없다').toBeTruthy();
    expect(item!.fraudCaseSummary).toBeNull();

    const detail = await getApproval(s.approvalId, e);
    const summary = detail.fraudCaseSummary as Record<string, any>;
    expect(summary).toMatchObject({
      reasonCategory: expect.not.stringMatching(/^MACRO_BOT$/),
      purchaseCount: 7,
      limitPerPerson: 2,
      scoreBand: 'MEDIUM',
      appealCounts: { accepted: 1, rejected: 1, expired: 1, submitted: 0, pending: 0 },
    });
    expect(summary.sharedAttributes).toHaveLength(2);
    expect(String(summary.investigatorOpinion)).toMatch(/^\[합성 시드\]/);
    expect(summary.snapshotHash).toMatch(/^[0-9a-f]{64}$/);
    for (const key of ['ip', 'contact', 'graph', 'ipAddress', 'contactValue']) expect(summary).not.toHaveProperty(key);
    const accountsInSummary = (summary.targets as { accountId: string }[]).map((x) => x.accountId);
    expect(accountsInSummary).toHaveLength(2);
    const [keep, drop] = accountsInSummary as [string, string];

    const ok = await approve(s.approvalId, e, await reauth(e, 'APPROVAL'), { reason: REASON, excludeAccountIds: [drop] });
    expect([ok.statusCode, json(ok).status], ok.payload).toEqual([200, 'DONE']);
    expect((await approvalRow(s.approvalId))!.status).toBe('DONE');

    const holds = await identityAdmin.query<{ source_account_id: string; state: string }>('select source_account_id, state from restricted_ci_hold where fraud_case_id = $1', [s.caseId]);
    expect(holds.rows).toEqual([{ source_account_id: keep, state: 'RESTRICTED' }]);
    const restrictions = await admin.query<{ account_id: string; status: string; version: string }>('select account_id, status, version::text as version from booking_restriction where fraud_case_id = $1', [s.caseId]);
    expect(restrictions.rows.map((r) => [r.account_id, r.status])).toEqual([[keep, 'ACTIVE']]);
    const dispatch = await admin.query<{ account_id: string; target: string; state: string }>('select account_id, target, state from booking_restriction_dispatch where account_id = any($1::uuid[]) order by target', [[keep, drop]]);
    expect(dispatch.rows).toEqual([
      { account_id: keep, target: 'PURCHASE', state: 'APPLIED' },
      { account_id: keep, target: 'QUEUE', state: 'APPLIED' },
    ]);
    expect(queueStore.rows.get(keep)).toMatchObject({ st: 'ACTIVE', ver: 1 });
    expect(purchaseStore.rows.get(keep)).toMatchObject({ st: 'ACTIVE', ver: 1 });
    expect(queueStore.rows.get(drop)).toBeUndefined();
    expect(purchaseStore.rows.get(drop)).toBeUndefined();

    const ev = await admin.query<{ note: string | null; detail: Record<string, any> }>("select note, detail from fraud_case_event where case_id = $1 and kind = 'ACTION_APPROVED'", [s.caseId]);
    expect(ev.rows).toHaveLength(1);
    expect(ev.rows[0]!.note).toBe(REASON);
    expect(ev.rows[0]!.detail.excludedAccounts).toEqual([drop]);
    expect(ev.rows[0]!.detail.summaryViewedAt).toBe(detail.summaryViewedAt);

    const again = await applyFraudApprovalSeed({
      investigations: new DrizzleInvestigationStore(opsDb),
      approvals: new DrizzleFraudApprovalStore(opsDb),
      records: s.records,
      nowMs: opsClock.now(),
    });
    expect([again.created, again.skipped]).toEqual([0, 1]);
    expect((await admin.query('select count(*)::int as n from approval_request where target_ref = $1', [s.caseId])).rows[0]!.n).toBe(1);
  }, 120_000);

  test('LCH-310-S ⑩ 마지막 쓰기 실패는 FAILED로 남고 다시 승인할 수 있다(S-3)', async () => {
    const e = accounts[0]!;
    const s = await first('lch310-s10', ['cancel']);
    await admin.query('create sequence f0415_s10_block_hits');
    await admin.query(`
      create or replace function f0415_s10_block() returns trigger language plpgsql as $$
      begin
        perform nextval('f0415_s10_block_hits');
        raise exception 'F-04-15-stage 장애 주입: fraud_case_event 쓰기 막음';
      end $$`);
    await admin.query(`create trigger f0415_s10_block before insert on fraud_case_event for each row when (new.case_id = '${s.caseId}'::uuid) execute function f0415_s10_block()`);
    await getApproval(s.approvalId, e);
    const failed = await approve(s.approvalId, e, await reauth(e, 'APPROVAL'));
    expect(failed.statusCode).toBeGreaterThanOrEqual(500);
    expect(failed.statusCode).toBeLessThan(600);
    expect(String(failed.headers['content-type'])).toContain('application/problem+json');
    const problem = json(failed);
    expect(problem.status).toBe(failed.statusCode);
    expect(String(problem.type)).toBe('about:blank');
    expect(JSON.stringify(problem)).not.toMatch(/fraud_case_event|f0415_s10_block|at .+\(/);
    const hits = await admin.query<{ last_value: string }>('select last_value::text as last_value from f0415_s10_block_hits');
    expect(Number(hits.rows[0]!.last_value)).toBeGreaterThanOrEqual(1);
    expect((await approvalRow(s.approvalId))!.status).toBe('FAILED');
    expect((await caseRow(s.caseId))!.version).toBe('2');
    expect(await eventCount(s.caseId)).toBe(3);
    const detail = await getApproval(s.approvalId, e);
    expect(detail.canApprove).toBe(true);
    await admin.query('drop trigger f0415_s10_block on fraud_case_event');
    await admin.query('drop function f0415_s10_block()');
    await admin.query('drop sequence f0415_s10_block_hits');
    const retry = await approve(s.approvalId, e, await reauth(e, 'APPROVAL'));
    expect([retry.statusCode, json(retry).status], retry.payload).toEqual([200, 'FAILED']);
    expect(await eventCount(s.caseId, 'ACTION_FAILED')).toBe(1);
    expect(await eventCount(s.caseId, 'ACTION_APPROVED')).toBe(1);
  }, 120_000);

  test('LCH-310-S ⑪ identity가 답하지 않으면 닫는다', async () => {
    const e = accounts[0]!;
    const s = await first('lch310-s11', ['restrict']);
    await getApproval(s.approvalId, e);
    await idGrpc!.close();
    idGrpc = undefined;
    const r = await approve(s.approvalId, e, await reauth(e, 'APPROVAL'));
    expect([r.statusCode, json(r).type], r.payload).toEqual([403, problemUri('fraud-approver-ineligible')]);
    expect((await approvalRow(s.approvalId))!.status).toBe('PENDING_APPROVAL');
    expect((await caseRow(s.caseId))!.version).toBe('2');
    expect((await admin.query('select count(*)::int as n from booking_restriction where fraud_case_id = $1', [s.caseId])).rows[0]!.n).toBe(0);
    idGrpc = await startGrpcServer({
      host: '127.0.0.1',
      port: idGrpcPort,
      profile: 'service',
      drainMs: 0,
      services: [
        { definition: identityPackage().AdminAccountService.service, handlers: adminAccountHandlers({ manage: idSvc.app.get(ManageAdminAccounts) }, () => undefined) },
        { definition: identityPackage().AdminDesignationService.service, handlers: adminDesignationHandlers({ manage: idSvc.app.get(ManageAdminAccounts) }, () => undefined) },
        { definition: identityPackage().RestrictedCiHoldService.service, handlers: restrictedCiHoldHandlers({ hold: idSvc.app.get(SetRestrictedCiHold) }, () => undefined) },
      ],
    });
    const adminIdentity = clients[0] as GrpcIdentityAdminAccounts;
    await expect.poll(async () => adminIdentity.designations(e.id), { timeout: 10_000, interval: 200 }).toEqual([]);
    const again = await approve(s.approvalId, e, await reauth(e, 'APPROVAL'));
    expect([again.statusCode, json(again).status], again.payload).toEqual([200, 'DONE']);
  }, 120_000);

  test('LCH-310-S ⑫ 표 취소 실행 경로가 끊기면 FAILED이고 다시 부를 수 있다', async () => {
    const e = accounts[0]!;
    const s = await first('lch310-s12', ['cancel']);
    await getApproval(s.approvalId, e);
    const labelsBefore = labels.calls;
    const noticesBefore = notifier.calls;
    const one = await approve(s.approvalId, e, await reauth(e, 'APPROVAL'));
    expect([one.statusCode, json(one).status], one.payload).toEqual([200, 'FAILED']);
    const two = await approve(s.approvalId, e, await reauth(e, 'APPROVAL'));
    expect(two.statusCode, two.payload).toBe(200);
    expect(json(two).status).toBe('FAILED');
    expect(json(two).type).not.toBe(problemUri('approval-not-pending'));
    expect(await eventCount(s.caseId, 'ACTION_FAILED')).toBe(2);
    expect(await eventCount(s.caseId, 'ACTION_APPROVED')).toBe(2);
    expect(labels.calls - labelsBefore).toBe(0);
    expect(notifier.calls - noticesBefore).toBe(0);
  }, 120_000);

  test('F04C ③ 시드 승인을 Drizzle 저장소로 다시 읽으면 ACTION_REQUESTED.detail.eventId가 회차 ID다', async () => {
    // IR-02: 시드와 제품 요청 기록의 detail.eventId를 실제 저장소 왕복으로 고정한다.
    const s = await first('f04c-3', ['cancel']);
    const record = await new DrizzleFraudApprovalStore(opsDb).get(s.approvalId);
    expect(record).not.toBeNull();
    expect(record!.eventId).toBe(EVENT);
    expect(record!.eventId).toBe(s.approval.eventId);
    const rows = await admin.query<{ event_id: string | null }>(
      "select detail->>'eventId' as event_id from fraud_case_event where case_id = $1 and kind = 'ACTION_REQUESTED' order by seq desc limit 1",
      [s.caseId],
    );
    expect(rows.rows[0]!.event_id).toBe(EVENT);
  });
});

describe('표 취소 다시 승인(R-T33 ②, FIX-server-defects-2026-12-28)', () => {
  const PRICE = 33_000;
  /** ticket-svc가 받은 표(부를 때마다) */
  const ticketCalls: string[][] = [];
  /** 좌석을 돌려놓지 못하는 표의 좌석 */
  const brokenSeats = new Set<string>();
  const seatMap = new MemorySeatMap();
  /** 표 → 주문 */
  const orderOf = new Map<string, string>();

  /** 실제 purchase-svc의 운영자 취소(PostgreSQL·gRPC). ticket-svc와 좌석 되돌리기(Valkey)만 대역이다 */
  async function startPurchaseCancellation(): Promise<void> {
    await admin.query('create database purchase');
    const url = container!.url.replace(/\/peaket$/, '/purchase');
    await migratePurchase(url);
    purchaseDb = createDatabase({ url, applicationName: 'purchase-f0415-stage-int', max: 6 });
    await ensureOutboxPartitions(purchaseDb, opsClock);
    const store = new DrizzleFraudCancellationStore(purchaseDb);
    const cancel = new CancelFraudTickets({
      store,
      tickets: {
        operatorCancel: async (q) => {
          ticketCalls.push(q.targets.map((t) => t.ticketId));
          return q.targets.map((t) => ({ ticketId: t.ticketId, orderId: orderOf.get(t.ticketId)!, result: 'CANCELED' as const }));
        },
      },
      orders: new DrizzleCancellationOrders(purchaseDb, seatMap),
      configs: seatMap,
      writes: new DrizzleCancellationWrites(purchaseDb, new DrizzleOrderStore({ clock: opsClock })),
      calendar: new WeekendBusinessCalendar(),
      seats: {
        returnSold: async ({ seatId }) => {
          if (brokenSeats.has(seatId)) throw new Error('좌석 저장소 연결 실패(시험 주입)');
          return 1;
        },
      },
    });
    cancelServer = await startGrpcServer({
      host: '127.0.0.1',
      port: 0,
      profile: 'service',
      drainMs: 0,
      services: [{ definition: fraudCancellationPackage().FraudCancellationService.service, handlers: fraudCancellationHandlers({ cancel, get: new GetFraudCancellation(store), nowMs: () => opsClock.now() }) }],
    });
    liveCancellations = new GrpcFraudCancellations({ address: `127.0.0.1:${cancelServer.port}` });
    clients.push(liveCancellations);
  }

  /** 승인 대상 표를 결제자마다 주문 하나로 넣고 표마다의 좌석을 돌려준다 */
  async function sellTargets(targets: readonly { ticketId: string; payerAccountId: string }[]): Promise<Map<string, string>> {
    const seatOf = new Map(targets.map((t) => [t.ticketId, randomUUID()]));
    seatMap.put(
      { eventId: EVENT, layoutVersion: 'v1', seatCount: 10, perAccountLimit: 4, saleEndsAtMs: opsClock.now() + 10 * DAY, tierPrices: { R: PRICE } },
      targets.map((t, index) => ({ seatId: seatOf.get(t.ticketId)!, index, sectionId: 'A', sectionIndex: 0, seatOffset: index, tierId: 'R' })),
    );
    const paidAt = new Date(opsClock.now() - DAY);
    const client = await purchaseDb!.pool.connect();
    try {
      await client.query('begin');
      for (const payer of new Set(targets.map((t) => t.payerAccountId))) {
        const mine = targets.filter((t) => t.payerAccountId === payer);
        const orderId = randomUUID();
        for (const t of mine) orderOf.set(t.ticketId, orderId);
        await client.query(
          `insert into purchase_order (id, account_id, event_id, status, amount, event_seq, idempotency_key, consent_version, seat_assignment, created_at, hold_id, purchase_session_id)
           values ($1, $2, $3, 'CONFIRMED', $4, 1, $5, 'v1', 'PICK', $6, $7, 'ps-f0415')`,
          [orderId, payer, EVENT, PRICE * mine.length, randomUUID(), paidAt, randomUUID()],
        );
        await client.query("insert into order_event (order_id, seq, from_status, to_status, cause, actor, occurred_at) values ($1, 1, null, 'CONFIRMED', 'T1', 'test', $2)", [orderId, paidAt]);
        for (const [n, t] of mine.entries()) await client.query("insert into order_item (order_id, line_no, seat_id, tier, section_id, unit_price, ticket_id) values ($1, $2, $3, 'R', 'A', $4, $5)", [orderId, n + 1, seatOf.get(t.ticketId), PRICE, t.ticketId]);
      }
      await client.query('commit');
    } finally {
      client.release();
    }
    return seatOf;
  }
  const cancelledTickets = async (approvalId: string) =>
    (await purchaseDb!.pool.query<{ ticket_id: string; refund_amount: number; status: string }>('select ticket_id, refund_amount, status from order_cancellation where approval_id = $1', [approvalId])).rows;

  test('R-T33 ② 표 둘 가운데 하나가 실패한 승인을 다른 commander가 다시 승인하면 purchase-svc가 같은 대상을 받아 실패한 표만 다시 하고, 끝난 표의 저장된 결과와 함께 DONE이 된다', async () => {
    await startPurchaseCancellation();
    const s = await first('r-t33-2', ['cancel']);
    const targets = s.approval.targets as readonly { ticketId: string; payerAccountId: string }[];
    const seatOf = await sellTargets(targets);
    // 셋째 표는 양도받은 사람이 소명 기회를 받지 못해 보내지 않는다. 보내는 표 둘 가운데 뒤의 것이 실패한다
    const [finished, broken] = [targets[0]!.ticketId, targets[1]!.ticketId];
    const sent = [finished, broken].toSorted();
    brokenSeats.add(seatOf.get(broken)!);

    const [e, f] = [accounts[0]!, accounts[1]!];
    await getApproval(s.approvalId, e);
    const one = await approve(s.approvalId, e, await reauth(e, 'APPROVAL'));
    expect([one.statusCode, json(one).status], one.payload).toEqual([200, 'FAILED']);
    expect((await cancelledTickets(s.approvalId)).map((r) => r.ticket_id)).toEqual([finished]);
    expect((await caseRow(s.caseId))!.status).not.toBe('ACTIONED');
    const noticesBefore = notifier.calls;

    brokenSeats.clear();
    await getApproval(s.approvalId, f);
    const two = await approve(s.approvalId, f, await reauth(f, 'APPROVAL'));
    expect([two.statusCode, json(two).status], two.payload).toEqual([200, 'DONE']);
    expect(ticketCalls.map((x) => x.toSorted())).toEqual([sent, [broken]]);
    const rows = await cancelledTickets(s.approvalId);
    expect(rows.map((r) => r.ticket_id).sort()).toEqual(sent);
    expect(new Set(rows.map((r) => `${r.refund_amount}/${r.status}`))).toEqual(new Set([`${PRICE}/REFUND_PENDING`]));

    expect((await caseRow(s.caseId))!.status).toBe('ACTIONED');
    const executed = await admin.query<{ detail: { results: { ticketId: string; outcome: string; refundAmount: number }[] } }>("select detail from fraud_case_event where case_id = $1 and kind = 'ACTION_EXECUTED'", [s.caseId]);
    expect(executed.rows).toHaveLength(1);
    expect(new Map(executed.rows[0]!.detail.results.map((r) => [r.ticketId, [r.outcome, r.refundAmount]]))).toEqual(new Map(sent.map((id) => [id, ['ACCEPTED', PRICE]])));
    expect(notifier.calls).toBeGreaterThan(noticesBefore);
  }, 120_000);
});
