// 영상에 쓰는 관리 계정. 비밀번호를 바꾸거나 잠그는 장면과 세션이 겹치는 장면에 기존 시험 계정을 쓰지 않으려고 따로 만든다.
// 초대는 관제 API로 보내고 수락은 실제 화면에서 한다. 만든 계정의 값은 이 폴더의 .cache에만 둔다(저장소에 올라가지 않는다).
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { totpAt } from '../../demo-auth.mjs';
import { loginAdmin, reauthAdmin, signOutAdmin } from '../../flows/lib/admin.mjs';
import { waitFor } from '../../flows/lib/wait.mjs';
import { lit, URLS } from '../../flows/lib/stage.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const STORE = join(ROOT, '.cache', 'walkthrough-accounts.json');
const MAIL_FILE = 'admin-mail.jsonl';
const PARTNER_ROLES = ['partner_admin', 'partner_member'];

const readStore = () => (existsSync(STORE) ? JSON.parse(readFileSync(STORE, 'utf8')) : {});
const save = (key, account) => {
  mkdirSync(dirname(STORE), { recursive: true });
  writeFileSync(STORE, JSON.stringify({ ...readStore(), [key]: account }, null, 1), { mode: 0o600 });
};

/** 만들어 둔 계정을 stage에 얹는다. 그 뒤로는 시드 계정과 같은 이름 규칙으로 쓴다 */
export function attachAccounts(stage) {
  for (const [key, { passkey, ...account }] of Object.entries(readStore())) {
    stage.secrets.accounts[key] = account;
    if (passkey) stage.secrets.passkeys[key] = passkey;
  }
}

export function keepAccount(stage, key, account) {
  save(key, account);
  attachAccounts(stage);
}

export const newPassword = () => `Peaket-${randomBytes(12).toString('base64url')}-9a`;
export const newAdminEmail = (label) => `${label}-${Date.now().toString(36)}@peaket.test`;
export const accountId = (stage, email) => stage.rows('identity', `select id from admin_account where email = ${lit(email)} and status <> 'REMOVED'`)[0]?.id;
export const stellaPromoterId = (stage) => stage.rows('identity', `select promoter_id as id from admin_account where email = 'stella-admin@peaket.test'`)[0].id;

/** 이 사람에게 간 마지막 메일의 링크. 로컬에서는 메일 대신 파일에 쌓인다 */
export function mailLink(stage, email, kind, { after = 0, timeoutMs = 30_000 } = {}) {
  const file = join(stage.env('identity').PEAKET_ADMIN_MAIL_DIR, MAIL_FILE);
  return waitFor(`${kind} 메일`, () => {
    const mails = readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    return mails.filter((m) => m.to === email && m.kind === kind && Date.parse(m.at) >= after).at(-1)?.link;
  }, { timeoutMs, everyMs: 500 });
}

/** 관제 API로 초대한다. 영상이 초대 화면을 보이는 흐름이 아닐 때 준비로 쓴다 */
export async function inviteAdmin(stage, inviter, { email, displayName, role, promoterId }) {
  const reauthToken = await reauthAdmin(stage, inviter, 'PERMISSION_CHANGE');
  const body = { email, displayName, role, ...(PARTNER_ROLES.includes(role) ? { promoterId } : {}) };
  await inviter.client.call('관리 계정 초대', 'POST /v1/ops/admin-accounts', { body, headers: { 'x-reauth-token': reauthToken, 'idempotency-key': crypto.randomUUID() }, expected: [201] });
  return mailLink(stage, email, 'INVITATION');
}

/**
 * 초대 수락 화면의 네 단계. step을 주면 영상 단계로 남기고, 아니면 준비로 조용히 한다.
 * 비밀번호는 가린 채 넣고, 설정 키는 화면에 펼치지 않고 등록 답에서 읽는다(영상에 글자로 남지 않는다)
 */
export async function acceptInvitation({ actor, stage, key, email, role, link, step = (_title, act) => act(actor.page) }) {
  const isPartner = PARTNER_ROLES.includes(role);
  const password = newPassword();
  const { page: p } = actor;
  const cdp = await actor.context.newCDPSession(p);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  const enrolled = p.waitForResponse((r) => r.url().includes('invitation-totp-enrollments') && r.ok(), { timeout: 0 }).then((r) => r.json());
  enrolled.catch(() => {});

  await step('메일로 받은 초대 링크를 열고 새 비밀번호를 만든다', async () => {
    await p.goto(link);
    await p.getByLabel('새 비밀번호', { exact: true }).fill(password);
    await p.getByLabel('새 비밀번호 다시 입력').fill(password);
    await p.getByRole('button', { name: isPartner ? '비밀번호 만들기' : '비밀번호 정하기' }).click();
    await p.getByRole('heading', { name: '인증 앱 등록' }).waitFor();
  });
  let totpSeed;
  await step('인증 앱으로 QR을 찍고 앱에 생긴 6자리 코드를 넣는다', async () => {
    const body = await enrolled;
    totpSeed = setupKeyOf(body);
    await p.getByLabel('인증 앱의 6자리 코드').fill(totpAt(totpSeed));
    await p.getByRole('button', { name: '인증 앱 등록하기' }).click();
    await p.getByRole('heading', { name: '패스키 등록' }).waitFor();
  });
  await step('이 기기의 패스키를 등록한다', async () => {
    await p.getByRole('button', { name: '패스키 등록' }).click();
    await p.getByRole('heading', { name: /복구 코드/ }).waitFor();
  });
  const { credentials } = await cdp.send('WebAuthn.getCredentials', { authenticatorId });
  let recoveryCodes;
  await step('복구 코드 10개를 보관하고 계정을 활성화한다', async () => {
    const list = p.getByRole('list', { name: '복구 코드' });
    recoveryCodes = await list.getByRole('listitem').allInnerTexts();
    // 코드는 이 계정의 비밀이라 영상에서는 흐리게 둔다
    await list.evaluate((e) => { e.style.filter = 'blur(6px)'; });
    await p.getByRole('checkbox').check();
    await p.getByRole('button', { name: '계정 활성화하기' }).click();
    await p.getByText('계정을 활성화했습니다').waitFor();
  });
  const [credential] = credentials;
  const b64url = (v) => Buffer.from(v, 'base64').toString('base64url');
  keepAccount(stage, key, {
    id: accountId(stage, email), email, role, app: isPartner ? 'partner' : 'ops', password, totpSeed, recoveryCodes: recoveryCodes.map((c) => c.trim()),
    passkey: { credentialId: b64url(credential.credentialId), privateKeyPkcs8: credential.privateKey },
  });
  return { password, totpSeed, recoveryCodes };
}

