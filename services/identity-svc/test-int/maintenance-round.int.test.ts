// identity-svc 릴레이의 정비 일 한 바퀴를 실제 로그인으로 돌린다(F-09-2, BAS-060 FMT ②, 계획 docs/review/plans/FIX-maintenance-tasks-2026-12-14.md §3.2·§4.1·§5).
// 정본: docs/data.md §2 '정비 역할이 도는 일과 권한': identity의 자기 정비 일은 서비스 역할로, Outbox 파티션 일 둘만 정비 역할로 돈다.
// 서비스 연결은 표 주인 로그인이다(identity_app에 표 권한을 주는 문장이 저장소에 없다, 계획 §5). 정비 로그인의 권한이 늘지 않은 것도 함께 본다.
import { createDatabase, type Database, fakeClock, MaintenanceRunner, type MaintenanceTask } from '@peaket/platform';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { recorded } from '../../../packages/platform/test-int/maintenance-round.js';
import { serviceStage, type ServiceStage } from '../../../packages/platform/test-int/partition-service-stage.js';
import { expectedLogins, kst, loginFacts, sqlstate } from '../../../packages/platform/test-int/partition-stage.js';
import { migrateIdentity } from '../scripts/migrate.mjs';
import * as maintenance from '../src/maintenance-tasks.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const OUTBOX_TASKS = ['outbox-partitions-ensure', 'outbox-partitions-drop'];
/** 라벨 키가 없을 때의 identity 정비 일(withdrawal.int.test.ts와 같은 목록) */
const IDENTITY_TASKS = [
  'withdrawal-finish',
  'signup-incomplete-purge',
  'ad-consent-reconfirm',
  'verification-renewal',
  'refresh-hash-expired',
  'reauth-use-expired',
  'session-label-expired',
  'conflict-attempt-purge',
  'verification-record-purge',
  'restricted-hold-expired',
  'admin-known-source-expired',
  'admin-login-step-expired',
  'admin-refresh-hash-expired',
  'admin-invite-expired',
  'admin-account-request-expired',
  'admin-reauth-expired',
  'account-hold-closed',
  'staff-assignment-expired',
  'staff-promoter-missing',
  'session-ended-purge',
  'staff-assignment-purge',
  'booth-reverification-purge',
];

type Assemble = (o: { maintenanceDatabase: Database; serviceDatabase: Database; clock: ReturnType<typeof fakeClock> }) => MaintenanceTask[];
function relayTasks(): Assemble {
  // type-escape: 구현 전에는 이 이름이 없어 시험 파일이 타입 검사를 지나지 못한다 F-09-2
  const f = (maintenance as unknown as { identityRelayMaintenanceTasks?: Assemble }).identityRelayMaintenanceTasks;
  if (!f) throw new Error('구현 없음: src/maintenance-tasks.ts가 identityRelayMaintenanceTasks를 내놓지 않는다');
  return f;
}

let container: PostgresContainer | undefined;
let s: ServiceStage;
let maintenanceDatabase: Database;
let serviceDatabase: Database;

beforeAll(async () => {
  container = await startPostgres();
  s = await serviceStage({ adminUrl: container.url, db: 'identity', migrate: migrateIdentity });
  expect(await loginFacts(s.ownerUrl, s.maintenanceUrl)).toEqual(expectedLogins('identity'));
  maintenanceDatabase = createDatabase({ url: s.maintenanceUrl, applicationName: 'maintenance-round-it', max: 2 });
  serviceDatabase = createDatabase({ url: s.ownerUrl, applicationName: 'maintenance-round-service-it', max: 2 });
}, 300_000);
afterAll(async () => {
  await maintenanceDatabase?.close();
  await serviceDatabase?.close();
  await s?.close();
  container?.stop();
});

