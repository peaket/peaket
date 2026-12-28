// F-07-13 T2 브라우저 확인(Chromium): SCR-020 '내 계정'에서
//   인증 앱 다시 등록 → 비밀 키 표시 → 확인 코드 → 복구 코드 10개 한 번 표시 →
//   다른 기기 로그아웃 → 재로그인 TOTP(옛 코드 실패·새 코드 성공) → 복구 코드 로그인(한 번만) → 남은 코드 9개.
// 실제 서버 대신 openapi 모양의 상태 있는 대역을 page.route로 둔다. 실제 Drizzle·PostgreSQL·Valkey는
// services/identity-svc/test-int/partner-account-security.int.test.ts(T1)가 본다. 실기기·실제 인증 앱은 T4다.
import { createHmac, randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { http, HttpResponse } from 'msw';
import { sendCookieWithDocuments } from '../lib/session-cookie.mjs';
import { routeToMsw } from '../mocks/msw-route.mjs';
import { APPS, HOST, portOf } from '../seed-css/apps.mjs';

const BASE = `http://${HOST}:${portOf(APPS.find((a) => a.name === 'partner'), 'prod')}`;
const API = 'https://partner-api.peaket.example';
const EMAIL = 'security.f0713@stella.example';
const PW = 'CorrectHorseBatteryStaple1!';
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Encode(bytes) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

function base32Decode(text) {
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of text.toUpperCase()) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error('base32가 아니다');
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** RFC 6238(HMAC-SHA1, 6자리, 30초) — 시험 쪽 소프트웨어 인증기 */
function totpAt(seed, step = Math.floor(Date.now() / 30_000)) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', seed).update(counter).digest();
  const off = mac[mac.length - 1] & 0x0f;
  const bin = ((mac[off] & 0x7f) << 24) | (mac[off + 1] << 16) | (mac[off + 2] << 8) | mac[off + 3];
  return String(bin % 1_000_000).padStart(6, '0');
}

const normalizeRecovery = (code) =>
  String(code ?? '')
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');

let codeGeneration = 0;
const newRecoveryCodes = () => {
  codeGeneration += 1;
  return Array.from({ length: 10 }, (_, i) => `ABCD-EFGH-JKMN-${codeGeneration}${String(i).padStart(3, '0')}`);
};

const at = (path) => `${API}/v1/partner/auth${path}`;
const problem = (status, type, extensions = {}) =>
  HttpResponse.json({ type: `https://peaket.example/problems/${type}`, title: '요청을 마치지 못했습니다', status, ...extensions }, { status, headers: { 'content-type': 'application/problem+json' } });
const headersOf = (request) => Object.fromEntries(request.headers);

/**
 * 상태 있는 파트너 API 대역. 화면이 부르는 경로만 답하고 나머지는 503으로 닫는다.
 * 비밀 키·복구 코드 원문은 이 시험 프로세스 상태에만 두고 브라우저 저장소에 남기지 않는다.
 */
