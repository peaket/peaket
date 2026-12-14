// identity-svc 앱 로그인이 업무 표에 가진 권한이 db/roles.sql에 적힌 것과 정확히 같은지 실제 PostgreSQL 18에서 본다(F-09-2, BAS-060 FAG ③~⑤,
// 계획 docs/review/plans/FIX-app-role-grants-2026-12-14.md §3.1·§4). 무대는 실제 migrateIdentity만 돌린 DB이고 주인도 앱 로그인도 슈퍼유저가 아니다
// (packages/platform/test-int/partition-service-stage.ts). 슈퍼유저는 권한 검사를 지나쳐 모두 거짓으로 통과하므로 준비 끝에 로그인부터 확인한다.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  appLoginFacts,
  appRefusals,
  EXPECTED_APP_REFUSALS,
  expectedAppLogin,
  grantsIn,
  ownedByApp,
  partitionPrivileges,
  privilegesOf,
  readWhile,
  tableNames,
  unusedIn,
} from '../../../packages/platform/test-int/app-role-stage.js';
import { serviceStage, type ServiceStage } from '../../../packages/platform/test-int/partition-service-stage.js';
import { sqlstate } from '../../../packages/platform/test-int/partition-stage.js';
import { migrateIdentity } from '../scripts/migrate.mjs';
import { type PostgresContainer, startPostgres } from './postgres.js';

const DB = 'identity';
const ROLES = readFileSync(fileURLToPath(new URL('../db/roles.sql', import.meta.url)), 'utf8');

let container: PostgresContainer | undefined;
let s: ServiceStage;

beforeAll(async () => {
  container = await startPostgres();
  s = await serviceStage({ adminUrl: container.url, db: DB, migrate: migrateIdentity });
  expect(await appLoginFacts(s.app)).toEqual(expectedAppLogin(DB));
}, 300_000);

afterAll(async () => {
  await s?.close();
  container?.stop();
});

describe('identity-svc 앱 역할의 표 권한(FIX-app-role-grants-2026-12-14)', () => {
  test('[ASVS v5.0.0-13.2.2] BAS-060 FAG ③ identity: 앱 로그인이 가진 권한이 roles.sql에 적힌 것과 정확히 같고, 모든 표가 권한이나 앱이 쓰지 않는 표 가운데 한 곳에 있다', async () => {
    const written = grantsIn(ROLES, `${DB}_app`);
    expect(await privilegesOf(s.app)).toEqual(written);
    // 두 쪽이 함께 비어 같은 것을 통과로 세지 않는다
    expect([...Object.keys(written.tables), ...unusedIn(ROLES)].sort()).toEqual(await tableNames(s.admin));
    expect(written.tables['outbox']).toEqual(['INSERT']);
    expect(written.sequences).toEqual({ outbox_seq: ['USAGE'] });
    expect(await partitionPrivileges(s.app)).toEqual({ partitions: expect.any(Number), granted: [] });
  });

  test('[ASVS v5.0.0-13.2.2] BAS-060 FAG ③ identity: 앱 로그인은 표를 비우거나 만들거나 고치지 못하고 주인이 되지 못하며, 릴레이·정비 로그인은 자기 몫만, 역할 없는 로그인은 아무것도 갖지 않는다', async () => {
    expect(await appRefusals(s.app, s.logins.owner)).toEqual(EXPECTED_APP_REFUSALS);
    expect(await privilegesOf(s.relay)).toEqual(grantsIn(ROLES, `${DB}_outbox_relay`));
    expect(await privilegesOf(s.maintenance)).toEqual(grantsIn(ROLES, `${DB}_maintenance`));
    expect(await privilegesOf(s.none)).toEqual({ tables: {}, sequences: {}, schemas: [] });
  });

  test('[ASVS v5.0.0-13.2.2] BAS-060 FAG ⑤ identity: 앱 로그인은 탈퇴한 본인확인 기록을 보존 표에 넣고 기한이 지난 것을 지우되, 옮긴 기록은 읽지도 고치지도 못한다', async () => {
    const [due, kept] = [randomUUID(), randomUUID()];
    const insert = `insert into retention.verification_record (account_id, source_record, verified_at, moved_at, delete_at) values ($1, 'fag-secret', now(), now(), now() + $2::interval) on conflict (account_id) do nothing`;
    expect(await sqlstate(s.app, insert, [due, '-1 day'])).toBe('ok');
    expect(await sqlstate(s.app, insert, [kept, '1 year'])).toBe('ok');
    expect(await sqlstate(s.app, 'select source_record from retention.verification_record')).toBe('42501');
    expect(await sqlstate(s.app, 'select * from retention.verification_record')).toBe('42501');
    expect(await sqlstate(s.app, 'delete from retention.verification_record where account_id = $1 returning source_record', [due])).toBe('42501');
    expect(await sqlstate(s.app, `update retention.verification_record set delete_at = now()`)).toBe('42501');
    expect(await sqlstate(s.app, 'delete from retention.verification_record where delete_at <= now() returning account_id')).toBe('ok');
    const left = await s.admin.query<{ id: string }>('select account_id::text as id from retention.verification_record');
    expect(left.rows.map((r) => r.id)).toEqual([kept]);
  });

  // 이 DB의 권한과 서버의 역할을 바꾸므로 마지막에 둔다
  test('[ASVS v5.0.0-13.2.2] BAS-060 FAG ④ identity: 손으로 준 권한은 대기 파일이 없는 다음 마이그레이션이 거두고, 그동안 도는 연결은 읽기가 끊기지 않는다', async () => {
    await s.owner.query('grant select, delete, truncate on public.outbox to "identity_app"; grant update on public.peaket_migration to "identity_app"');
    const opened = await privilegesOf(s.app);
    expect([opened.tables['outbox'], opened.tables['peaket_migration']]).toEqual([['SELECT', 'INSERT', 'DELETE', 'TRUNCATE'], ['UPDATE']]);
    const during = await readWhile(s.app, 'select 1 from public.account limit 1', async () => {
      expect((await migrateIdentity(s.ownerUrl)).applied).toEqual([]);
    });
    expect(during.answers).toEqual(['ok']);
    expect(during.reads).toBeGreaterThan(10);
    expect(await privilegesOf(s.app)).toEqual(grantsIn(ROLES, 'identity_app'));
  }, 120_000);

  test('[ASVS v5.0.0-13.2.2] BAS-060 FAG ④ identity: 앱 역할이 DB와 표의 주인인 로컬 데모 꼴에서는 마이그레이션을 되풀이해도 주인의 권한을 거두지 않는다', async () => {
    const tables = (await tableNames(s.admin)).length;
    expect(await ownedByApp({ adminUrl: container!.url, db: DB, migrate: migrateIdentity })).toEqual({ full: tables, lacking: [], outbox: 'ok' });
  }, 180_000);
});
