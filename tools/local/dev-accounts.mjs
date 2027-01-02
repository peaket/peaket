#!/usr/bin/env node
// 로컬 개발 서버(dev-stack)의 시험 계정을 보강한다(ADR-0719 결정 13, ADR-0728). 로컬 전용이고 배포하는 데모의 시드에는 넣지 않는다.
// - 2인 승인과 재인증을 끝까지 볼 수 있게, 역할마다 패스키가 있는 사람을 둘 이상 둔다: CS 책임자 hana·bora·jun, 총괄 sujin·second-commander·yuna, 파트너 관리자 stella-admin·stella-second.
//   비밀번호·인증 앱 시드·패스키 열쇠는 지금의 로컬 비밀 파일(secrets.json)에만 둔다.
// - 지정 둘: 두 번째 총괄에게 부정 거래 조사관, 유나에게 접속기록 점검자. 조사관과 조치 승인자는 다른 사람이어야 해서 sujin은 비워 둔다(docs/security/authz-matrix.md §3.7).
// - 있는 것은 그대로 둔다. 여러 번 돌려도 같다. 데이터베이스에 바로 넣으므로 감사 기록은 남지 않는다.
// dev-stack이 켤 때마다 부른다. 따로 쓰는 법(로컬 서버 폴더에서): node tools/local/dev-accounts.mjs [--apply] [--server-root <폴더>]   --apply가 없으면 보기만 한다
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { demoUuid, newAdminSecrets, newPasskey, writeSecretJson } from './demo-auth.mjs';
import { lit, openStage } from './flows/lib/stage.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const USAGE = '쓰는 법: node tools/local/dev-accounts.mjs [--apply] [--server-root <폴더>]';

const adminId = (key) => demoUuid(`admin:${key}`);

const account = (key, displayName, role, more = {}) => Object.freeze({ key, id: adminId(key), email: `${key}@peaket.test`, displayName, role, passkeyName: `${displayName} 패스키`, ...more });

/** 데모 시드(base.yaml)에 없는 로컬 계정 */
export const LOCAL_ACCOUNTS = Object.freeze({
  hana: account('hana', '하나', 'cs_lead'),
  bora: account('bora', '보라', 'cs_lead'),
  yuna: account('yuna', '유나', 'commander'),
  'stella-second': account('stella-second', '스텔라 두 번째 관리자', 'partner_admin', { promoterId: demoUuid('promoter:stella') }),
});
/** 시드에 있으나 패스키가 없어 재인증을 못 하던 계정 */
const SEED_ACCOUNTS_WITHOUT_PASSKEY = Object.freeze({ jun: account('jun', '준', 'cs_lead'), minho: account('minho', '민호', 'operator') });
/** 창에 패스키를 넣어 열 수 있는 계정(dev-browser.mjs) */
export const PASSKEY_ACCOUNTS = Object.freeze({ ...LOCAL_ACCOUNTS, ...SEED_ACCOUNTS_WITHOUT_PASSKEY });

const DESIGNATED_BY = adminId('sujin');
/** 지정. 받을 수 있는 역할은 identity-svc가 정한다(manage-admin-accounts.ts) */
const DESIGNATIONS = Object.freeze([
  { accountId: adminId('second-commander'), kind: 'FRAUD_INVESTIGATOR', label: 'second@peaket.test의 부정 거래 조사관 지정' },
  { accountId: LOCAL_ACCOUNTS.yuna.id, kind: 'ACCESS_REVIEWER', label: 'yuna@peaket.test의 접속기록 점검자 지정' },
]);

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

/** 비밀 파일에 없는 값만 만들어 넣고 계정마다의 값을 돌려준다. 있던 값은 바꾸지 않는다 */
export function ensureLocalSecrets(secretsFile, accounts) {
  const secrets = JSON.parse(readFileSync(secretsFile, 'utf8'));
  const next = { ...secrets, accounts: { ...secrets.accounts }, passkeys: { ...secrets.passkeys } };
  for (const { key, passkeyName } of accounts) {
    next.accounts[key] ??= newAdminSecrets();
    next.passkeys[key] ??= newPasskey(passkeyName);
  }
  if (JSON.stringify(next) !== JSON.stringify(secrets)) writeSecretJson(secretsFile, next);
  return next;
}