async function stubPartnerApi(page) {
  const initialSeed = randomBytes(20);
  let seed = initialSeed;
  let pendingSeed = null;
  let codes = newRecoveryCodes();
  let oldCodes = [];
  let issuedCodes = [];
  let loginStep = '';
  let loginCount = 0;
  let reauthCount = 0;
  const reauthTokens = new Set();
  const sessions = new Map([
    ['sess-current', { sessionId: 'sess-current', deviceName: 'Chrome · Windows', lastActiveAt: new Date().toISOString(), current: true, otherSessions: 0 }],
    ['sess-other', { sessionId: 'sess-other', deviceName: 'Safari · iPad', lastActiveAt: new Date(Date.now() - 60_000).toISOString(), current: false, otherSessions: 0 }],
  ]);
  const seen = { reauth: [], begin: [], delete: [] };

  const totpOf = (s, step) => totpAt(s, step);
  /** 경계(30초 칸이 바뀌는 순간)에서도 데모가 흔들리지 않게 지금·바로 앞 칸을 받는다. 엄격한 창은 T1 통합 시험이 본다 */
  const totpMatches = (s, value) => {
    const clean = String(value ?? '').replace(/\s/g, '');
    const now = Math.floor(Date.now() / 30_000);
    return clean === totpOf(s, now) || clean === totpOf(s, now - 1);
  };
  /** 재인증 토큰은 한 번만 쓴다. 없거나 이미 썼으면 403 */
  const reauthenticated = (resolver) => (info) => (reauthTokens.delete(info.request.headers.get('x-reauth-token')) ? resolver(info) : problem(403, 'reauth-required'));
  /** 새 복구 코드로 바꾼다 */
  const reissueCodes = () => {
    oldCodes = [...codes];
    codes = newRecoveryCodes();
    issuedCodes = [...codes];
    return HttpResponse.json({ recoveryCodes: issuedCodes });
  };
  const recoveryMatch = (input) => {
    const n = normalizeRecovery(input);
    const index = codes.findIndex((c) => normalizeRecovery(c) === n);
    if (index < 0) return false;
    codes.splice(index, 1);
    return true;
  };

  /** 1단계: 이메일과 비밀번호 */
  function startLogin({ email, password }) {
    if (email !== EMAIL || password !== PW) return problem(401, 'admin-login-failed', { remainingAttempts: 4, humanCheckRequired: false });
    loginStep = `login-${++loginCount}`;
    return HttpResponse.json({ next: 'TOTP', loginStep, expiresInSeconds: 300 });
  }
  /** 2단계: 인증 앱 숫자나 복구 코드 */
  function finishLogin(body) {
    if (body.loginStep !== loginStep) return problem(401, 'admin-login-step-invalid');
    const code = String(body.code ?? '');
    const isTotp = /^\d{6}$/.test(code.replace(/\s/g, ''));
    if (!(isTotp ? totpMatches(seed, code) : recoveryMatch(code))) return problem(401, 'admin-login-code-invalid', { remainingAttempts: 4 });
    loginStep = '';
    return HttpResponse.json({ next: 'DONE' });
  }

  const handlers = [
    // 로그인 1·2단계는 같은 경로이고 본문 모양으로 가른다
    http.post(at('/sessions'), async ({ request }) => {
      const body = await request.json();
      if (body?.email !== undefined) return startLogin(body);
      return body?.loginStep === undefined ? problem(503, 'admin-login-unavailable') : finishLogin(body);
    }),

    http.post(at('/reauthentications'), async ({ request }) => {
      const body = await request.json();
      seen.reauth.push({ act: body?.act, withPasskey: body?.withPasskey === true, headers: headersOf(request) });
      if (body?.act !== 'ACCOUNT_SECURITY' || body?.password !== PW || !totpMatches(seed, body?.code)) return problem(401, 'admin-login-code-invalid', { remainingAttempts: 4 });
      const reauthToken = `reauth-${++reauthCount}`;
      reauthTokens.add(reauthToken);
      return HttpResponse.json({ next: 'DONE', reauthToken, factors: ['password', 'totp'], expiresInSeconds: 300 });
    }),

    http.get(at('/security-settings'), () => HttpResponse.json({ totpRegistered: true, recoveryCodesRemaining: codes.length, passkeyCount: 0, sessionLimit: 2 })),
    // 내 계정의 패스키 목록(FEAT-partner-account-security-2026-12-23 AS-12). 이 계정에는 패스키가 없다
    http.get(at('/passkeys'), () => HttpResponse.json({ items: [] })),

    http.get(at('/sessions'), () => {
      const items = [...sessions.values()].sort((a, b) => (a.current === b.current ? Date.parse(b.lastActiveAt) - Date.parse(a.lastActiveAt) : a.current ? -1 : 1));
      return HttpResponse.json({ items });
    }),
    http.delete(at('/sessions/:sessionId'), (info) => {
      const { sessionId } = info.params;
      seen.delete.push({ target: sessionId, headers: headersOf(info.request) });
      return reauthenticated(() => {
        if (sessionId === 'sess-current' || !sessions.delete(sessionId)) return problem(404, 'session-not-found');
        return new HttpResponse(null, { status: 204 });
      })(info);
    }),

    http.post(at('/totp-enrollments'), reauthenticated(({ request }) => {
      seen.begin.push({ headers: headersOf(request) });
      pendingSeed = randomBytes(20);
      const otpauthUri = `otpauth://totp/PEAKET:${encodeURIComponent(EMAIL)}?secret=${base32Encode(pendingSeed)}&issuer=PEAKET&algorithm=SHA1&digits=6&period=30`;
      return HttpResponse.json({ otpauthUri }, { status: 201 });
    })),
    http.post(at('/totp-confirmations'), async ({ request }) => {
      if (!pendingSeed) return problem(410, 'totp-enrollment-invalid');
      if (!totpMatches(pendingSeed, (await request.json())?.code)) return problem(422, 'reauth-code-invalid', { remainingAttempts: 4 });
      seed = pendingSeed;
      pendingSeed = null;
      return reissueCodes();
    }),
    http.post(at('/recovery-codes'), reauthenticated(reissueCodes)),
  ];
  await routeToMsw(page, `${API}/**`, handlers, { unhandled: () => problem(503, 'admin-login-unavailable') });

  return {
    email: EMAIL,
    password: PW,
    oldSeed: Buffer.from(initialSeed),
    totp: () => totpOf(seed),
    oldTotp: () => totpOf(initialSeed),
    pendingSecret: () => (pendingSeed ? base32Encode(pendingSeed) : ''),
    pendingTotp: () => (pendingSeed ? totpOf(pendingSeed) : ''),
    issuedCodes: () => [...issuedCodes],
    oldCodes: () => [...oldCodes],
    sessions: () => [...sessions.keys()],
    seen,
  };
}

