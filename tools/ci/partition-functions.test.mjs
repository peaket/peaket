// 정비 역할의 파티션 함수: 마이그레이션 일곱 파일과 db/roles.sql 여섯 파일의 정적 검사(F-09-2, BAS-060, 계획 docs/review/plans/F-09-2-maintenance-functions.md §5.1 ①②).
// 단언 값의 출처: 함수 이름·허용 표·잠금 시간·search_path·권한은 docs/data.md §2 '정비 역할의 파티션 함수', 파일 이름은 계획 §3.1(core 번호는 감독 결정 2026-12-14로 0082).
// 함수가 실제로 도는지는 packages/platform/test-int와 서비스 test-int의 partition-functions.int.test.ts가 PostgreSQL 18에서 본다.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (path) => readFileSync(join(ROOT, path), 'utf8').replaceAll('\r\n', '\n');

const SERVICES = ['core', 'identity', 'ops', 'payment', 'purchase', 'ticket'];
/** 서비스 → 번호(계획 §3.1) */
const NUMBERS = { core: '0082', identity: '0045', ops: '0068', payment: '0043', purchase: '0050', ticket: '0026' };
const FILES = {
  ...Object.fromEntries(SERVICES.map((s) => [s, `services/${s}-svc/migrations/${NUMBERS[s]}_partition_maintenance_functions.sql`])),
  template: 'packages/platform/template/migrations/0004_partition_maintenance_functions.sql',
};
/** 함수 → 잠금 기다림 한도(ms): 붙이기 2초, 지우기 0.3초(docs/data.md §2 함수 표) */
const FUNCTIONS = { peaket_partition_attach: 2_000, peaket_partition_drop: 300 };

const ALLOW_START = '-- 허용 표 시작';
const ALLOW_END = '-- 허용 표 끝';
const ALLOW = /[ \t]*-- 허용 표 시작[^\n]*\n([\s\S]*?)[ \t]*-- 허용 표 끝[^\n]*/g;

/** 주석(줄·묶음)을 뺀 SQL. 주석에 적은 '쓰지 않는다'는 글이 금지 낱말로 걸리지 않게 한다 */
const withoutComments = (sql) => sql.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ');

/** `CREATE FUNCTION public.<이름>( … )`부터 달러 인용 몸과 끝 세미콜론까지. 없으면 undefined */
function functionText(sql, name) {
  const at = sql.search(new RegExp(String.raw`\bCREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+"?public"?\."?${name}"?\s*\(`, 'i'));
  if (at < 0) return undefined;
  const rest = sql.slice(at);
  const open = /\$[a-z_]*\$/i.exec(rest);
  if (!open) return undefined;
  const bodyEnd = rest.indexOf(open[0], open.index + open[0].length);
  if (bodyEnd < 0) return undefined;
  const end = rest.indexOf(';', bodyEnd + open[0].length);
  return end < 0 ? undefined : rest.slice(0, end + 1);
}

/** docs/data.md 허용 표에서 DB마다 허용한 부모 표 */
function allowedFromDocs() {
  const lines = read('docs/data.md').split('\n');
  const head = lines.findIndex((l) => l.startsWith('| 서비스 DB | 허용 표 |'));
  assert.ok(head >= 0, 'docs/data.md에 정비 역할의 파티션 함수 허용 표가 있다');
  const out = Object.fromEntries(SERVICES.map((s) => [s, []]));
  for (const line of lines.slice(head + 2)) {
    if (!line.startsWith('|')) break;
    const [, db, table] = line.split('|').map((c) => c.trim());
    const name = /^`([a-z_]+)`$/.exec(table)?.[1];
    assert.ok(name, `허용 표 칸을 읽지 못했다: ${line.slice(0, 80)}`);
    const services = db.startsWith('여섯 모두') ? SERVICES : [db];
    for (const s of services) {
      assert.ok(out[s], `모르는 서비스 DB: ${db}`);
      out[s].push(name);
    }
  }
  return out;
}