/** dev-browser.mjs가 창에 넣을 값. 아직 만들지 않았으면 던진다 */
export function localAccountSecrets(secretsFile, key) {
  const known = PASSKEY_ACCOUNTS[key];
  const secrets = existsSync(secretsFile) ? JSON.parse(readFileSync(secretsFile, 'utf8')) : {};
  const [login, pk] = [secrets.accounts?.[key], secrets.passkeys?.[key]];
  if (!known || !login || !pk) throw new Error(`${key} 계정이 아직 없습니다. 먼저 node tools/local/dev-accounts.mjs --apply를 돌려 주세요`);
  const userHandle = Buffer.from(known.id.replaceAll('-', ''), 'hex').toString('base64url');
  return { password: login.password, totpSeed: login.totpSeed, passkey: { credentialId: pk.credentialId, privateKey: pk.privateKeyPkcs8, userHandle } };
}

const ids = (accounts) => accounts.map((a) => lit(a.id)).join(', ');
const ALL = Object.values(PASSKEY_ACCOUNTS);

/** 지금 있는 것: 계정 ID, 패스키가 있는 계정 ID, '계정 ID:지정 종류' */
export const STATE_SQL = `select
  (select coalesce(json_agg(id), '[]') from admin_account where id in (${ids(ALL)})) as accounts,
  (select coalesce(json_agg(distinct admin_account_id), '[]') from admin_passkey where admin_account_id in (${ids(ALL)})) as passkeys,
  (select coalesce(json_agg(admin_account_id || ':' || kind), '[]') from admin_designation where revoked_at is null) as designations`;

/** 아직 없는 것. 모두 비었으면 할 일이 없다 */
export function missingOf({ accounts, passkeys, designations }) {
  return {
    accounts: Object.values(LOCAL_ACCOUNTS).filter((a) => !accounts.includes(a.id)),
    passkeys: ALL.filter((a) => !passkeys.includes(a.id)),
    designations: DESIGNATIONS.filter((d) => !designations.includes(`${d.accountId}:${d.kind}`)),
  };
}

const hexOf = (text, encoding) => lit(Buffer.from(text, encoding).toString('hex'));
const passkeySql = ({ id }, passkey) => `insert into admin_passkey (id, admin_account_id, credential_id, public_key, sign_count, transports, device_type, backed_up, aaguid, name, created_at)
select gen_random_uuid(), a.id, decode(${hexOf(passkey.credentialId, 'base64url')}, 'hex'), decode(${hexOf(passkey.publicKeyCose, 'base64')}, 'hex'), 0, array['internal'], 'multiDevice', true, ${lit(passkey.aaguid)}, ${lit(passkey.name)}, now()
from admin_account a
where a.id = ${lit(id)} and a.status = 'ACTIVE' and not exists (select 1 from admin_passkey p where p.admin_account_id = a.id);`;
const designationSql = ({ accountId, kind }) => `insert into admin_designation (id, admin_account_id, kind, basis, designated_by, designated_at)
select gen_random_uuid(), a.id, ${lit(kind)}, '로컬 시험 계정(ADR-0719)', ${lit(DESIGNATED_BY)}, now()
from admin_account a
where a.id = ${lit(accountId)} and a.status = 'ACTIVE' and a.role in ('commander', 'cs_lead')
  and not exists (select 1 from admin_designation d where d.admin_account_id = a.id and d.kind = 'PSEUDONYM_HANDLER' and (d.revoked_at is null or d.revoked_at > now() - interval '90 days'))
on conflict (admin_account_id, kind) where revoked_at is null do nothing;`;

/** 패스키의 공개 부분과 지정. 지정은 identity-svc가 받는 조건(역할, 가명정보 취급자와 겸하지 않음)을 그대로 지킨다 */
export const grantSql = (passkeys) => ['begin;', ...ALL.map((a) => passkeySql(a, passkeys[a.key])), ...DESIGNATIONS.map(designationSql), 'commit;'].join('\n');

