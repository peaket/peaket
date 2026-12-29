// 로컬 관제 콘솔 더미 데이터 도구: 로컬 DB만 받아들이는지, 몇 번 만들어도 같은 ID인지 본다. DB에는 닿지 않는다
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deleteSql, eventIdOf, isLocalDemoUrl, isLoopbackPublish, table, uid } from './dev-console-content/lib.mjs';
import { buildWorld } from './dev-console-content/world.mjs';
import { opsCaseTables } from './dev-console-content/ops-cases.mjs';
import { parseArgs } from './dev-console-content.mjs';

const STAFF = Object.fromEntries(['minho', 'sujin', 'jun', 'daeun', 'second'].map((k) => [k, uid('test-staff', k)]));
const NOW = Date.UTC(2026, 11, 29, 14, 0);
const idsOf = (w) => ({ fans: w.fans.map((f) => f.id), events: w.events.map((e) => e.id), tickets: w.orders.flatMap((o) => o.items.map((x) => x.ticketId)) });

test('이 PC의 peaket_demo_* DB 주소만 받는다', () => {
  assert.equal(isLocalDemoUrl('postgres://u:p@127.0.0.1:55432/peaket_demo_ops'), true);
  assert.equal(isLocalDemoUrl('postgres://u:p@localhost:55432/peaket_demo_core'), true);
  for (const url of ['postgres://u:p@db.example.test:5432/peaket_demo_ops', 'postgres://u:p@127.0.0.1:55432/peaket_ops', 'postgres://u:p@127.0.0.1.example.test/peaket_demo_ops', '', undefined]) assert.equal(isLocalDemoUrl(url), false, String(url));
});

test('컨테이너의 포트가 이 PC 안에서만 열렸을 때만 받는다', () => {
  assert.equal(isLoopbackPublish('127.0.0.1:55432\n'), true);
  for (const text of ['0.0.0.0:55432\n', '127.0.0.1:55432\n[::]:55432\n', '']) assert.equal(isLoopbackPublish(text), false, text);
});

test('시각이 달라도 ID는 같고 서로 겹치지 않는다', () => {
  const first = idsOf(buildWorld(NOW, STAFF));
  assert.deepEqual(idsOf(buildWorld(NOW + 3 * 86_400_000, STAFF)), first);
  const all = Object.values(first).flat();
  assert.equal(new Set(all).size, all.length);
});

test('회차 ID는 판매 표의 로컬 개발용 파티션 안에 든다', () => {
  assert.match(eventIdOf(0x81), /^e0000081-5eed-4000-8000-/);
});

test('실행 중인 승인과 보냈다는 명령처럼 배경 작업이 집어 갈 상태를 만들지 않는다', () => {
  const tables = opsCaseTables(buildWorld(NOW, STAFF));
  const rows = (name) => tables.filter((t) => t.name === name).flatMap((t) => t.rows);
  assert.ok(rows('approval_request').length > 0);
  assert.equal(rows('approval_request').some((r) => r.status === 'EXECUTING'), false);
  assert.equal(rows('booking_restriction').some((r) => r.status === 'ACTIVE'), false);
});

test('지울 때 그 행을 가리키는 행을 먼저 지운다', () => {
  const children = new Map([['parent', [{ child: 'child', columns: 'parent_id', parentColumns: 'id' }]]]);
  const [first, second] = deleteSql(table('parent', [{ id: 'a' }]), children).split('\n');
  assert.match(first, /^delete from child where \(parent_id\) in \(select id from parent where/);
  assert.match(second, /^delete from parent where/);
});

test('모르는 인자와 함께 쓸 수 없는 인자는 거절한다', () => {
  assert.deepEqual(parseArgs(['--clean', '--server-root', 'D:/x']), { ok: true, mode: 'clean', serverRoot: 'D:/x' });
  for (const argv of [['--clean', '--dry-run'], ['--force'], ['--server-root']]) assert.equal(parseArgs(argv).ok, false, argv.join(' '));
});
