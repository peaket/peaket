// F-04-15-stage 합성 FRAUD_ACTION 승인 업무 시드 단위 시험(LCH-310).
// 정본: docs/review/plans/F-04-15-stage.md §3.1·§3.2·§4.1, docs/api/openapi.yaml ApprovalRequest·FraudCaseSummary,
// docs/design/d5-screen-blueprint.md §7.7, docs/data.md fraud_case·fraud_cluster.
// Docker 없이 돈다. 시드 모듈(tools/local/fraud-approval-seed.mjs)은 구현 전이라 아직 없다(시험 먼저).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const seed = await import('./fraud-approval-seed.mjs').catch(() => undefined);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TAG = 'lch310-s-unit';
const REQUESTER = '0194c310-0000-7000-8000-000000000001';
const OWNER = '0194c310-0000-7000-8000-000000000002';
const NOW = Date.parse('2026-12-09T04:00:00.000Z');
const DAY = 86_400_000;

const guard = (o) => {
  assert.ok(seed, '시드 모듈(tools/local/fraud-approval-seed.mjs)이 없다');
  return seed.seedGuard({
    env: 'local',
    databaseUrl: 'postgres://peaket:peaket@127.0.0.1:5432/ops',
    identityDatabaseUrl: 'postgres://peaket:peaket@127.0.0.1:5432/identity',
    argv: ['--check', '--tag', TAG],
    ...o,
  });
};

const synthetic = (o = {}) => {
  assert.ok(seed, '시드 모듈(tools/local/fraud-approval-seed.mjs)이 없다');
  return seed.syntheticFraudApprovals({ tag: TAG, variants: ['restrict', 'cancel', 'own'], nowMs: NOW, requesterId: REQUESTER, ownerId: OWNER, ...o });
};

const idsOf = (v, out = new Set()) => {
  if (typeof v === 'string') {
    if (UUID.test(v)) out.add(v);
  } else if (Array.isArray(v)) {
    for (const x of v) idsOf(x, out);
  } else if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) {
      if (k === 'sourceRecord') continue;
      idsOf(x, out);
    }
  }
  return out;
};

test('LCH-310-S ⓐ 시드는 PEAKET_ENV local·ci에서만 쓴다', () => {
  for (const env of [undefined, '', 'demo', 'staging', 'prod', 'Local']) {
    const r = guard({ env });
    assert.equal(r.ok, false, `PEAKET_ENV=${String(env)}는 거부해야 한다`);
    assert.equal(r.code, 2);
    if (env !== undefined && env !== '') assert.match(r.message, new RegExp(env, 'i'));
  }
  for (const env of ['local', 'ci']) assert.equal(guard({ env }).ok, true, env);
  // --check는 저장소를 만들지 않고 env만 본다. DB 주소가 없어도 통과한다(DB에 닿지 않는다)
  const checked = guard({ databaseUrl: undefined, identityDatabaseUrl: undefined });
  assert.deepEqual({ ok: checked.ok, mode: checked.mode }, { ok: true, mode: '--check' });
});

test('LCH-310-S ⓑ DB 호스트가 루프백이 아니면 쓰지 않는다', () => {
  const argv = ['--apply', '--tag', TAG, '--requester', REQUESTER];
  const url = (host) => `postgres://peaket:peaket@${host}:5432/peaket`;
  for (const host of ['10.0.0.5', 'db.internal', 'postgres', '127.0.0.1.example.com']) {
    const ops = guard({ argv, databaseUrl: url(host), identityDatabaseUrl: url('127.0.0.1') });
    assert.equal(ops.ok, false, `ops 호스트 ${host}`);
    assert.equal(ops.code, 2);
    const identity = guard({ argv, databaseUrl: url('127.0.0.1'), identityDatabaseUrl: url(host) });
    assert.equal(identity.ok, false, `identity 호스트 ${host}`);
    assert.equal(identity.code, 2);
  }
  for (const host of ['127.0.0.1', 'localhost', '[::1]']) {
    const r = guard({ argv, databaseUrl: url(host), identityDatabaseUrl: url(host) });
    assert.equal(r.ok, true, host);
    assert.equal(r.mode, '--apply');
  }
});

