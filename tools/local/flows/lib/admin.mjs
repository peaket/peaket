// 관리 계정(관제·파트너) 로그인과 재인증. 비밀번호 → 인증 앱 코드 → (재인증만) 패스키.
// 틀린 비밀번호를 되풀이하면 계정이 잠기므로 한 번 실패하면 다시 하지 않는다.
import { totpAt, demoUuid } from '../../demo-auth.mjs';
import { webauthnAssertion } from '../../demo-proofs.mjs';
import { Client } from './http.mjs';
import { lit, URLS } from './stage.mjs';
import { waitUntilTime } from './wait.mjs';

const TOTP_STEP_MS = 30_000;
/** 로컬 패스키의 소속 이름. 콘솔 주소가 localhost다 */
const PASSKEY_RP_ID = 'localhost';
const APPS = {
  partner: { base: URLS.partnerApi, origin: URLS.partnerWeb, auth: '/v1/partner/auth' },
  ops: { base: URLS.console, origin: URLS.console, auth: '/v1/ops/auth' },
};

const appOf = (accountKey) => (accountKey.startsWith('stella-') ? 'partner' : 'ops');
const emailOf = (accountKey) => `${accountKey === 'second-commander' ? 'second' : accountKey}@peaket.test`;

/** 서버는 같은 30초 칸의 코드를 한 번만 받는다. 마지막으로 쓴 칸을 DB에서 읽고, 지금 칸을 이미 썼으면 다음 칸까지 기다린다 */
async function freshTotp(stage, accountKey) {
  const [row] = stage.rows('identity', `select coalesce(totp_last_step, 0) as last from admin_account where email = ${lit(emailOf(accountKey))}`);
  if (row === undefined) throw new Error(`관리 계정이 없습니다: ${accountKey}`);
  await waitUntilTime((Number(row.last) + 1) * TOTP_STEP_MS + 200);
  return totpAt(stage.secrets.accounts[accountKey].totpSeed);
}

/**
 * 관리 계정으로 로그인한다. 관제: sujin·second-commander(총괄), minho(운영자), jun·daeun(상담). 파트너: stella-admin(관리자), stella-member(구성원)
 * @returns {Promise<{ accountKey: string, app: 'partner' | 'ops', client: Client }>}
 */
export async function loginAdmin(stage, accountKey) {
  const app = appOf(accountKey);
  const { base, origin, auth } = APPS[app];
  const client = new Client({ base, origin, refreshPath: `${auth}/access-tokens` });
  const { password } = stage.secrets.accounts[accountKey];
  const first = await client.call(`${accountKey} 로그인(비밀번호)`, `POST ${auth}/sessions`, { body: { email: emailOf(accountKey), password }, expected: [200, 401] });
  const loginStep = first.body?.loginStep ?? first.body?.challenge?.loginStep;
  if (loginStep === undefined) throw new Error(`${accountKey} 로그인이 비밀번호 단계에서 멈췄습니다: ${first.body?.title ?? first.status}. 다시 하면 계정이 잠길 수 있습니다`);
  await client.call(`${accountKey} 로그인(인증 앱)`, `POST ${auth}/sessions`, { body: { loginStep, code: await freshTotp(stage, accountKey) } });
  return { accountKey, app, client };
}

/**
 * 재인증 토큰(패스키까지). 한 번만 쓸 수 있다. 시드 패스키가 있는 sujin·second-commander·stella-admin만 된다
 * @param {string} act 예: OPS_COMMAND·APPROVAL(관제), 파트너는 그 경로의 계약에 적힌 값
 */
export async function reauthAdmin(stage, admin, act) {
  const { accountKey, client } = admin;
  const { origin, auth } = APPS[admin.app];
  const seed = stage.secrets.passkeys[accountKey];
  if (seed === undefined) throw new Error(`${accountKey}에는 패스키가 없어 재인증할 수 없습니다`);
  const { password } = stage.secrets.accounts[accountKey];
  const started = await client.call(`${accountKey} 재인증`, `POST ${auth}/reauthentications`, { body: { act, password, code: await freshTotp(stage, accountKey), withPasskey: true } });
  const passkey = {
    rpId: started.body.publicKey?.rpId ?? PASSKEY_RP_ID,
    credentialId: seed.credentialId,
    privateKey: seed.privateKeyPkcs8,
    userHandle: Buffer.from(demoUuid(`admin:${accountKey}`).replaceAll('-', ''), 'hex').toString('base64url'),
  };
  // 서버는 서명 횟수가 지난번보다 커야 받는다. dev-browser.mjs처럼 지금 시각(초)을 써서 늘 커지게 한다
  const credential = webauthnAssertion(passkey, started.body.publicKey, origin, Math.floor(Date.now() / 1_000));
  const done = await client.call(`${accountKey} 재인증(패스키)`, `POST ${auth}/reauthentications`, { body: { reauthStep: started.body.reauthStep, credential } });
  return done.body.reauthToken;
}