test('[ASVS v5.0.0-13.2.2] BAS-060 FMT ② identity: 릴레이의 정비 일 한 바퀴가 실패 없이 기한 지난 본인확인 처리 기록과 리프레시 토큰 해시를 지우고 기한 안의 것은 남기며, 유예가 지난 탈퇴 계정의 개인정보와 본인확인 행을 정리한다', async () => {
  const [account, session] = [randomUUID(), randomUUID()];
  await s.owner.query(`insert into account (id, status, created_at) values ($1, 'ACTIVE', now() - interval '2 days')`, [account]);
  await s.owner.query(
    `insert into session (id, account_id, refresh_hash, refresh_family, absolute_expires_at, idle_expires_at, login_verdict) values ($1, $2, $3, $4, now() + interval '20 days', now() + interval '20 days', 'ALLOW')`,
    [session, account, randomBytes(32), randomUUID()],
  );
  const hash = async (expires: string): Promise<string> => {
    const h = randomBytes(32);
    await s.owner.query(`insert into refresh_token_hash (hash, session_id, refresh_family, issued_at, expires_at) values ($1, $2, $3, now() - interval '10 days', now() + $4::interval)`, [h, session, randomUUID(), expires]);
    return h.toString('hex');
  };
  await hash('-3 days');
  const keptHash = await hash('3 days');
  const record = async (deleteAt: string): Promise<string> => {
    const id = randomUUID();
    await s.owner.query(`insert into retention.verification_record (account_id, source_record, verified_at, moved_at, delete_at) values ($1, 'fmt', now() - interval '300 days', now() - interval '300 days', now() + $2::interval)`, [id, deleteAt]);
    return id;
  };
  await record('-3 days');
  const keptRecord = await record('3 days');

  // 만 14세 미만으로 정리를 시작하고 유예(10분 [가정])가 지난 계정. withdrawal-finish가 계정을 비운 뒤 본인확인 쪽 저장소까지 간다
  const closing = randomUUID();
  await s.owner.query(
    `insert into account (id, status, nickname, email, phone, saved_booker_name, saved_booker_phone, created_at, closure_reason, closure_started_at)
     values ($1, 'WITHDRAWAL_PENDING', 'fmt', 'fmt@peaket.test', '01000000000', 'fmt', '01000000000', now() - interval '200 days', 'UNDER_14', now() - interval '3 days')`,
    [closing],
  );
  await s.owner.query(`insert into identity_verification (account_id, ci_hmac, ci_hmac_key_version, pid, pid_key_version, verified_at, source_record) values ($1, $2, 1, $3, 1, now() - interval '200 days', 'fmt')`, [closing, randomBytes(32), randomBytes(32)]);

  const clock = fakeClock({ now: kst(s.today, '04:30:00') });
  const round = recorded(relayTasks()({ maintenanceDatabase, serviceDatabase, clock }));
  const { ran, failed } = await new MaintenanceRunner({ service: 'identity-svc', clock, leader: { isLeader: () => true }, tasks: round.tasks }).tick();
  expect({ ran: ran.sort(), failed, failures: round.failures }).toEqual({ ran: [...OUTBOX_TASKS, ...IDENTITY_TASKS].sort(), failed: [], failures: {} });
  // 탈퇴한 계정은 확인한 날부터 1년 동안 처리 기록만 보존 표에 남는다(docs/data.md retention.verification_record)
  expect((await s.owner.query<{ id: string }>('select account_id::text as id from retention.verification_record')).rows.map((r) => r.id).sort()).toEqual([keptRecord, closing].sort());
  expect((await s.owner.query('select account_id from identity_verification')).rows).toEqual([]);
  expect((await s.owner.query('select status, nickname, email, phone, saved_booker_name, saved_booker_phone from account where id = $1', [closing])).rows).toEqual([
    { status: 'DELETED', nickname: null, email: null, phone: null, saved_booker_name: null, saved_booker_phone: null },
  ]);
  expect((await s.owner.query<{ h: string }>(`select encode(hash, 'hex') as h from refresh_token_hash`)).rows).toEqual([{ h: keptHash }]);
}, 60_000);

test('[ASVS v5.0.0-13.2.2] BAS-060 FMT ② identity: 정비 로그인은 계정·세션·본인확인 표를 읽지 못한다(업무 일을 옮기며 권한을 늘리지 않는다)', async () => {
  const out: Record<string, string> = {};
  for (const table of ['account', 'session', 'refresh_token_hash', 'identity_verification', 'retention.verification_record', 'admin_account']) out[table] = await sqlstate(s.maintenance, `select 1 from ${table} limit 1`);
  expect(out).toEqual({ account: '42501', session: '42501', refresh_token_hash: '42501', identity_verification: '42501', 'retention.verification_record': '42501', admin_account: '42501' });
});