/** 비밀번호 해시와 인증 앱 시드 봉인은 identity-svc의 부트스트랩이 한다. 비밀이 든 입력 파일은 비밀 폴더에 잠깐 두고 지운다 */
function createAccounts({ serverRoot, identityEnv, secretsDir, accounts, logins, run = execFileSync }) {
  const script = join(serverRoot, 'services', 'identity-svc', 'scripts', 'seed-demo.mjs');
  const file = join(secretsDir, 'local-accounts-bootstrap.json');
  const inputs = accounts.map(({ passkeyName: _, ...a }) => ({ ...a, ...logins[a.key], passkeys: [] }));
  try {
    writeSecretJson(file, { version: 1, accounts: inputs });
    run(process.execPath, [script, '--apply'], { cwd: dirname(dirname(script)), env: { ...process.env, ...identityEnv, PEAKET_DEMO_BOOTSTRAP_FILE: file }, stdio: ['ignore', 'ignore', 'inherit'] });
  } finally {
    rmSync(file, { force: true });
  }
}

/**
 * 없는 것만 더하고, 그래도 없는 것을 돌려준다.
 * @param {{ serverRoot: string, secretsFile: string, identityEnv: Record<string, string>, rows: (sql: string) => any[], write: (sql: string) => void, run?: typeof execFileSync }} d
 */
export function applyLocalAccounts({ serverRoot, secretsFile, identityEnv, rows, write, run }) {
  assertLocalIdentity(identityEnv);
  const [before] = rows(STATE_SQL);
  const known = JSON.parse(readFileSync(secretsFile, 'utf8')).accounts ?? {};
  // 값을 새로 만들면 DB의 해시와 어긋나 영영 로그인하지 못한다
  const orphan = ALL.find((a) => before.accounts.includes(a.id) && !known[a.key]);
  if (orphan) throw new Error(`${orphan.email} 계정은 있는데 비밀 파일에 그 값이 없습니다. 이 DB를 만든 서버 폴더를 --server-root로 알려 주세요`);
  const { accounts: logins, passkeys } = ensureLocalSecrets(secretsFile, ALL);
  const { accounts } = missingOf(before);
  if (accounts.length > 0) createAccounts({ serverRoot, identityEnv, secretsDir: dirname(secretsFile), accounts, logins, ...(run ? { run } : {}) });
  write(grantSql(passkeys));
  return missingOf(rows(STATE_SQL)[0]);
}

const namesOf = (missing) => [...missing.accounts.map((a) => `${a.email} 계정`), ...missing.passkeys.map((a) => `${a.email}의 패스키`), ...missing.designations.map((d) => d.label)];

function main() {
  const { apply, serverRoot } = parseArgs(process.argv.slice(2));
  const stage = openStage(serverRoot);
  const identityEnv = stage.env('identity');
  assertLocalIdentity(identityEnv);
  const rows = (sql) => stage.rows('identity', sql);
  if (!apply) {
    const missing = namesOf(missingOf(rows(STATE_SQL)[0]));
    console.log(missing.length === 0 ? '모두 있습니다.' : `없는 것(--apply를 붙이면 더합니다):\n  ${missing.join('\n  ')}`);
    return;
  }
  const secretsFile = join(serverRoot, '.cache', 'peaket-tools', 'demo-secrets', 'secrets.json');
  const left = namesOf(applyLocalAccounts({ serverRoot, secretsFile, identityEnv, rows, write: (sql) => stage.write('identity', sql) }));
  if (left.length > 0) throw new Error(`더하지 못한 것이 있습니다. 계정이 정지됐거나 역할이 바뀌었는지 관제의 관리 계정 화면에서 봐 주세요:\n  ${left.join('\n  ')}`);
  console.log(`계정이 모두 있습니다. 패스키가 든 창은 서버 폴더에서 node tools/local/dev-browser.mjs <${Object.keys(PASSKEY_ACCOUNTS).join('|')}> 로 엽니다.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
  }
}
