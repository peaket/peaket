#!/usr/bin/env node
// 로컬 개발 서버(dev-stack)의 시험 계정을 보강한다(ADR-0719 결정 13). 로컬 전용이고 배포하는 데모의 시드에는 넣지 않는다.
// - 패스키가 있는 CS 책임자 하나(hana)를 더한다. 비밀번호·인증 앱 시드·패스키 열쇠는 지금의 로컬 비밀 파일(secrets.json)에만 둔다.
// - 두 번째 총괄 책임자에게 부정 거래 조사관 지정을 준다. 지정은 총괄·CS 책임자만 받을 수 있고(docs/security/authz-matrix.md §3.7),
//   조치를 승인할 다른 총괄 책임자(sujin)가 남아야 해서 이 계정이다.
// - 있는 것은 그대로 둔다. 여러 번 돌려도 같다. 데이터베이스에 바로 넣으므로 감사 기록은 남지 않는다.
// 쓰는 법(로컬 서버 폴더에서): node tools/local/dev-accounts.mjs [--apply] [--server-root <폴더>]   --apply가 없으면 보기만 한다
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { demoUuid, newAdminSecrets, newPasskey, writeSecretJson } from './demo-auth.mjs';
import { lit, openStage } from './flows/lib/stage.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const USAGE = '쓰는 법: node tools/local/dev-accounts.mjs [--apply] [--server-root <폴더>]';

const adminId = (key) => demoUuid(`admin:${key}`);

/** 데모 시드(base.yaml)에 없는 로컬 계정 */
export const LOCAL_ACCOUNTS = Object.freeze({
  hana: Object.freeze({ key: 'hana', id: adminId('hana'), email: 'hana@peaket.test', displayName: '하나', role: 'cs_lead', passkeyName: '하나 패스키' }),
});
const CS_LEAD = LOCAL_ACCOUNTS.hana;
const INVESTIGATOR_ID = adminId('second-commander');
const DESIGNATED_BY = adminId('sujin');

/** @returns {{ apply: boolean, serverRoot: string }} */
export function parseArgs(argv, cwd = REPO) {
  const out = { apply: false, serverRoot: cwd };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--apply') out.apply = true;
    else if (argv[i] === '--server-root' && argv[i + 1] !== undefined && !argv[i + 1].startsWith('--')) out.serverRoot = resolve(argv[(i += 1)]);
    else throw new Error(`모르는 인자이거나 값이 없습니다: ${argv[i]}\n${USAGE}`);
  }
  return out;
}

/** 로컬 서버의 설정이 아니거나 DB가 이 PC에 없으면 던진다. 주소의 비밀번호는 오류 글에 싣지 않는다 */
export function assertLocalIdentity(env) {
  if (env.PEAKET_ENV !== 'local') throw new Error('로컬 서버가 아니라서 멈춥니다(identity의 PEAKET_ENV가 local이 아님)');
  const host = URL.parse(env.PEAKET_DATABASE_URL ?? '')?.hostname;
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(host)) throw new Error('identity의 DB가 이 PC에 있지 않아서 멈춥니다');
}

/** 비밀 파일에 로컬 계정의 값이 없으면 만들어 넣고 그 계정의 값을 돌려준다. 있던 값은 바꾸지 않는다 */
export function ensureLocalSecrets(secretsFile, account) {
  const secrets = JSON.parse(readFileSync(secretsFile, 'utf8'));
  const found = { login: secrets.accounts?.[account.key], passkey: secrets.passkeys?.[account.key] };
  const ensured = { login: found.login ?? newAdminSecrets(), passkey: found.passkey ?? newPasskey(account.passkeyName) };
  if (!found.login || !found.passkey) {
    writeSecretJson(secretsFile, { ...secrets, accounts: { ...secrets.accounts, [account.key]: ensured.login }, passkeys: { ...secrets.passkeys, [account.key]: ensured.passkey } });
  }
  return ensured;
}

/** dev-browser.mjs가 창에 넣을 값. 아직 만들지 않았으면 던진다 */
export function localAccountSecrets(secretsFile, key) {
  const account = LOCAL_ACCOUNTS[key];
  const secrets = existsSync(secretsFile) ? JSON.parse(readFileSync(secretsFile, 'utf8')) : {};
  const [login, pk] = [secrets.accounts?.[key], secrets.passkeys?.[key]];
  if (!account || !login || !pk) throw new Error(`${key} 계정이 아직 없습니다. 먼저 node tools/local/dev-accounts.mjs --apply를 돌려 주세요`);
  const userHandle = Buffer.from(account.id.replaceAll('-', ''), 'hex').toString('base64url');
  return { password: login.password, totpSeed: login.totpSeed, passkey: { credentialId: pk.credentialId, privateKey: pk.privateKeyPkcs8, userHandle } };
}

/** 지금 상태. 셋 다 참이면 할 일이 없다 */
export const STATE_SQL = `select
  exists (select 1 from admin_account where id = ${lit(CS_LEAD.id)}) as "hasAccount",
  exists (select 1 from admin_passkey where admin_account_id = ${lit(CS_LEAD.id)}) as "hasPasskey",
  exists (select 1 from admin_designation where admin_account_id = ${lit(INVESTIGATOR_ID)} and kind = 'FRAUD_INVESTIGATOR' and revoked_at is null) as "hasInvestigator"`;

