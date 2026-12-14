// 실제 purchase 마이그레이션으로 앱만 한 판 되돌린다(FIX-migrate-rollback-2026-12-14, D-T55 ①, F-09-2, BAS-060).
// 정본: docs/devops.md §7.2 '앱만 되돌릴 때의 마이그레이션 잡', ADR-0467. 옛 이미지의 마이그레이션 잡은 앞선 DB를 확인하고 아무것도 바꾸지 않는다.
// 정비 역할의 파티션 함수 권한(ADR-0458)은 v1.0.0의 역할 SQL에 없다. 옛 역할 SQL이 돌면 새 파드와 정비 잡이 쓰는 권한이 사라질 수 있다.
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type MigrationClient, runMigrations } from '@peaket/platform/migrations';
import pg from 'pg';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { migratePurchase } from '../scripts/migrate.mjs';
import { type PostgresContainer, startPostgres } from './postgres.js';

const SVC = fileURLToPath(new URL('..', import.meta.url));
const FUNCTIONS = ['public.peaket_partition_attach(text, date)', 'public.peaket_partition_drop(text, date)'];

let container: PostgresContainer | undefined;
let db: pg.Client;
let old = '';

beforeAll(async () => {
  container = await startPostgres();
  db = new pg.Client({ connectionString: container.url });
  await db.connect();
  old = mkdtempSync(join(tmpdir(), 'peaket-purchase-old-'));
}, 300_000);

afterAll(async () => {
  await db?.end();
  container?.stop();
  if (old) rmSync(old, { recursive: true, force: true });
});

const sqlFiles = (dir: string) => readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();

/** 지금 파일에서 마지막 하나가 없는 판(바로 앞 이미지). 뺀 파일 이름을 돌려준다 */
function previousImage(): { dir: string; removed: string } {
  const dir = join(old, 'migrations');
  cpSync(join(SVC, 'migrations'), dir, { recursive: true });
  const removed = sqlFiles(dir).at(-1)!;
  rmSync(join(dir, removed));
  const path = join(dir, 'meta', '_journal.json');
  const journal = JSON.parse(readFileSync(path, 'utf8')) as { entries: { tag: string }[] };
  expect(journal.entries.pop()?.tag).toBe(removed.slice(0, -'.sql'.length));
  writeFileSync(path, JSON.stringify(journal), 'utf8');
  return { dir, removed };
}

/** v1.0.0 꼴의 역할 SQL(파티션 함수 권한 없음)에 그 권한을 거두는 문장을 더한다. 도는지 안 도는지가 권한으로 드러난다 */
function previousRoles(): { path: string; sql: string } {
  const now = readFileSync(join(SVC, 'db', 'roles.sql'), 'utf8').split('\n');
  const kept = now.filter((line) => !line.includes('peaket_partition_'));
  expect(kept.length, '지금 역할 SQL에 파티션 함수 권한이 있다').toBeLessThan(now.length);
  const sql = `${kept.join('\n')}\nREVOKE EXECUTE ON FUNCTION ${FUNCTIONS.join(', ')} FROM "purchase_maintenance";\n`;
  const path = join(old, 'roles.sql');
  writeFileSync(path, sql, 'utf8');
  return { path, sql };
}

const canRunFunctions = async () =>
  (await db.query<{ attach: boolean; drop: boolean }>("SELECT has_function_privilege('purchase_maintenance', $1, 'EXECUTE') AS attach, has_function_privilege('purchase_maintenance', $2, 'EXECUTE') AS drop", FUNCTIONS)).rows[0];
/** 적용 기록의 모든 칸. 행 판(xmin)까지 보아 같은 값으로 다시 쓴 것도 잡는다 */
const ledger = async () => (await db.query('SELECT m.*, m.applied_at::text AS applied_at_text, m.xmin::text AS row_version FROM peaket_migration m ORDER BY applied_at, name')).rows;

test('[ASVS v5.0.0-13.2.2] D-T55 ① 실제 purchase 마이그레이션에서 마지막 파일이 없는 판으로 되돌려도 정비 권한이 남는다', async () => {
  const granted = { attach: true, drop: true };
  expect((await migratePurchase(container!.url)).applied).toEqual(sqlFiles(join(SVC, 'migrations')));
  expect(await canRunFunctions()).toEqual(granted);
  const before = await ledger();

  const { dir, removed } = previousImage();
  const roles = previousRoles();
  const afterMigrate = vi.fn<(client: MigrationClient) => Promise<void>>(async () => {});
  const log: string[] = [];
  const result = await runMigrations({ client: db, dir, rolesFile: roles.path, afterMigrate, log: (line) => log.push(line) });
  expect(result).toEqual({ applied: [], adopted: [], pending: [], ahead: [removed], dryRun: false });
  expect(afterMigrate).not.toHaveBeenCalled();
  expect(log.filter((line) => line.startsWith('[rollback]') && line.includes(removed))).toHaveLength(1);
  expect(await canRunFunctions()).toEqual(granted);
  expect(await ledger()).toEqual(before);

  // 옛 역할 SQL이 돌았다면 위 단언이 깨진다(단언에 보는 힘이 있는지 직접 돌려 확인한다)
  await db.query(roles.sql);
  expect(await canRunFunctions()).toEqual({ attach: false, drop: false });

  // 다시 앞으로 올리면 적용할 파일은 없고 새 판의 역할 SQL이 권한을 돌려놓는다
  expect(await migratePurchase(container!.url)).toEqual({ applied: [], adopted: [], pending: [], ahead: [], dryRun: false });
  expect(await canRunFunctions()).toEqual(granted);
  expect(await ledger()).toEqual(before);
}, 300_000);
