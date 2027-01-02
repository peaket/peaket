// 영상에 나오는 사람들. 로그인 화면 자체를 보이는 흐름이 아니면 로그인한 쿠키를 넣고 시작한다.
import { demoUuid, totpAt } from '../../demo-auth.mjs';
import { virtualCredential } from '../../dev-browser.mjs';
import { loginAdmin, nextTotpAt } from '../../flows/lib/admin.mjs';
import { createFan } from '../../flows/lib/fan.mjs';
import { lit, URLS } from '../../flows/lib/stage.mjs';
import { waitUntilTime } from '../../flows/lib/wait.mjs';
import { SCREEN } from './recorder.mjs';

/** 쿠키 이름의 규칙(__Host-·__Secure-)에 맞춰 브라우저 쿠키로 바꾼다. 로컬 서버의 쿠키는 모두 localhost에 붙는다 */
export const browserCookies = (client, host = 'localhost') =>
  client.cookieEntries().map(([name, value]) => ({ name, value, domain: host, path: '/', secure: name.startsWith('__'), httpOnly: true, sameSite: 'Lax' }));

/** 이 화면에 그 사람의 패스키를 넣는다. 지문 대신 저절로 답한다(로컬 전용) */
export async function addPasskey(actor, passkey) {
  const cdp = await actor.context.newCDPSession(actor.page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  if (passkey) await cdp.send('WebAuthn.addCredential', { authenticatorId, credential: virtualCredential(passkey, Date.now()) });
}

/** 서버 폴더의 비밀 파일에서 그 계정의 값을 읽는다. 패스키가 없는 계정도 있다 */
export function adminSecrets(stage, accountKey) {
  const account = stage.secrets.accounts[accountKey];
  if (account === undefined) throw new Error(`시험 계정이 없습니다: ${accountKey}`);
  const seed = stage.secrets.passkeys[accountKey];
  const passkey = seed && {
    credentialId: seed.credentialId,
    privateKey: seed.privateKeyPkcs8,
    userHandle: Buffer.from(demoUuid(`admin:${accountKey}`).replaceAll('-', ''), 'hex').toString('base64url'),
  };
  return { ...account, passkey };
}

export const adminEmail = (accountKey) => `${accountKey === 'second-commander' ? 'second' : accountKey}@peaket.test`;

/** 그 계정이 지금 쓸 수 있는 인증 앱 코드. 같은 30초 칸의 코드는 한 번만 되므로 필요하면 다음 칸까지 기다린다 */
export async function freshCode(stage, accountKey) {
  const [row] = stage.rows('identity', `select coalesce(totp_last_step, 0) as last from admin_account where email = ${lit(adminEmail(accountKey))}`);
  await waitUntilTime(nextTotpAt(Number(row?.last ?? 0), Date.now()));
  return totpAt(adminSecrets(stage, accountKey).totpSeed);
}

/** 로그인한 파트너·관제 사용자. client는 준비와 확인에 쓰는 같은 세션의 API 창구다 */
export async function adminActor({ recorder, stage }, name, accountKey, options = {}) {
  const admin = await loginAdmin(stage, accountKey);
  const { passkey } = adminSecrets(stage, accountKey);
  const actor = await recorder.actor(name, { ...options, cookies: browserCookies(admin.client) });
  await addPasskey(actor, passkey);
  return Object.assign(actor, { admin, accountKey, origin: admin.app === 'partner' ? URLS.partnerWeb : URLS.console });
}

/** 가입과 본인확인을 마친 새 팬 */
export async function fanActor({ recorder, stage }, name, options = {}) {
  const fan = options.fan ?? (await createFan(stage, 'video'));
  const actor = await recorder.actor(name, { size: SCREEN.desktop, ...options, cookies: browserCookies(fan.client) });
  return Object.assign(actor, { fan, origin: URLS.web });
}