/** 등록 답의 시드. 계약의 칸 이름이 바뀌면 여기서 바로 알 수 있게 던진다 */
export function setupKeyOf({ otpauthUri }) {
  const key = otpauthUri && new URL(otpauthUri).searchParams.get('secret');
  if (!key) throw new Error('인증 앱 등록 답에 설정 키가 없습니다');
  return key;
}

/** 늘 쓰는 영상 계정. 없을 때만 만든다. 총괄 책임자는 초대로 줄 수 없어 따로 올린다(scenarios/console.mjs의 계정 흐름) */
export const CAST = Object.freeze({
  'v-partner-admin': { role: 'partner_admin', displayName: '영상 파트너 관리자' },
  'v-partner-member': { role: 'partner_member', displayName: '영상 파트너 구성원' },
  'v-operator': { role: 'operator', displayName: '영상 운영자' },
  'v-commander-a': { role: 'operator', displayName: '영상 총괄 가', promoted: 'commander' },
  'v-commander-b': { role: 'operator', displayName: '영상 총괄 나', promoted: 'commander' },
  'v-cs-lead': { role: 'cs_lead', displayName: '영상 CS 책임자' },
  'v-cs-agent': { role: 'cs_agent', displayName: '영상 CS 상담원' },
  'v-viewer': { role: 'viewer', displayName: '영상 보기 전용' },
});

/** 출연 계정을 갖춘다. 초대하는 사람은 시드의 총괄 책임자 둘이다 */
export async function ensureCast({ stage, browser, keys = Object.keys(CAST), log = console.log }) {
  attachAccounts(stage);
  const missing = keys.filter((key) => stage.secrets.accounts[key] === undefined || accountId(stage, stage.secrets.accounts[key].email) === undefined);
  const toPromote = () => keys.filter((key) => CAST[key].promoted && stage.rows('identity', `select role from admin_account where id = ${lit(stage.secrets.accounts[key].id)}`)[0].role !== CAST[key].promoted);
  if (missing.length === 0 && toPromote().length === 0) return;
  const inviter = await loginAdmin(stage, 'sujin');
  try {
    for (const key of missing) {
      const { role, displayName } = CAST[key];
      const email = newAdminEmail(key);
      const link = await inviteAdmin(stage, inviter, { email, displayName, role, promoterId: stellaPromoterId(stage) });
      const context = await browser.newContext({ locale: 'ko-KR', timezoneId: 'Asia/Seoul' });
      try {
        await acceptInvitation({ actor: { context, page: await context.newPage() }, stage, key, email, role, link });
      } finally {
        await context.close();
      }
      log(`출연 계정을 만들었습니다: ${key}`);
    }
    if (toPromote().length > 0) {
      const approver = await loginAdmin(stage, 'second-commander');
      try {
        for (const key of toPromote()) await promote(stage, inviter, approver, stage.secrets.accounts[key].id, CAST[key].promoted);
      } finally {
        await signOutAdmin(approver);
      }
    }
  } finally {
    await signOutAdmin(inviter);
  }
}

/** 총괄 책임자로 올린다: 한 사람이 요청하고 다른 총괄 책임자가 승인한다 */
async function promote(stage, requester, approver, id, role) {
  const { body: account } = await requester.client.call('계정 상세', `GET /v1/ops/admin-accounts/${id}`);
  const { body } = await requester.client.call('역할 바꾸기 요청', `PUT /v1/ops/admin-accounts/${id}/role`, {
    headers: { 'x-reauth-token': await reauthAdmin(stage, requester, 'PERMISSION_CHANGE'), 'if-match': `"${account.version}"` },
    body: { role, reason: '사용자 흐름 영상의 출연 계정' }, expected: [200, 202],
  });
  await approver.client.call('역할 바꾸기 승인', `POST /v1/ops/approval-requests/${body.approvalId}/approvals`, { headers: { 'x-reauth-token': await reauthAdmin(stage, approver, 'APPROVAL') }, body: {} });
}
