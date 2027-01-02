// 로컬 시험 계정 보강 명령(dev-accounts.mjs, ADR-0719 결정 13). DB와 서버에는 닿지 않는다. 비밀 파일은 임시 폴더에 둔다.
import { beforeEach, afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyLocalAccounts, assertLocalIdentity, grantSql, LOCAL_ACCOUNTS, localAccountSecrets, missingOf, parseArgs, PASSKEY_ACCOUNTS } from './dev-accounts.mjs';
import { readSeed } from './demo-auth.mjs';

const LOCAL = { PEAKET_ENV: 'local', PEAKET_DATABASE_URL: 'postgres://identity_app:pw-secret@127.0.0.1:55432/peaket_demo_identity' };
let dir;
let secretsFile;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dev-accounts-'));
  secretsFile = join(dir, 'secrets.json');
  writeFileSync(secretsFile, JSON.stringify({ version: 1, dbPassword: 'keep', accounts: Object.fromEntries(['sujin', 'jun', 'minho'].map((key) => [key, { password: 'keep-too', totpSeed: 'A' }])), passkeys: {} }));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const ALL_IDS = Object.values(PASSKEY_ACCOUNTS).map((a) => a.id);
const LOCAL_IDS = Object.values(LOCAL_ACCOUNTS).map((a) => a.id);
const SEED_IDS = ALL_IDS.filter((id) => !LOCAL_IDS.includes(id));
const NOTHING = { accounts: [], passkeys: [], designations: [] };

/** identity DB의 대역. 부트스트랩이 계정을, 쓰기가 나머지 둘을 넣는다 */
function fakeDatabase({ accounts = SEED_IDS } = {}) {
  const state = { accounts, passkeys: [], designations: [] };
  const runs = [];
  const writes = [];
  return {
    runs,
    writes,
    deps: {
      serverRoot: dir,
      secretsFile,
      identityEnv: LOCAL,
      rows: () => [{ ...state }],
      write: (sql) => {
        writes.push(sql);
        state.passkeys = ALL_IDS;
        state.designations = missingOf({ accounts: ALL_IDS, passkeys: ALL_IDS, designations: [] }).designations.map((d) => `${d.accountId}:${d.kind}`);
      },
      run: (command, args, options) => {
        const bootstrap = JSON.parse(readFileSync(options.env.PEAKET_DEMO_BOOTSTRAP_FILE, 'utf8'));
        runs.push({ args, bootstrap });
        state.accounts = [...state.accounts, ...bootstrap.accounts.map((a) => a.id)];
      },
    },
  };
}

test('LCH-150 dev-accounts ① 로컬 서버가 아니거나 DB가 이 PC에 없으면 비밀 파일도 DB도 건드리지 않고 멈춘다', () => {
  const before = readFileSync(secretsFile, 'utf8');
  for (const env of [{ ...LOCAL, PEAKET_ENV: 'demo' }, { ...LOCAL, PEAKET_ENV: undefined }, { ...LOCAL, PEAKET_DATABASE_URL: 'postgres://u:pw-secret@db.example.com/x' }, { PEAKET_ENV: 'local' }]) {
    const db = fakeDatabase();
    assert.throws(() => applyLocalAccounts({ ...db.deps, identityEnv: env }), (e) => /멈춥니다/.test(e.message) && !e.message.includes('pw-secret'));
    assert.deepEqual([db.runs, db.writes], [[], []]);
  }
  assert.equal(readFileSync(secretsFile, 'utf8'), before);
  assert.doesNotThrow(() => assertLocalIdentity(LOCAL));
});

test('LCH-150 dev-accounts ② 두 번 돌려도 계정은 한 번만 만들고 비밀 값은 그대로다. 있던 계정의 값도 바꾸지 않는다', () => {
  const db = fakeDatabase();
  assert.deepEqual(applyLocalAccounts(db.deps), NOTHING);
  const first = readFileSync(secretsFile, 'utf8');
  applyLocalAccounts(db.deps);
  assert.equal(readFileSync(secretsFile, 'utf8'), first);
  assert.equal(db.writes[0], db.writes[1]);
  const secrets = JSON.parse(first);
  assert.deepEqual([secrets.dbPassword, secrets.accounts.sujin], ['keep', { password: 'keep-too', totpSeed: 'A' }]);
  assert.equal(db.runs.length, 1);
  const [{ bootstrap }] = db.runs;
  assert.deepEqual(bootstrap.accounts.map((a) => a.key), Object.keys(LOCAL_ACCOUNTS));
  assert.deepEqual(bootstrap.accounts[0], { key: 'hana', id: LOCAL_ACCOUNTS.hana.id, email: 'hana@peaket.test', displayName: '하나', role: 'cs_lead', ...secrets.accounts.hana, passkeys: [] });
  // 비밀이 든 입력 파일은 남지 않는다
  assert.deepEqual(readdirSync(dir), ['secrets.json']);
});