test('LCH-310-S ⓒ 인자 검사', () => {
  const bad = (argv) => {
    const r = guard({ argv });
    assert.equal(r.ok, false, argv.join(' '));
    assert.equal(r.code, 2);
  };
  bad([]);
  bad(['--apply', '--apply', '--tag', TAG, '--requester', REQUESTER]);
  bad(['--check', '--tag', TAG, '--requester', REQUESTER, '--bogus']);
  bad(['--check', '--tag', '', '--requester', REQUESTER]);
  bad(['--apply', '--tag', TAG, '--requester', REQUESTER, '--variant', 'bogus']);
  bad(['--apply', '--tag', TAG, '--requester', 'not-a-uuid']);
  bad(['--apply', '--tag', TAG, '--requester', REQUESTER, '--owner', 'not-a-uuid']);
  bad(['--check']);
  // --check는 저장소를 만들지 않는다: 주소가 없어도 되고, ops-svc dist를 읽지 않아도 돈다
  const ok = guard({ argv: ['--check', '--tag', TAG, '--requester', REQUESTER], databaseUrl: undefined, identityDatabaseUrl: undefined });
  assert.equal(ok.ok, true);
  assert.equal(ok.mode, '--check');
  assert.deepEqual(ok.variants, ['restrict', 'cancel', 'own']);
});

test('LCH-310-S ⓓ 같은 태그는 같은 ID, 다른 태그는 겹치지 않는다', () => {
  const a = synthetic();
  const b = synthetic();
  assert.deepEqual(a, b);
  const other = synthetic({ tag: `${TAG}-other`, requesterId: '0194c310-0000-7000-8000-000000000021', ownerId: '0194c310-0000-7000-8000-000000000022' });
  const idsA = idsOf(a);
  const idsOther = idsOf(other);
  assert.ok(idsA.size >= 10);
  for (const id of idsA) assert.equal(idsOther.has(id), false, `겹친 ID ${id}`);
  // 모든 ID·계정 ID가 UUID 꼴이다
  for (const id of idsA) assert.match(id, UUID);
  for (const account of a.verificationAccounts) assert.match(account, UUID);
});

test('LCH-310-S ⓔ 요약 값은 서버 기본값과 다르고 합성 표시가 있다', () => {
  const s = synthetic();
  assert.notEqual(s.cluster.limitPerPerson, 4);
  assert.notEqual(s.cluster.scoreBand, 'HIGH');
  assert.equal(s.cluster.sharedAttributes.length, 2);
  assert.equal(s.cluster.purchaseCount, 7);
  assert.notEqual(s.cases[0].reasonCategory, 'MACRO_BOT');
  assert.equal(s.snapshot.invHash.length, 64);
  assert.match(s.snapshot.invHash, /^[0-9a-f]{64}$/);
  for (const c of s.cases) {
    assert.match(String(c.investigatorOpinion), /^\[합성 시드\]/);
    assert.ok(c.events.some((e) => /^\[합성 시드\]/.test(String(e.note ?? e.detail?.note ?? c.investigatorOpinion))));
    // 요청·기한·마감이 15:30 UTC라 KST(다음 날 00:30) 날짜와 다르다
    const requested = c.events.find((e) => e.kind === 'ACTION_REQUESTED').occurredAtMs;
    const a = s.approvals.find((x) => x.caseId === c.caseId);
    for (const t of [requested, a.dueAtMs, c.cancelDeadlineAtMs]) {
      assert.equal(new Date(t).getUTCHours(), 15);
      assert.equal(new Date(t).getUTCMinutes(), 30);
      assert.notEqual(new Date(t).getUTCDate(), new Date(t + 9 * 3_600_000).getUTCDate(), 'UTC 날짜와 KST 날짜가 같다');
    }
    assert.ok(a.dueAtMs > requested);
    assert.ok(c.cancelDeadlineAtMs >= requested);
    assert.ok(a.dueAtMs - requested <= 3 * DAY);
  }
});

function fakeStores() {
  const cases = new Map();
  const approvals = new Map();
  let requests = 0;
  return {
    investigations: {
      putCase: async (c) => {
        if (!cases.has(c.caseId)) cases.set(c.caseId, structuredClone(c));
      },
      getCase: async (id) => cases.get(id) ?? null,
      putSnapshot: async () => undefined,
      latestSnapshot: async () => null,
      putClusters: async () => undefined,
      getCluster: async () => null,
    },
    approvals: {
      get: async (id) => approvals.get(id) ?? null,
      request: async (r) => {
        requests += 1;
        approvals.set(r.approvalId, structuredClone(r));
      },
    },
    counts: () => ({ requests, cases: cases.size, approvals: approvals.size }),
  };
}