/** 패스키의 공개 부분과 조사관 지정. 지정은 identity-svc가 받는 조건(역할, 가명정보 취급자와 겸하지 않음)을 그대로 지킨다 */
export const grantSql = (passkey) => `begin;
insert into admin_passkey (id, admin_account_id, credential_id, public_key, sign_count, transports, device_type, backed_up, aaguid, name, created_at)
select gen_random_uuid(), a.id, decode(${lit(Buffer.from(passkey.credentialId, 'base64url').toString('hex'))}, 'hex'), decode(${lit(Buffer.from(passkey.publicKeyCose, 'base64').toString('hex'))}, 'hex'), 0, array['internal'], 'multiDevice', true, ${lit(passkey.aaguid)}, ${lit(passkey.name)}, now()
from admin_account a
where a.id = ${lit(CS_LEAD.id)} and a.status = 'ACTIVE' and not exists (select 1 from admin_passkey p where p.admin_account_id = a.id);
insert into admin_designation (id, admin_account_id, kind, basis, designated_by, designated_at)
select gen_random_uuid(), a.id, 'FRAUD_INVESTIGATOR', '로컬 시험 계정(ADR-0719)', ${lit(DESIGNATED_BY)}, now()
from admin_account a
where a.id = ${lit(INVESTIGATOR_ID)} and a.status = 'ACTIVE' and a.role in ('commander', 'cs_lead')
  and not exists (select 1 from admin_designation d where d.admin_account_id = a.id and d.kind = 'PSEUDONYM_HANDLER' and (d.revoked_at is null or d.revoked_at > now() - interval '90 days'))
on conflict (admin_account_id, kind) where revoked_at is null do nothing;
commit;`;

/** 비밀번호 해시와 인증 앱 시드 봉인은 identity-svc의 부트스트랩이 한다. 비밀이 든 입력 파일은 비밀 폴더에 잠깐 두고 지운다 */
function createAccount({ serverRoot, identityEnv, secretsDir, login, run = execFileSync }) {
  const script = join(serverRoot, 'services', 'identity-svc', 'scripts', 'seed-demo.mjs');
  const file = join(secretsDir, 'local-accounts-bootstrap.json');
  const { key, id, email, displayName, role } = CS_LEAD;
  try {
    writeSecretJson(file, { version: 1, accounts: [{ key, id, email, displayName, role, ...login, passkeys: [] }] });
    run(process.execPath, [script, '--apply'], { cwd: dirname(dirname(script)), env: { ...process.env, ...identityEnv, PEAKET_DEMO_BOOTSTRAP_FILE: file }, stdio: ['ignore', 'ignore', 'inherit'] });
  } finally {
    rmSync(file, { force: true });
  }
}

/**
 * 없는 것만 더하고 끝난 상태를 다시 읽어 돌려준다.
 * @param {{ serverRoot: string, secretsFile: string, identityEnv: Record<string, string>, rows: (sql: string) => any[], write: (sql: string) => void, run?: typeof execFileSync }} d
 */
export function applyLocalAccounts({ serverRoot, secretsFile, identityEnv, rows, write, run }) {
  assertLocalIdentity(identityEnv);
  const [before] = rows(STATE_SQL);
  const known = JSON.parse(readFileSync(secretsFile, 'utf8'));
  // 값을 새로 만들면 DB의 해시와 어긋나 영영 로그인하지 못한다
  if (before.hasAccount && !known.accounts?.[CS_LEAD.key]) throw new Error(`${CS_LEAD.email} 계정은 있는데 비밀 파일에 그 값이 없습니다. 이 DB를 만든 서버 폴더를 --server-root로 알려 주세요`);
  const { login, passkey } = ensureLocalSecrets(secretsFile, CS_LEAD);
  if (!before.hasAccount) createAccount({ serverRoot, identityEnv, secretsDir: dirname(secretsFile), login, ...(run ? { run } : {}) });
  write(grantSql(passkey));
  const [after] = rows(STATE_SQL);
  return { before, after };
}

const has = (value) => (value ? '있음' : '없음');
const report = (s) => {
  console.log(`  CS 책임자 ${CS_LEAD.email}: ${has(s.hasAccount)}, 패스키 ${has(s.hasPasskey)}`);
  console.log(`  second@peaket.test의 부정 거래 조사관 지정: ${has(s.hasInvestigator)}`);
};

function main() {
  const { apply, serverRoot } = parseArgs(process.argv.slice(2));
  const stage = openStage(serverRoot);
  const identityEnv = stage.env('identity');
  assertLocalIdentity(identityEnv);
  const rows = (sql) => stage.rows('identity', sql);
  if (!apply) {
    console.log('지금 상태입니다. 없는 것을 더하려면 --apply를 붙여 주세요.');
    report(rows(STATE_SQL)[0]);
    return;
  }
  const secretsFile = join(serverRoot, '.cache', 'peaket-tools', 'demo-secrets', 'secrets.json');
  const { after } = applyLocalAccounts({ serverRoot, secretsFile, identityEnv, rows, write: (sql) => stage.write('identity', sql) });
  report(after);
  if (!after.hasAccount || !after.hasPasskey || !after.hasInvestigator) throw new Error('더하지 못한 것이 있습니다. 계정이 정지됐거나 역할이 바뀌었는지 관제의 관리 계정 화면에서 봐 주세요');
  console.log(`화면을 열려면 서버 폴더에서 node tools/local/dev-browser.mjs ${CS_LEAD.key} 를 돌립니다.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
  }
}