test('LCH-150 dev-accounts ③ 부트스트랩이 실패해도 비밀이 든 입력 파일을 지운다', () => {
  const db = fakeDatabase();
  const run = () => {
    throw new Error('exit 1');
  };
  assert.throws(() => applyLocalAccounts({ ...db.deps, run }), /exit 1/);
  assert.equal(existsSync(join(dir, 'local-accounts-bootstrap.json')), false);
  assert.deepEqual(db.writes, []);
});

test('LCH-150 dev-accounts ④ 계정은 있는데 비밀 파일에 값이 없으면 새로 만들지 않고 멈춘다', () => {
  const db = fakeDatabase({ accounts: [LOCAL_ACCOUNTS.hana.id] });
  const before = readFileSync(secretsFile, 'utf8');
  assert.throws(() => applyLocalAccounts(db.deps), /비밀 파일에 그 값이 없습니다/);
  assert.equal(readFileSync(secretsFile, 'utf8'), before);
});

test('LCH-150 dev-accounts ⑤ SQL에는 개인키와 비밀번호가 없고, 창에는 그 계정의 패스키 열쇠가 들어간다', () => {
  applyLocalAccounts(fakeDatabase().deps);
  const { accounts, passkeys } = JSON.parse(readFileSync(secretsFile, 'utf8'));
  const sql = grantSql(passkeys);
  for (const secret of [passkeys.hana.privateKeyPkcs8, accounts.hana.password, accounts.hana.totpSeed]) assert.equal(sql.includes(secret), false);
  const opened = localAccountSecrets(secretsFile, 'hana');
  assert.equal(opened.passkey.privateKey, passkeys.hana.privateKeyPkcs8);
  assert.equal(Buffer.from(opened.passkey.userHandle, 'base64url').toString('hex'), LOCAL_ACCOUNTS.hana.id.replaceAll('-', ''));
  assert.throws(() => localAccountSecrets(join(dir, 'none.json'), 'hana'), /--apply/);
});

test('LCH-150 dev-accounts ⑥ 더한 계정은 배포하는 데모의 시드에 없고, 모르는 인자는 거절한다', () => {
  const seed = readSeed();
  for (const { key, email } of Object.values(LOCAL_ACCOUNTS)) assert.equal(seed.accounts.some((a) => a.key === key || a.email === email), false);
  // 조사관 지정을 받을 수 있는 역할이다
  assert.equal(seed.accounts.find((a) => a.key === 'second-commander').role, 'commander');
  assert.deepEqual(parseArgs([], 'C:/server'), { apply: false, serverRoot: 'C:/server' });
  for (const argv of [['--aply'], ['--server-root'], ['--server-root', '--apply']]) assert.throws(() => parseArgs(argv), /쓰는 법/);
});

test('LCH-150 dev-accounts ⑦ 2인 승인을 끝낼 수 있게 CS 책임자·총괄·파트너 관리자마다 패스키가 있는 사람이 둘 이상이다', () => {
  const seed = readSeed();
  const withPasskey = [...seed.adminPasskeys.map(({ accountKey }) => seed.accounts.find((a) => a.key === accountKey).role), ...Object.values(PASSKEY_ACCOUNTS).map((a) => a.role)];
  for (const role of ['cs_lead', 'commander', 'partner_admin']) assert.ok(withPasskey.filter((r) => r === role).length >= 2, role);
  // 시드에서 온 계정은 시드의 역할 그대로다
  for (const key of ['jun', 'minho']) assert.equal(PASSKEY_ACCOUNTS[key].role, seed.accounts.find((a) => a.key === key).role);
});