test('F-07-13 T2 SCR-020 내 계정 보안: 인증 앱 다시 등록·복구 코드 한 번 표시·기기 로그아웃·재로그인 TOTP·복구 코드 로그인', async ({ page }) => {
  const api = await stubPartnerApi(page);

  // ① 기존 TOTP로 로그인
  await page.goto(`${BASE}/login`);
  await page.getByLabel('업무용 이메일').fill(api.email);
  await page.locator('#s1-pw').fill(api.password);
  await page.getByRole('button', { name: '다음' }).click();
  await page.getByLabel('인증 앱의 6자리 코드').fill(api.totp());
  // 로그인에 성공하면 서버가 주는 세션 쿠키. 화면 문 앞(proxy.ts)은 값이 있는지만 본다
  await sendCookieWithDocuments(page, undefined, '__Secure-peaket_partner_at=web-checks');
  await page.getByRole('button', { name: '로그인', exact: true }).click();
  await page.waitForURL('**/events');

  // ② 내 계정: 인증 앱 등록됨, 다른 기기 한 줄
  await page.goto(`${BASE}/settings/account`);
  await expect(page.getByRole('heading', { name: '내 계정' })).toBeVisible();
  await expect(page.getByText('등록됨').first()).toBeVisible();
  await expect(page.getByText('Safari · iPad')).toBeVisible();

  // ③ 다른 기기 로그아웃(재인증 ACCOUNT_SECURITY, 토큰은 X-Reauth-Token 머리로만)
  await page.getByRole('button', { name: '로그아웃', exact: true }).click();
  let dialog = page.getByRole('dialog', { name: '다시 인증합니다' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('비밀번호', { exact: true }).fill(api.password);
  await dialog.getByLabel('인증 앱의 6자리 코드').fill(api.totp());
  await dialog.getByRole('button', { name: '다시 인증' }).click();
  await expect(page.getByText('Safari · iPad')).toHaveCount(0);
  expect(api.seen.delete).toHaveLength(1);
  expect(api.seen.delete[0].target).toBe('sess-other');
  expect(api.seen.delete[0].headers['x-reauth-token']).toBe('reauth-1');
  expect(api.seen.reauth[0]).toMatchObject({ act: 'ACCOUNT_SECURITY', withPasskey: false });

  // ④ 인증 앱 다시 등록: 재인증 → otpauth 주소와 비밀 키(QR 없음) → 새 코드 확인
  await page.getByRole('button', { name: '인증 앱 다시 등록' }).click();
  dialog = page.getByRole('dialog', { name: '다시 인증합니다' });
  await dialog.getByLabel('비밀번호', { exact: true }).fill(api.password);
  await dialog.getByLabel('인증 앱의 6자리 코드').fill(api.totp());
  await dialog.getByRole('button', { name: '다시 인증' }).click();
  const totpDialog = page.getByRole('dialog', { name: '인증 앱 다시 등록' });
  await expect(totpDialog).toBeVisible();
  await expect(totpDialog.getByText(/otpauth:\/\/totp\//)).toBeVisible();
  const secretText = await totpDialog.locator('[data-testid="totp-secret"]').innerText();
  expect(secretText.replace(/\s/g, '')).toBe(api.pendingSecret());
  expect(secretText.replace(/\s/g, '')).toHaveLength(32);
  expect(await page.locator('canvas').count()).toBe(0);
  await page.screenshot({ path: 'test-results/F-07-13-scr020-totp-enroll.png', fullPage: true });
  await totpDialog.getByLabel('인증 앱의 6자리 코드').fill(api.pendingTotp());
  await totpDialog.getByRole('button', { name: '인증 앱 등록을 마칩니다' }).click();

  // ⑤ 복구 코드 10개는 이 화면에서 한 번만. '저장했습니다' 전에는 닫기 비활성.
  const codesDialog = page.getByRole('dialog', { name: '복구 코드' });
  await expect(codesDialog).toBeVisible();
  const shown = (await codesDialog.locator('code').allInnerTexts()).map((s) => s.trim()).filter(Boolean);
  expect(shown).toHaveLength(10);
  expect(new Set(shown).size).toBe(10);
  expect(shown).toEqual(api.issuedCodes());
  for (const old of api.oldCodes()) expect(shown).not.toContain(old);
  await page.screenshot({ path: 'test-results/F-07-13-scr020-recovery-codes.png', fullPage: true });
  const close = codesDialog.getByRole('button', { name: '닫기' });
  await expect(close).toBeDisabled();
  await codesDialog.getByRole('checkbox', { name: '저장했습니다' }).check();
  await expect(close).toBeEnabled();
  await close.click();
  await expect(page.getByText('남은 코드 10개')).toBeVisible();
  // 저장소·주소에 코드를 남기지 않는다
  const stored = await page.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage }, href: location.href }));
  expect(stored).not.toContain(shown[0]);

  // ⑥ 옛 TOTP는 새 시드로 실패하고, 새 TOTP로 다시 로그인한다
  await page.goto(`${BASE}/login`);
  await page.getByLabel('업무용 이메일').fill(api.email);
  await page.locator('#s1-pw').fill(api.password);
  await page.getByRole('button', { name: '다음' }).click();
  await page.getByLabel('인증 앱의 6자리 코드').fill(api.oldTotp());
  await page.getByRole('button', { name: '로그인', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: '인증 앱 코드가 맞지 않습니다' })).toBeVisible();
  await page.getByLabel('인증 앱의 6자리 코드').fill(api.totp());
  await page.getByRole('button', { name: '로그인', exact: true }).click();
  await page.waitForURL('**/events');

  // ⑦ 복구 코드로 로그인하고, 같은 코드는 다시 쓰지 못한다
  await page.goto(`${BASE}/login`);
  await page.getByLabel('업무용 이메일').fill(api.email);
  await page.locator('#s1-pw').fill(api.password);
  await page.getByRole('button', { name: '다음' }).click();
  await page.getByRole('button', { name: '복구 코드로 로그인' }).click();
  await page.locator('#s2-recovery').fill(shown[0]);
  await page.getByRole('button', { name: '로그인', exact: true }).click();
  await page.waitForURL('**/events');

  await page.goto(`${BASE}/login`);
  await page.getByLabel('업무용 이메일').fill(api.email);
  await page.locator('#s1-pw').fill(api.password);
  await page.getByRole('button', { name: '다음' }).click();
  await page.getByRole('button', { name: '복구 코드로 로그인' }).click();
  await page.locator('#s2-recovery').fill(shown[0]);
  await page.getByRole('button', { name: '로그인', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: '복구 코드가 맞지 않습니다' })).toBeVisible();

  // ⑧ 한 번 쓴 복구 코드는 9개만 남는다
  await page.goto(`${BASE}/settings/account`);
  await expect(page.getByText('남은 코드 9개')).toBeVisible();
  await page.screenshot({ path: 'test-results/F-07-13-scr020-account-security.png', fullPage: true });
});
