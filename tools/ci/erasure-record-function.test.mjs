// BAS-060 V-T32 ⑰ 정비·파기 역할은 Outbox에 파기 기록만 적는다(ADR-0555, ADR-0458). 실제 DB의 거절은 세 서비스의 통합 시험이 본다.
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const read = (f) => readFileSync(join(ROOT, f), 'utf8').replaceAll('\r\n', '\n');
const FILES = { core: 'services/core-svc/migrations/0113_erasure_record_function.sql', payment: 'services/payment-svc/migrations/0052_erasure_record_function.sql', ops: 'services/ops-svc/migrations/0090_erasure_record_function.sql' };
const bare = (sql) => sql.replace(/--[^\n]*/g, '');
const functionOf = (svc) => { const s = read(FILES[svc]); return s.slice(s.indexOf('CREATE FUNCTION'), s.indexOf('$peaket$;') + 9); };
const common = (svc) => functionOf(svc).replace(/-- 허용 대상 시작[\s\S]*?-- 허용 대상 끝/, '').replaceAll(`'${svc}-svc`, "'x-svc");

test('[ASVS v5.0.0-13.2.2] V-T32 ⑰ 세 서비스의 함수는 허용 대상만 다르고, 주인 권한·고정 경로로 돌며 PUBLIC에서 거둔다', () => {
  assert.equal(common('payment'), common('core'));
  assert.equal(common('ops'), common('core'));
  assert.match(common('core'), /SECURITY DEFINER\nSET search_path = pg_catalog, pg_temp\n/);
  assert.doesNotMatch(common('core'), /\bEXECUTE\b/, '받은 값으로 문장을 만들지 않는다');
  assert.deepEqual([...common('core').matchAll(/INSERT INTO (\S+)/g)].map((m) => m[1]), ['public.outbox']);
  assert.match(common('core'), /VALUES \(p_id, 'audit\.data-erased', /);
  for (const f of Object.values(FILES)) assert.match(bare(read(f)), /REVOKE ALL ON FUNCTION public\.peaket_erasure_record\(uuid, jsonb, jsonb\) FROM PUBLIC;/, f);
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