const lockTimeoutMs = (text) => {
  const m = /\bSET\s+lock_timeout\s*(?:=|TO)\s*'?([\d.]+)\s*(ms|s)?'?/i.exec(text);
  return m ? Number(m[1]) * (m[2]?.toLowerCase() === 's' ? 1_000 : 1) : undefined;
};

test('BAS-060 F092F ① 파티션 함수 마이그레이션은 여섯 서비스와 템플릿에 있고 저널이 있는 서비스는 저널에도 있으며, 두 함수의 몸은 허용 표만 다르고 글자가 같다', () => {
  assert.deepEqual(Object.values(FILES).filter((f) => !existsSync(join(ROOT, f))), [], '없는 파일');
  const reference = {};
  for (const [name, file] of Object.entries(FILES)) {
    const sql = read(file);
    for (const fn of Object.keys(FUNCTIONS)) {
      const text = functionText(sql, fn);
      assert.ok(text, `${file}: ${fn} 정의가 없다`);
      assert.equal(text.split(ALLOW_START).length - 1, 1, `${file}: ${fn}의 '${ALLOW_START}'는 하나다`);
      assert.equal(text.split(ALLOW_END).length - 1, 1, `${file}: ${fn}의 '${ALLOW_END}'는 하나다`);
      const rest = text.replace(ALLOW, '');
      assert.ok(!rest.includes(ALLOW_START) && !rest.includes(ALLOW_END), `${file}: ${fn}의 허용 표 표시가 줄 꼴이 아니다`);
      reference[fn] ??= { file, rest };
      assert.equal(rest, reference[fn].rest, `${file}: ${fn}의 허용 표 밖 글이 ${reference[fn].file}과 다르다`);
    }
    if (name === 'template' || !existsSync(join(ROOT, `services/${name}-svc/migrations/meta/_journal.json`))) continue;
    const entries = JSON.parse(read(`services/${name}-svc/migrations/meta/_journal.json`)).entries;
    const at = entries.findIndex((e) => e.tag === `${NUMBERS[name]}_partition_maintenance_functions`);
    assert.ok(at > 0, `${name}: _journal.json에 줄이 없다`);
    assert.ok(entries[at].when > entries[at - 1].when, `${name}: when은 앞 줄보다 크다`);
  }
});