test('LCH-310-S ⓕ 두 번 적용하면 두 번째는 모두 건너뛴다', async () => {
  const records = synthetic();
  const s = fakeStores();
  const first = await seed.applyFraudApprovalSeed({ investigations: s.investigations, approvals: s.approvals, records, nowMs: NOW });
  assert.equal(first.created, records.approvals.length);
  assert.equal(first.skipped, 0);
  assert.equal(first.approvals.length, records.approvals.length);
  assert.deepEqual(first.approvals.map((a) => a.variant).sort(), ['cancel', 'own', 'restrict']);
  assert.deepEqual([...first.verificationAccounts].sort(), [...records.verificationAccounts].sort());
  const calls = s.counts().requests;
  const second = await seed.applyFraudApprovalSeed({ investigations: s.investigations, approvals: s.approvals, records, nowMs: NOW + 1_000 });
  assert.equal(second.created, 0);
  assert.equal(second.skipped, records.approvals.length);
  assert.equal(s.counts().requests, calls, '건너뛴 승인은 다시 쓰지 않는다');
});

test('F04C ① 시드의 ACTION_REQUESTED.detail은 사건·승인과 같은 회차 ID를 싣는다', () => {
  // IR-02: 읽는 쪽(DrizzleFraudApprovalStore.get)이 사건 기록 detail에서 회차 ID를 찾는다. 시드가 비워 두면 ''가 된다.
  for (const eventId of [undefined, '0194c310-0000-7000-8000-0000000000aa']) {
    const s = eventId === undefined ? synthetic() : synthetic({ eventId });
    assert.equal(s.cases.length, 3);
    for (const c of s.cases) {
      const requested = c.events.find((e) => e.kind === 'ACTION_REQUESTED');
      const approval = s.approvals.find((a) => a.caseId === c.caseId);
      assert.ok(requested, 'ACTION_REQUESTED가 없다');
      assert.ok(approval, '사건의 승인 업무가 없다');
      assert.equal(requested.detail.eventId, c.eventId);
      assert.equal(requested.detail.eventId, approval.eventId);
      assert.equal(c.eventId, eventId ?? s.snapshot.eventId);
    }
  }
});

test('LCH-310-S ⓖ identity 행은 대상 팬 계정마다 같게 만들어진다', () => {
  const accounts = ['0194c310-0000-7000-8000-000000000011', '0194c310-0000-7000-8000-000000000012'];
  const a = seed.identitySeedRowsFor(accounts, TAG);
  const b = seed.identitySeedRowsFor(accounts, TAG);
  assert.equal(a.accounts.length, accounts.length);
  assert.equal(a.verifications.length, accounts.length);
  assert.deepEqual(a, b);
  assert.ok(a.accounts.every((x) => x.status === 'ACTIVE'));
  assert.ok(a.verifications.every((x) => x.ciHmac.length === 32 && x.pid.length === 32));
  assert.ok(a.verifications.every((x) => x.ciHmacKeyVersion === 1 && x.pidKeyVersion === 1));
  assert.ok(a.verifications.every((x) => x.sourceRecord === `STAGE_FRAUD_SEED:${TAG}`));
  assert.equal(new Set(a.verifications.map((x) => x.ciHmac.toString('hex'))).size, accounts.length);
  assert.equal(new Set(a.verifications.map((x) => x.pid.toString('hex'))).size, accounts.length);
  const otherTag = seed.identitySeedRowsFor(accounts, `${TAG}-other`);
  for (let i = 0; i < accounts.length; i += 1) {
    assert.notEqual(a.verifications[i].ciHmac.toString('hex'), otherTag.verifications[i].ciHmac.toString('hex'));
    assert.notEqual(a.verifications[i].pid.toString('hex'), otherTag.verifications[i].pid.toString('hex'));
  }
  const otherAccount = seed.identitySeedRowsFor([accounts[0], '0194c310-0000-7000-8000-000000000013'], TAG);
  assert.notEqual(a.verifications[1].ciHmac.toString('hex'), otherAccount.verifications[1].ciHmac.toString('hex'));
});
