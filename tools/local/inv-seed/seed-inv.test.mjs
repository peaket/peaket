// 조사 갈래 시험 시드 시험(docs/features/forensic-replay.md §5.5, docs/streaming.md §10 ST-T21·ST-T24, F-04-10).
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildInvSeed } from './seed-inv.mjs';

const args = {
  seed: 'seed-A',
  eventId: '11111111-1111-7111-8111-111111111111',
  performanceDate: '2026-12-01',
  seats: 1_000,
  queueSize: 200,
  windowMs: 120_000,
  botRatio: 0.1,
};
const seed = buildInvSeed(args);

test('ST-T21 ⑪ 시드가 같은 생성기 시드로 같은 inv 행을 만들고 심어 둔 묶음을 넣는다', () => {
  const again = buildInvSeed({ ...args });
  assert.equal(JSON.stringify(again), JSON.stringify(seed));
  assert.notEqual(JSON.stringify(buildInvSeed({ ...args, seed: 'seed-B' })), JSON.stringify(seed));
  assert.ok(seed.stats.sessions > 0);
  // 9개 계정이 같은 결제 수단으로 27장
  assert.equal(seed.bundles.paymentNine.accountIds.length, 9);
  assert.equal(seed.bundles.paymentNine.saleCount, 27);
  const payLinks = seed.links.filter((l) => l.kind === 'PAYMENT_METHOD' && l.value === seed.bundles.paymentNine.paymentRef);
  assert.equal(new Set(payLinks.map((l) => l.account_id)).size, 9);
  // 입장 토큰 없이 홀드한 계정 하나: QUEUE_ENTER·ADMIT 없이 HOLD_TRY만
  const bypass = seed.bundles.bypass.accountId;
  const steps = seed.steps.filter((s) => s.account_id === bypass);
  assert.ok(steps.map((s) => s.step).includes('HOLD_TRY'));
  assert.ok(!steps.map((s) => s.step).includes('ADMIT'));
  assert.ok(!steps.map((s) => s.step).includes('QUEUE_ENTER'));
  // 가족 두 계정은 같은 연락처, 이동통신 같은 IP 50개는 OTHER, 행동만 비슷한 10개, 약한 결제 연결 둘
  assert.equal(seed.bundles.family.accountIds.length, 2);
  const contacts = seed.links.filter((l) => l.kind === 'CONTACT' && l.value === seed.bundles.family.contactRef);
  assert.deepEqual(new Set(contacts.map((l) => l.account_id)), new Set(seed.bundles.family.accountIds));
  assert.equal(seed.bundles.mobile.accountIds.length, 50);
  const mobile = seed.requests.filter((r) => seed.bundles.mobile.accountIds.includes(r.account_id));
  assert.ok(mobile.every((r) => r.ip === seed.bundles.mobile.ip && r.net_class === 'OTHER'));
  assert.equal(seed.bundles.similarBehavior.accountIds.length, 10);
  assert.equal(seed.behaviors.filter((b) => seed.bundles.similarBehavior.pids.includes(b.pid)).length, 10);
  assert.equal(seed.bundles.weakPair.accountIds.length, 2);
  const weak = seed.links.filter((l) => l.kind === 'PAYMENT_METHOD' && l.value === seed.bundles.weakPair.paymentRef);
  assert.deepEqual(new Set(weak.map((l) => l.account_id)), new Set(seed.bundles.weakPair.accountIds));
});

test('FX-T25 ① 시드에 같은 단계를 200ms 안에 밟은 계정 다섯과 201ms 늦은 계정 하나가 있다', () => {
  const { accountIds, lateAccountId } = seed.bundles.together;
  assert.equal(accountIds.length, 5);
  const times = (account) => new Map(seed.steps.filter((s) => s.account_id === account).map((s) => [s.step, Date.parse(s.ts)]));
  for (const step of ['QUEUE_ENTER', 'ADMIT', 'HOLD_TRY', 'PAY_TRY', 'SALE']) {
    const five = accountIds.map((a) => times(a).get(step));
    assert.ok(Math.max(...five) - Math.min(...five) <= 200, step);
    assert.equal(times(lateAccountId).get(step) - Math.max(...five), 201, step);
  }
});

test('ST-T24 ⑥ 시드 회차의 retain_until이 공연일 + 30일이다', () => {
  const retain = '2026-12-31T00:00:00.000Z';
  for (const row of [...seed.requests, ...seed.steps, ...seed.behaviors, ...seed.links]) {
    assert.equal(row.retain_until, retain);
    assert.equal(row.event_id, args.eventId);
  }
  assert.deepEqual(new Set(seed.steps.map((s) => s.ingested_at)), new Set(['2026-12-01T09:00:00.000Z']));
  // 적재 시각을 따로 주면 보존 끝은 공연일을 따르고 적재 시각만 바뀐다(TTL이 지난 뒤에도 판 해시 시험이 서게)
  const moved = buildInvSeed({ ...args, performanceDate: '2030-01-01', ingestedAt: '2026-12-01T09:00:00.000Z' });
  assert.deepEqual(new Set(moved.steps.map((s) => s.retain_until)), new Set(['2030-01-31T00:00:00.000Z']));
  assert.deepEqual(new Set(moved.steps.map((s) => s.ingested_at)), new Set(['2026-12-01T09:00:00.000Z']));
});

// 명령줄 그대로(--out 파일)를 두 번 돌려 바이트를 견준다. 파일 쓰기와 명령 조립까지가 판정 대상이라 자식 프로세스를 쓴다.
const SEED_SCRIPT = fileURLToPath(new URL('./seed-inv.mjs', import.meta.url));
function runSeedCli(dir, name, seedValue) {
  const out = join(dir, name);
  const run = spawnSync(
    process.execPath,
    [SEED_SCRIPT, '--event', '22222222-2222-7222-8222-222222222222', '--performance-date', '2026-12-05', '--seed', seedValue, '--out', out],
    { encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '' } },
  );
  assert.equal(run.status, 0, `seed-inv.mjs가 실패했다: ${run.stderr}`);
  return readFileSync(out);
}

test('FX-T1 ⑪ 같은 시드의 조사 갈래 시험 시드 파일은 두 번 만들어도 SHA-256이 같고 다른 시드면 다르다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fx-t1-seed-'));
  try {
    const first = runSeedCli(dir, 'a.json', 'fx-t1-inv');
    const second = runSeedCli(dir, 'b.json', 'fx-t1-inv');
    const other = runSeedCli(dir, 'c.json', 'fx-t1-inv-b');
    const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
    // 빈 파일끼리 같아 통과하는 길을 막는다: 행이 든 시드 파일이다
    const parsed = JSON.parse(first.toString('utf8'));
    assert.ok(parsed.stats.sessions > 0, '세션이 없는 시드 파일이다');
    assert.ok(parsed.steps.length > 0, 'inv_step 행이 없다');
    assert.equal(parsed.bundles.paymentNine.accountIds.length, 9);
    assert.equal(sha(second), sha(first), '같은 시드인데 바이트가 다르다');
    assert.ok(second.equals(first));
    assert.notEqual(sha(other), sha(first), '다른 시드인데 바이트가 같다');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
