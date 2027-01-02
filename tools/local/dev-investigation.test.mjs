// 로컬 부정 거래 조사(dev-investigation.mjs)와 더 주는 설정(dev-settings.mjs). 실제 저장소는 쓰지 않는다.
// 실행: node --test tools/local/dev-investigation.test.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { devContentPlan } from './dev-content.mjs';
import { accessLogStatements, INVESTIGATION_EVENT_ID, writeEventDates } from './dev-investigation.mjs';
import { LOCAL_HOLIDAYS, LOCAL_VAPID_PUBLIC_KEY, localKey, localTrustRules } from './dev-settings.mjs';
import { DEMO_TRUST_RULES } from './demo-objects.mjs';
import { buildInvSeed } from './inv-seed/seed-inv.mjs';

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const HOUR = 3_600_000;
const scheduleOf = (plan) => plan.productions.find((p) => p.eventId === INVESTIGATION_EVENT_ID);

test('F-04-19 조사 시드 회차는 판매 중이고, 다시 켜도 처음 정한 일정을 지킨다', () => {
  const first = scheduleOf(devContentPlan(new Date('2027-01-02T00:00:00Z')));
  const later = scheduleOf(devContentPlan(new Date('2027-01-20T00:00:00Z'), new Map([[INVESTIGATION_EVENT_ID, first.openAt]])));
  assert.deepEqual([later.openAt, later.startsAt, later.saleEndsAt], [first.openAt, first.startsAt, first.saleEndsAt]);
  assert.ok(later.saleEndsAt > new Date('2027-02-20T00:00:00Z'));
});

test('F-04-19 일정을 지키지 않는 시드 회차는 켤 때마다 지금 기준으로 다시 잡는다', () => {
  const opens = (iso) => devContentPlan(new Date(iso), new Map()).productions[0].openAt.getTime();
  assert.equal(opens('2027-01-03T00:00:00Z') - opens('2027-01-02T00:00:00Z'), 24 * HOUR);
});

test('FX-T25 조사 시험 자료를 옮겨도 단계 사이의 간격과 묶음은 그대로다', () => {
  const at = { eventId: INVESTIGATION_EVENT_ID, performanceDate: '2027-03-01' };
  const original = buildInvSeed(at);
  const shiftMs = Date.parse('2027-01-02T03:00:00Z') - Date.parse('2026-11-28T09:00:00.000Z');
  const moved = buildInvSeed({ ...at, saleStartMs: Date.parse('2027-01-02T03:00:00Z'), accountIdOf: (name) => `id-${name}` });
  assert.equal(moved.steps.length, original.steps.length);
  for (const i of [0, moved.steps.length - 1]) assert.equal(Date.parse(moved.steps[i].ts) - Date.parse(original.steps[i].ts), shiftMs);
  assert.deepEqual(moved.bundles.together.accountIds, original.bundles.together.accountIds.map((name) => `id-${name}`));
  const names = [...moved.steps, ...moved.links, ...moved.requests].map((r) => r.account_id).filter(Boolean);
  assert.ok(names.every((id) => id.startsWith('id-')));
});

test('F-04-10 공연일은 한국 날짜로 쓴다', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'peaket-dates-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let asked;
  await writeEventDates(join(dir, 'a', 'dates.json'), async (sql) => {
    asked = sql;
    return { rows: [{ id: 'e1', date: '2027-01-03' }] };
  });
  assert.match(asked, /at time zone 'Asia\/Seoul'/);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'a', 'dates.json'), 'utf8')), { events: { e1: '2027-01-03' } });
});

test('F-03-8 접속기록 표는 한 대짜리 저장소의 모양이고 비밀번호 자리가 남지 않는다', () => {
  const statements = accessLogStatements(ROOT, "pa'ss");
  assert.ok(statements.some((s) => s.startsWith('CREATE TABLE IF NOT EXISTS access_log.access_log\n')));
  for (const s of statements) assert.doesNotMatch(s, /Replicated|\$\{|\{replica\}/);
  assert.ok(statements.some((s) => s.includes("BY 'pa\\'ss'")));
});

test('ADR-0728 로컬 설정: 열쇠는 쓸 곳마다 다르고 다시 켜도 같으며, 공휴일은 날짜 차례다', () => {
  assert.equal(localKey('seed', 'a'), localKey('seed', 'a'));
  assert.notEqual(localKey('seed', 'a'), localKey('seed', 'b'));
  assert.equal(Buffer.from(localKey('seed', 'a'), 'base64').length, 32);
  assert.deepEqual([...LOCAL_HOLIDAYS].sort(), [...LOCAL_HOLIDAYS]);
  assert.ok(readFileSync(join(ROOT, 'apps', 'README.md'), 'utf8').includes(`\`${LOCAL_VAPID_PUBLIC_KEY}\``));
});

test('ADR-0728 로컬 봇 규칙은 기기 신호만 느슨하게 하고 통신망 신호는 데모와 같다', () => {
  const rules = localTrustRules(DEMO_TRUST_RULES);
  assert.ok(rules.params.device.accountsFrom > 10);
  assert.deepEqual(rules.params.network, DEMO_TRUST_RULES.params.network);
  assert.deepEqual(rules.intensities, DEMO_TRUST_RULES.intensities);
});
