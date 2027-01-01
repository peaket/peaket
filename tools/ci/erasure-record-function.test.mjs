// BAS-060 V-T32 ⑰ 정비·파기 역할은 Outbox에 파기 기록만 적는다(ADR-0555, ADR-0458). 실제 DB의 거절은 다섯 서비스의 통합 시험이 본다.
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const read = (f) => readFileSync(join(ROOT, f), 'utf8').replaceAll('\r\n', '\n');
const FILES = { core: 'services/core-svc/migrations/0147_production_image_record_retention.sql', payment: 'services/payment-svc/migrations/0052_erasure_record_function.sql', ops: 'services/ops-svc/migrations/0122_erasure_record_retention_hold.sql', ticket: 'services/ticket-svc/migrations/0073_paper_exchange_staff_retention.sql', purchase: 'services/purchase-svc/migrations/0073_box_office_staff_retention.sql' };
const bare = (sql) => sql.replace(/--[^\n]*/g, '');
const CREATE = /CREATE (?:OR REPLACE )?FUNCTION public\.peaket_erasure_record\(/;
const functionOf = (svc) => {
  const s = read(FILES[svc]);
  const at = s.search(CREATE);
  return s.slice(at, s.indexOf('$peaket$;', at) + 9).replace('CREATE OR REPLACE FUNCTION', 'CREATE FUNCTION');
};
const common = (svc) => functionOf(svc).replace(/-- 허용 대상 시작[\s\S]*?-- 허용 대상 끝/, '').replaceAll(`'${svc}-svc`, "'x-svc");

test('[ASVS v5.0.0-13.2.2] V-T32 ⑰ 다섯 서비스의 함수는 허용 대상만 다르고, 주인 권한·고정 경로로 돌며 PUBLIC에서 거둔다', () => {
  assert.equal(common('payment'), common('core'));
  assert.equal(common('ops'), common('core'));
  assert.equal(common('ticket'), common('core'));
  assert.equal(common('purchase'), common('core'));
  assert.match(common('core'), /SECURITY DEFINER\nSET search_path = pg_catalog, pg_temp\n/);
  assert.doesNotMatch(common('core'), /\bEXECUTE\b/, '받은 값으로 문장을 만들지 않는다');
  assert.deepEqual([...common('core').matchAll(/INSERT INTO (\S+)/g)].map((m) => m[1]), ['public.outbox']);
  assert.match(common('core'), /VALUES \(p_id, 'audit\.data-erased', /);
  for (const svc of Object.keys(FILES)) {
    const files = globSync(`services/${svc}-svc/migrations/*.sql`, { cwd: ROOT }).map((f) => f.replaceAll('\\', '/')).sort().filter((f) => CREATE.test(read(f)));
    // 함수를 다시 만든 가장 늦은 파일을 견준다. 바꿔 만들기는 처음 거둔 권한을 그대로 둔다
    assert.equal(files.at(-1), FILES[svc]);
    assert.match(bare(read(files[0])), /REVOKE ALL ON FUNCTION public\.peaket_erasure_record\(uuid, jsonb, jsonb\) FROM PUBLIC;/, files[0]);
  }
});

test('[ASVS v5.0.0-13.2.2] V-T32 ⑰-2 함수의 허용 대상은 플랫폼 목록에 있고, function 길로 적는 대상과 같다', () => {
  const targets = read('packages/platform/src/erasure.ts');
  for (const svc of Object.keys(FILES)) {
    const allowed = [...functionOf(svc).matchAll(/^    \('([a-z-]+)', '(?:ROW|PARTITION)'/gm)].map((m) => m[1]).sort();
    const called = globSync(`services/${svc}-svc/src/**/*.ts`, { cwd: ROOT })
      .flatMap((f) => [...read(f).matchAll(/(?:recordErasure|eraseAndRecord)\([^;]*?target: '([a-z-]+)'[^;]*?\}, 'function'\)/g)].map((m) => m[1]))
      .sort();
    assert.ok(allowed.length > 0, svc);
    assert.deepEqual(called, allowed, svc);
    for (const t of allowed) assert.match(targets, new RegExp(`^    '?${t}'?: \\{`, 'm'), t);
  }
});

/** 서비스 역할(Outbox에 넣을 수 있는 <서비스>_app)로 도는 자리. 여기 없는 자리는 'function' 길이어야 한다: 정비 역할은 Outbox에 바로 넣으면 42501로 지우기까지 되돌아간다 */
const SERVICE_ROLE_SITES = {
  'services/core-svc/src/modules/catalog/adapters/db/drizzle-catalog-repository.ts': ['wish'],
  'services/core-svc/src/modules/review/adapters/db/drizzle-review-store.ts': ['review'],
  'services/core-svc/src/withdrawal-retention.ts': ['(변수)', '(변수)', '(변수)'],
  'services/identity-svc/src/modules/session/adapters/db/drizzle-account-record-retention.ts': ['booth-reverification', 'staff-assignment'],
  'services/identity-svc/src/modules/session/adapters/db/drizzle-session-store.ts': ['account'],
  'services/identity-svc/src/modules/verification/adapters/db/drizzle-verification-store.ts': ['verification', 'verification-record'],
  'services/purchase-svc/src/modules/booking/adapters/db/drizzle-order-buyer-retention.ts': ['order-buyer', 'order-buyer-separate'],
  'services/purchase-svc/src/modules/inventory/adapters/db/drizzle-seat-hold-retention.ts': ['seat-hold'],
  'services/ops-svc/src/modules/investigations/adapters/db/fraud-retention.ts': ['fraud-event-record', 'fraud-rule-trial-list'],
  'services/ops-svc/src/modules/investigations/adapters/db/drizzle-fraud-evidence-store.ts': ['external-post'],
  'services/ticket-svc/src/modules/ticket/adapters/db/drizzle-transfer-store.ts': ['(변수)', 'admission-device'],
};

test('[ASVS v5.0.0-13.2.2] V-T32 ⑰-4 파기를 기록하는 모든 자리는 함수 길이거나 서비스 역할로 도는 것이 정해져 있다', () => {
  const direct = {};
  let sites = 0;
  for (const f of globSync('services/*/src/**/*.ts', { cwd: ROOT }).map((x) => x.replaceAll('\\', '/')).sort()) {
    const text = read(f).replace(/^\s*(?:\/\/|\*|\/\*).*$/gm, '');
    for (const m of text.matchAll(/\b(?:recordErasure|eraseAndRecord)\(/g)) {
      sites += 1;
      // 닫는 괄호까지 읽는다
      let depth = 1;
      let i = m.index + m[0].length;
      for (; depth > 0 && i < text.length; i++) depth += text[i] === '(' ? 1 : text[i] === ')' ? -1 : 0;
      const call = text.slice(m.index, i);
      if (/\}, 'function'\)$/.test(call)) continue;
      (direct[f] ??= []).push(/target: '([a-z-]+)'/.exec(call)?.[1] ?? '(변수)');
    }
  }
  assert.ok(sites >= 15, `자리 ${sites}개`);
  for (const list of Object.values(direct)) list.sort();
  assert.deepEqual(direct, SERVICE_ROLE_SITES);
});

test('[ASVS v5.0.0-13.2.2] V-T32 ⑰-3 정비·파기 역할이 Outbox에 바로 넣는 권한은 어디에도 남지 않는다', () => {
  const left = {};
  for (const file of [...globSync('services/*/migrations/*.sql', { cwd: ROOT }).sort(), ...globSync('services/*/db/roles.sql', { cwd: ROOT })]) {
    const svc = file.replaceAll('\\', '/').split('/')[1];
    for (const m of bare(read(file)).matchAll(/\b(GRANT|REVOKE)\s+([^;]*?)\s+ON\s+(?:TABLE\s+)?(?:"?public"?\.)?"?outbox"?\s+(?:TO|FROM)\s+([^;]+);/gi)) {
      if (!/\b(?:INSERT|ALL)\b/i.test(m[2])) continue;
      for (const role of m[3].split(',').map((r) => r.trim().replaceAll('"', ''))) if (/_(?:maintenance|audit_purge|purge_writer|purger|erasure_reader|retention_reader)$/.test(role)) left[`${svc} ${role}`] = m[1].toUpperCase();
    }
  }
  assert.ok('core-svc core_maintenance' in left && 'ops-svc ops_audit_purge' in left, '권한 문장을 읽지 못했다');
  assert.deepEqual(Object.entries(left).filter(([, last]) => last === 'GRANT'), []);
});