test('BAS-060 F092F ① 두 함수의 허용 표는 docs/data.md의 서비스별 목록과 같고 템플릿은 outbox만이다', () => {
  const want = { ...allowedFromDocs(), template: ['outbox'] };
  // 문서 표를 잘못 읽어 빈 목록끼리 견주지 않게 먼저 본다
  assert.deepEqual(want, {
    core: ['outbox', 'notification_delivery'],
    identity: ['outbox'],
    ops: ['outbox'],
    payment: ['outbox'],
    purchase: ['outbox', 'seat_hold'],
    ticket: ['outbox'],
    template: ['outbox'],
  });
  for (const [name, file] of Object.entries(FILES)) {
    const sql = read(file);
    for (const fn of Object.keys(FUNCTIONS)) {
      const [region] = [...(functionText(sql, fn) ?? '').matchAll(ALLOW)].map((m) => withoutComments(m[1]));
      const tables = [...(region ?? '').matchAll(/\(\s*'([^']*)'/g)].map((m) => m[1]);
      assert.deepEqual([...tables].sort(), [...want[name]].sort(), `${file}: ${fn}의 허용 표`);
    }
  }
});

test('[ASVS v5.0.0-13.2.2] [ASVS v5.0.0-15.2.2] BAS-060 F092F ① 두 함수는 주인 권한으로 돌고 search_path와 잠금 기다림(붙이기 2초·지우기 0.3초)을 고정하고 날 단위 interval을 쓰지 않으며, 같은 트랜잭션 파일에서 PUBLIC의 실행 권한을 거둔다', () => {
  for (const file of Object.values(FILES)) {
    const sql = read(file);
    assert.ok(!/^\s*-- peaket:no-transaction/m.test(sql), `${file}: 트랜잭션 파일이어야 한다(만들기와 PUBLIC 거두기가 한 번에 보이게)`);
    const code = withoutComments(sql);
    for (const [fn, lockMs] of Object.entries(FUNCTIONS)) {
      const text = withoutComments(functionText(sql, fn) ?? '');
      const where = `${file}: ${fn}`;
      assert.match(text, /\(\s*p_parent\s+text\s*,\s*p_start\s+date\s*\)\s*RETURNS\s+text\b/i, `${where} 인자와 돌려주는 꼴`);
      assert.match(text, /\bSECURITY\s+DEFINER\b/i, where);
      assert.match(text, /\bSET\s+search_path\s*(?:=|TO)\s*'?pg_catalog'?\s*,\s*'?pg_temp'?(?=\s)/i, `${where} search_path`);
      assert.equal(lockTimeoutMs(text), lockMs, `${where} lock_timeout(ms)`);
      // STRICT면 빈 값이 22023이 아니라 조용히 NULL이 된다. CASCADE는 딸린 것을 함께 지우고, CONCURRENTLY는 함수 안에서 돌 수 없다
      assert.deepEqual(text.match(/\b(?:STRICT|CASCADE|CONCURRENTLY|RETURNS\s+NULL\s+ON\s+NULL\s+INPUT)\b/gi), null, `${where} 금지 낱말`);
      // timestamptz에서 '90 days'를 빼면 부른 세션의 시간대(서머타임)로 센다. 시간 단위(2,160시간)나 날짜끼리의 셈만 쓴다(계획 §3.1 지우기 2)
      assert.deepEqual(text.match(/\binterval\s*'[^']*\bdays?\b[^']*'|'[^']*\bdays?\b[^']*'\s*::\s*interval\b|\bmake_interval\s*\([^)]*\bdays\b/gi), null, `${where} 날 단위 interval`);
    }
    // 발송 기록 보존 90일은 시간 단위 2,160시간이다(docs/data.md §2 허용 표). 통합 시험은 달 하나의 폭으로만 본다
    assert.match(withoutComments(functionText(sql, 'peaket_partition_drop') ?? ''), /\binterval\s*'2160 hours'/i, `${file}: 지우기의 발송 기록 보존 기간`);
    const revoked = [...code.matchAll(/\bREVOKE\s+ALL(?:\s+PRIVILEGES)?\s+ON\s+FUNCTION\s+([^;]*?)\s+FROM\s+PUBLIC\s*;/gi)].map((m) => m[1]).join(',');
    for (const fn of Object.keys(FUNCTIONS)) assert.match(revoked, new RegExp(String.raw`\bpublic\.${fn}\s*\(\s*text\s*,\s*date\s*\)`, 'i'), `${file}: ${fn}을 PUBLIC에서 거두지 않는다`);
    // 정비 역할은 db/roles.sql이 만든다. 여기서 주면 네 서비스의 새 DB에서 역할이 없어 마이그레이션이 멈춘다(계획 §3.1)
    assert.deepEqual(code.match(/\bGRANT\b/gi), null, `${file}: GRANT는 db/roles.sql에만 둔다`);
  }
});

/** 문장(주석 뺀 글을 DO 블록 밖의 세미콜론으로 나눈다) */
const statements = (sql) =>
  withoutComments(sql)
    .replace(/\bDO\s+(\$[a-z_]*\$)[\s\S]*?\1\s*;/gi, '')
    .split(';')
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

/** 역할 파일 하나의 잘못 목록. 빈 목록이면 맞다 */
function roleProblems(sql, db) {
  const problems = [];
  const list = statements(sql);
  const maintenance = `${db}_maintenance`;
  for (const fn of Object.keys(FUNCTIONS)) {
    const signature = new RegExp(String.raw`\bpublic\.${fn}\s*\(\s*text\s*,\s*date\s*\)`, 'i');
    const grantees = list
      .filter((s) => /^GRANT\b/i.test(s) && signature.test(s))
      .flatMap((s) => (/^GRANT EXECUTE ON FUNCTION\b/i.test(s) ? s.slice(s.search(/\bTO\b(?!.*\bTO\b)/i) + 2).split(',').map((r) => r.trim().replaceAll('"', '')) : [`EXECUTE가 아닌 권한: ${s}`]));
    if (grantees.join() !== maintenance) problems.push(`${fn} 실행 권한을 받는 역할: [${grantees.join()}]`);
    if (!list.some((s) => /^REVOKE (?:ALL|ALL PRIVILEGES|EXECUTE) ON FUNCTION\b/i.test(s) && signature.test(s) && /\bFROM PUBLIC$/i.test(s))) problems.push(`${fn}을 PUBLIC에서 거두지 않는다`);
  }
  const toMaintenance = list.filter((s) => /^GRANT\b/i.test(s) && new RegExp(String.raw`\bTO\b.*"?\b${maintenance}\b"?`, 'i').test(s));
  for (const s of toMaintenance) {
    if (!/\bON\b/i.test(s)) problems.push(`정비 역할을 다른 역할에 넣는다: ${s}`);
    if (/\bWITH GRANT OPTION\b/i.test(s)) problems.push(`정비 역할이 권한을 남에게 줄 수 있다: ${s}`);
    if (/\bON(?: TABLE)? (?:"?public"?\.)?"?outbox"?(?=[\s,])/i.test(s) && !/^GRANT MAINTAIN ON\b/i.test(s)) problems.push(`정비 역할에 Outbox의 MAINTAIN 밖 권한을 준다: ${s}`);
  }
  return problems;
}

test('[ASVS v5.0.0-13.2.2] BAS-060 F092F ② 서비스 여섯 db/roles.sql은 두 함수의 실행 권한을 정비 역할에만 주고 PUBLIC에서 거두며, 정비 역할에 Outbox 읽기·지우기나 다른 역할의 구성원 자격을 주지 않는다', () => {
  assert.deepEqual(Object.fromEntries(SERVICES.map((s) => [s, roleProblems(read(`services/${s}-svc/db/roles.sql`), s)])), Object.fromEntries(SERVICES.map((s) => [s, []])));
});

test('[ASVS v5.0.0-13.2.2] BAS-060 F092F ② 판정 자체: 맞는 역할 파일은 통과하고, 넓힌 파일은 저마다 걸린다', () => {
  const both = 'public.peaket_partition_attach(text, date), public.peaket_partition_drop(text, date)';
  const good = `GRANT MAINTAIN ON outbox TO "x_maintenance";\nREVOKE ALL ON FUNCTION ${both} FROM PUBLIC;\nGRANT EXECUTE ON FUNCTION ${both} TO "x_maintenance";\n`;
  assert.deepEqual(roleProblems(good, 'x'), []);
  const bad = {
    '앱 역할에도 준다': good.replace(/TO "x_maintenance";\n$/, 'TO "x_maintenance", "x_app";\n'),
    'PUBLIC에 준다': `${good}GRANT EXECUTE ON FUNCTION public.peaket_partition_drop(text, date) TO PUBLIC;`,
    '하나만 준다': good.replace(`GRANT EXECUTE ON FUNCTION ${both}`, 'GRANT EXECUTE ON FUNCTION public.peaket_partition_attach(text, date)'),
    'PUBLIC을 거두지 않는다': good.replace(/REVOKE[^;]*;/, ''),
    'Outbox를 읽게 한다': `${good}GRANT SELECT ON outbox TO "x_maintenance";`,
    'Outbox를 지우게 한다': `${good}GRANT MAINTAIN, DELETE ON "outbox" TO "x_maintenance";`,
    '주인 역할에 넣는다': `${good}GRANT "x_ddl" TO "x_maintenance";`,
    '남에게 줄 수 있다': good.replace(/"x_maintenance";\n$/, '"x_maintenance" WITH GRANT OPTION;\n'),
  };
  assert.deepEqual(Object.entries(bad).filter(([, sql]) => roleProblems(sql, 'x').length === 0).map(([name]) => name), []);
});
