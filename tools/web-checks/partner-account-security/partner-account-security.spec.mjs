// F-07-13 T2 브라우저 확인(Chromium): SCR-020 '내 계정'에서
//   인증 앱 다시 등록 → 비밀 키 표시 → 확인 코드 → 복구 코드 10개 한 번 표시 →
//   다른 기기 로그아웃 → 재로그인 TOTP(옛 코드 실패·새 코드 성공) → 복구 코드 로그인(한 번만) → 남은 코드 9개.
// 실제 서버 대신 openapi 모양의 상태 있는 대역을 page.route로 둔다. 실제 Drizzle·PostgreSQL·Valkey는
// services/identity-svc/test-int/partner-account-security.int.test.ts(T1)가 본다. 실기기·실제 인증 앱은 T4다.
import { createHmac, randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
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

const cors = (req) => ({
  'access-control-allow-origin': req.headers().origin ?? BASE,
  'access-control-allow-credentials': 'true',
  'access-control-allow-methods': 'GET,POST,DELETE,OPTIONS',
  'access-control-allow-headers': req.headers()['access-control-request-headers'] ?? 'content-type,x-reauth-token',
  vary: 'Origin',
});

const json = (req, status, body) => ({
  status,
  headers: { ...cors(req), 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  body: JSON.stringify(body),
});

const problem = (req, status, type, extensions = {}) => ({
  status,
  headers: { ...cors(req), 'content-type': 'application/problem+json; charset=utf-8', 'cache-control': 'no-store' },
  body: JSON.stringify({ type: `https://peaket.example/problems/${type}`, title: '요청을 마치지 못했습니다', status, ...extensions }),
});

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
  const takeReauth = (req) => {
    const token = req.headers()['x-reauth-token'];
    if (!token || !reauthTokens.has(token)) return false;
    reauthTokens.delete(token);
    return true;
  };
  const recoveryMatch = (input) => {
    const n = normalizeRecovery(input);
    const index = codes.findIndex((c) => normalizeRecovery(c) === n);
    if (index < 0) return false;
    codes.splice(index, 1);
    return true;
  };

  await page.route(`${API}/**`, async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors(req) });
    const path = new URL(req.url()).pathname;
    const method = req.method();
    const body = req.postData() ? req.postDataJSON() : null;

    // 로그인 1·2단계(같은 경로, 본문 모양으로 가른다)
    if (path === '/v1/partner/auth/sessions' && method === 'POST') {
      if (body?.email !== undefined) {
        if (body.email !== EMAIL || body.password !== PW) return route.fulfill(problem(req, 401, 'admin-login-failed', { remainingAttempts: 4, humanCheckRequired: false }));
        loginStep = `login-${++loginCount}`;
        return route.fulfill(json(req, 200, { next: 'TOTP', loginStep, expiresInSeconds: 300 }));
      }
      if (body?.loginStep !== undefined) {
        if (body.loginStep !== loginStep) return route.fulfill(problem(req, 401, 'admin-login-step-invalid'));
        const code = String(body.code ?? '');
        const isTotp = /^\d{6}$/.test(code.replace(/\s/g, ''));
        if ((isTotp && totpMatches(seed, code)) || (!isTotp && recoveryMatch(code))) {
          loginStep = '';
          return route.fulfill(json(req, 200, { next: 'DONE' }));
        }
        return route.fulfill(problem(req, 401, 'admin-login-code-invalid', { remainingAttempts: 4 }));
      }
    }

    if (path === '/v1/partner/auth/reauthentications' && method === 'POST') {
      seen.reauth.push({ act: body?.act, withPasskey: body?.withPasskey === true, headers: req.headers() });
      if (body?.act !== 'ACCOUNT_SECURITY' || body?.password !== PW || !totpMatches(seed, body?.code)) {
        return route.fulfill(problem(req, 401, 'admin-login-code-invalid', { remainingAttempts: 4 }));
      }
      const token = `reauth-${++reauthCount}`;
      reauthTokens.add(token);
      return route.fulfill(json(req, 200, { next: 'DONE', reauthToken: token, factors: ['password', 'totp'], expiresInSeconds: 300 }));
    }

    if (path === '/v1/partner/auth/security-settings' && method === 'GET') {
      return route.fulfill(json(req, 200, { totpRegistered: true, recoveryCodesRemaining: codes.length, passkeyCount: 0, sessionLimit: 2 }));
    }

    // 내 계정의 패스키 목록(FEAT-partner-account-security-2026-12-23 AS-12). 이 계정에는 패스키가 없다
    if (path === '/v1/partner/auth/passkeys' && method === 'GET') return route.fulfill(json(req, 200, { items: [] }));

    if (path === '/v1/partner/auth/sessions' && method === 'GET') {
      const items = [...sessions.values()].map((s) => ({ ...s }));
      items.sort((a, b) => (a.current === b.current ? Date.parse(b.lastActiveAt) - Date.parse(a.lastActiveAt) : a.current ? -1 : 1));
      return route.fulfill(json(req, 200, { items }));
    }

    if (path === '/v1/partner/auth/totp-enrollments' && method === 'POST') {
      if (!takeReauth(req)) return route.fulfill(problem(req, 403, 'reauth-required'));
      seen.begin.push({ headers: req.headers() });
      pendingSeed = randomBytes(20);
      const uri = `otpauth://totp/PEAKET:${encodeURIComponent(EMAIL)}?secret=${base32Encode(pendingSeed)}&issuer=PEAKET&algorithm=SHA1&digits=6&period=30`;
      return route.fulfill(json(req, 201, { otpauthUri: uri }));
    }

    if (path === '/v1/partner/auth/totp-confirmations' && method === 'POST') {
      if (!pendingSeed) return route.fulfill(problem(req, 410, 'totp-enrollment-invalid'));
      if (!totpMatches(pendingSeed, body?.code)) {
        return route.fulfill(problem(req, 422, 'reauth-code-invalid', { remainingAttempts: 4 }));
      }
      oldCodes = [...codes];
      seed = pendingSeed;
      pendingSeed = null;
      codes = newRecoveryCodes();
      issuedCodes = [...codes];
      return route.fulfill(json(req, 200, { recoveryCodes: issuedCodes }));
    }

    if (path === '/v1/partner/auth/recovery-codes' && method === 'POST') {
      if (!takeReauth(req)) return route.fulfill(problem(req, 403, 'reauth-required'));
      oldCodes = [...codes];
      codes = newRecoveryCodes();
      issuedCodes = [...codes];
      return route.fulfill(json(req, 200, { recoveryCodes: issuedCodes }));
    }

    const sessionMatch = /^\/v1\/partner\/auth\/sessions\/([^/]+)$/.exec(path);
    if (sessionMatch && method === 'DELETE') {
      seen.delete.push({ target: sessionMatch[1], headers: req.headers() });
      if (!takeReauth(req)) return route.fulfill(problem(req, 403, 'reauth-required'));
      const target = sessionMatch[1];
      if (target === 'sess-current' || !sessions.has(target)) return route.fulfill(problem(req, 404, 'session-not-found'));
      sessions.delete(target);
      return route.fulfill({ status: 204, headers: cors(req), body: '' });
    }

    return route.fulfill(problem(req, 503, 'admin-login-unavailable'));
  });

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
