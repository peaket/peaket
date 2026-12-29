// F-09-6-t2 S8: 관리 계정·세션 화면(SCR-064)을 실제 서버 무대에서 본다(BOT-152 ㉓, 계획 docs/review/plans/F-09-6-t2.md §6 S8·§8.4, 감독 결정 2026-12-08:
// SCR-064 쓰기 흐름은 이 시험으로만 본다). 무대: console-commands/stage.mjs를 PEAKET_CONSOLE_STAGE_CORE=1로 띄운다(실제 identity·core·ops·합본, 운영 빌드 콘솔).
// 정본: docs/features/identity.md §6 '상세의 세션 기기 칸·지정 시각·멱등 키 범위' ①②, I-T61 ①②④(identity §12), AZ-T14 ①(authz-matrix §7),
// docs/security/authz-matrix.md §6.1(관리 계정 경로·역할), docs/design/d5-screen-blueprint.md §7.12(SCR-064), openapi AdminAccountDetail·AdminDesignation·AdminPermissionChange.
// 서버 API를 page.route로 가로채지 않는다. 준비는 API(파트너사 등록)와 무대 컨테이너 psql(활성 cs_lead 한 명, 생성 API가 없는 활성 계정)로 한다.
// 관리 계정은 세션이 둘까지라(셋째 로그인이 가장 오래된 세션을 끝낸다) 시험마다 쓸 문맥을 새로 만들고 끝에 닫는다. 같은 계정은 30초 인증 앱 칸을 한 번만 쓴다(freshCode).
// 비밀번호·TOTP 시드·패스키 키·재인증 토큰은 출력하지 않는다.
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { freshCode, installPasskey, reauthTokenByRest, signIn } from './accounts.mjs';
import { stageStatus } from './stage-client.mjs';
import { BASE, reauthDialog } from './ui.mjs';

const CORE_REQUIRED = 'core를 켠 무대가 아니다 — PEAKET_CONSOLE_STAGE_CORE=1';
const CHROMIUM_ONLY = '패스키 가상 인증기(CDP WebAuthn)는 Chromium만';
/** 재인증(비밀번호·TOTP 30초 칸·패스키)을 거치는 응답 기다림 */
const REAUTH_TIMEOUT = 150_000;
/** I-T61 ①: 끝낸 세션은 '수 초 안에' 401이다 [가정] 10초 */
const SESSION_END_WITHIN = 10_000;
/** 엔진별 로그인 기기 이름(identity §6 ①, ADR-0209 '브라우저 · 운영체제'). 두 프로젝트 모두 Windows 데스크톱 기기 값(devices)이다 */
const DEVICE_LABEL = { chromium: { browser: 'Chrome', os: 'Windows' }, firefox: { browser: 'Firefox', os: 'Windows' } };

const tag = () => `${Date.now().toString(36)}${randomBytes(3).toString('hex')}`;
const accountsPanel = (page) => page.locator('section[aria-labelledby="acc-list-h"]');
const detailPanel = (page) => page.locator('section[aria-labelledby="acc-detail-h"]');
const sessionsPanel = (page) => page.locator('section[aria-labelledby="acc-ss-h"]');
const historyPanel = (page) => page.locator('section[aria-labelledby="acc-history-h"]');
const inviteDialog = (page) => page.getByRole('dialog', { name: '관리 계정 초대' });
const sqlText = (v) => `'${String(v).replaceAll("'", "''")}'`;

/** 그 페이지의 쿠키로 같은 출처 API를 부른다(미리보기 서버가 실제 서비스로 넘긴다) */
async function api(page, method, path, body, headers = {}) {
  return page.evaluate(
    async ({ method, path, body, headers }) => {
      const r = await fetch(path, {
        method,
        credentials: 'include',
        headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      const text = await r.text();
      let parsed = text;
      try {
        parsed = JSON.parse(text);
      } catch {
        // 글 그대로
      }
      return { status: r.status, body: parsed };
    },
    { method, path, body, headers },
  );
}

/**
 * 손으로 여는 문맥에도 프로젝트 기기 값(User-Agent·화면 크기)과 설정 시간대를 준다. browser.newContext()는 프로젝트 use를 받지 않아
 * 그대로 두면 Headless 기본 User-Agent로 로그인한다(기기 이름이 그 엔진의 데스크톱 값이 아니게 된다)
 */
const contextOptionsOf = (testInfo) => {
  const u = testInfo.project.use;
  const picked = { userAgent: u.userAgent, viewport: u.viewport, deviceScaleFactor: u.deviceScaleFactor, isMobile: u.isMobile, hasTouch: u.hasTouch, timezoneId: u.timezoneId ?? 'Asia/Seoul' };
  return Object.fromEntries(Object.entries(picked).filter(([, v]) => v !== undefined));
};

/** 새 브라우저 문맥에서 그 무대 계정으로 로그인한다(그 엔진의 User-Agent로 세션을 연다) */
async function login(browser, key) {
  const status = await stageStatus();
  const account = status.accounts[key];
  const context = await browser.newContext(contextOptionsOf(test.info()));
  const page = await context.newPage();
  await signIn(page, account, BASE);
  return { context, page, account };
}

/** SCR-064 재인증 대화상자(act PERMISSION_CHANGE)를 채운다. 패스키는 Chromium 가상 인증기가 답한다 */
async function reauthInDialog(page, account) {
  const dialog = reauthDialog(page);
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  const submit = dialog.getByRole('button', { name: '확인하고 계속', exact: true });
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (attempt > 0) await dialog.locator('[role="alert"]').waitFor({ state: 'detached', timeout: 5_000 }).catch(() => undefined);
    await dialog.locator('input[type="password"]').fill(account.password);
    await dialog.locator('input[autocomplete="one-time-code"]').fill(await freshCode(account));
    await submit.click();
    const hidden = dialog.waitFor({ state: 'hidden', timeout: 60_000 }).then(() => true, () => false);
    const failed = dialog.locator('[role="alert"]').waitFor({ state: 'visible', timeout: 60_000 }).then(() => false, () => true);
    if (await Promise.race([hidden, failed])) return;
    await expect(submit).toBeEnabled({ timeout: 10_000 });
    const message = await dialog.locator('[role="alert"]').innerText().catch(() => '');
    // 인증 앱 코드 칸 경계·같은 계정 30초 겹침은 다음 칸에서 다시 한다(freshCode가 칸을 기다린다)
    if (attempt < 2 && /인증 앱|잠시 뒤 다시|다시 인증하지 못했습니다/.test(message)) continue;
    throw new Error(`재인증하지 못했다: ${message}`);
  }
  throw new Error('재인증하지 못했다');
}

/** 무대 PostgreSQL(잡은 Docker 자리의 이 무대 컨테이너)에 psql로 넣는다 */
function psql(status, db, sql) {
  return execFileSync('docker', ['exec', status.postgres.containerId, 'psql', '-U', 'postgres', '-d', db, '-v', 'ON_ERROR_STOP=1', '-tAc', sql], { encoding: 'utf8' });
}

async function openAccounts(page) {
  await page.goto(`${BASE}/accounts`);
  await expect(page.getByRole('heading', { level: 1, name: '관리 계정·세션' })).toBeVisible({ timeout: 30_000 });
  await expect(accountsPanel(page).locator('table')).toBeVisible({ timeout: 30_000 });
}

/** 목록에서 그 이름의 계정을 고르고 상세가 그 계정으로 열릴 때까지 기다린다 */
async function selectAccount(page, displayName) {
  await accountsPanel(page).getByRole('button', { name: displayName, exact: true }).click();
  await expect(detailPanel(page).locator('strong', { hasText: displayName })).toBeVisible({ timeout: 20_000 });
}

let status;
test.beforeAll(async () => {
  status = await stageStatus();
  expect(status.ready, '무대가 준비되지 않았다').toBe(true);
  expect(status.core, CORE_REQUIRED).toEqual({ enabled: true, ready: true });
});

test('BOT-152 ㉓-1 실제 서버: commander가 관리 계정 목록·상세(브라우저·운영체제·IP 없음)를 본다', async ({ browser }, testInfo) => {
  const want = DEVICE_LABEL[testInfo.project.name];
  expect(want, `모르는 프로젝트 ${testInfo.project.name}`).toBeTruthy();
  // operator가 이 엔진으로 로그인해 세션 하나를 연다(로그인 때의 User-Agent에서 기기 이름이 남는다)
  const operator = await login(browser, 'operator');
  const commander = await login(browser, 'commander');
  try {
    const opDetail = await api(commander.page, 'GET', `/v1/ops/admin-accounts/${operator.account.id}`);
    expect(opDetail.status, JSON.stringify(opDetail.body)).toBe(200);
    // 상세 세션은 계약 칸(세션 ID·브라우저·운영체제·시각)만 있고 IP·User-Agent 칸이 없다
    expect(opDetail.body.sessions.length).toBeGreaterThanOrEqual(1);
    for (const s of opDetail.body.sessions) expect(Object.keys(s).sort()).toEqual(['browser', 'createdAt', 'lastActiveAt', 'os', 'sessionId']);
    expect(opDetail.body.sessions).toContainEqual(expect.objectContaining(want));
    const name = String(opDetail.body.displayName);

    await openAccounts(commander.page);
    // 운영자·CS 탭 목록에 operator가 있고 이메일은 가린 값이다
    const row = accountsPanel(commander.page).locator('tr', { has: commander.page.getByRole('button', { name, exact: true }) });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('운영자');
    await expect(row).toContainText(String(opDetail.body.emailMasked));
    await expect(row).not.toContainText(operator.account.email);
    await selectAccount(commander.page, name);
    const sessions = sessionsPanel(commander.page);
    await expect(sessions.locator('li', { hasText: `${want.browser} · ${want.os}` }).first()).toBeVisible();
    // 화면에 IP 주소·User-Agent 원문이 없다
    const text = await detailPanel(commander.page).innerText();
    expect(text).not.toMatch(/\b\d{1,3}(?:\.\d{1,3}){3}\b|::1|Mozilla\/|AppleWebKit|Gecko\//);
  } finally {
    await operator.context.close();
    await commander.context.close();
  }
});

test('BOT-152 ㉓-2 operator가 파트너 계정을 초대하고 재인증(패스키) 뒤 초대 중으로 보인다', async ({ browser, browserName }) => {
  test.skip(browserName !== 'chromium', CHROMIUM_ONLY);
  test.setTimeout(REAUTH_TIMEOUT * 2);
  const t = tag();
  const operator = await login(browser, 'operator');
  try {
    // 준비(API): 초대할 파트너사를 등록한다(관리 계정 초대의 promoterId는 등록된 파트너사여야 한다, openapi createOpsPromoter)
    const promoter = await api(operator.page, 'POST', '/v1/ops/promoters', { legalName: `F-09-6 무대 기획사 ${t}`, business: { businessRegNo: '123-45-67891', representative: '김대표', address: '서울특별시 예시구 예시로 1', phone: '02-0000-0000', email: 'partner@example.test', isVerified: false }, commissionRateBp: 1000, guaranteeRateBp: 1000, guaranteeKind: 'DEPOSIT' }, { 'idempotency-key': randomUUID() });
    expect(promoter.status, JSON.stringify(promoter.body)).toBe(201);
    const promoterId = String(promoter.body.promoterId);
    const fresh = (await stageStatus()).accounts.operator;
    await installPasskey(operator.page, fresh);

    await openAccounts(operator.page);
    await operator.page.getByRole('button', { name: '초대 보내기' }).click();
    const dialog = inviteDialog(operator.page);
    await expect(dialog).toBeVisible();
    const email = `gate-f096-${t}@stella.example`;
    const displayName = `F096 파트너 ${t.slice(-6)}`;
    await dialog.getByLabel('업무 이메일 (필수)').fill(email);
    await dialog.getByLabel('표시 이름 (필수)').fill(displayName);
    await dialog.getByLabel('역할 (필수)').selectOption('partner_admin');
    const partner = dialog.getByLabel('소속 파트너 (필수)');
    await expect(partner.locator(`option[value="${promoterId}"]`)).toHaveCount(1, { timeout: 20_000 });
    await partner.selectOption(promoterId);
    const created = operator.page.waitForResponse((r) => r.url().endsWith('/v1/ops/admin-accounts') && r.request().method() === 'POST', { timeout: REAUTH_TIMEOUT });
    await dialog.getByRole('button', { name: '초대 링크 보내기', exact: true }).click();
    await reauthInDialog(operator.page, fresh);
    const res = await created;
    expect(res.status()).toBe(201);
    const account = await res.json();
    expect(account).toMatchObject({ role: 'partner_admin', status: 'INVITED', group: 'PARTNER', promoterId, displayName });
    expect(account.emailMasked).not.toBe(email);

    // 화면: 파트너 탭으로 바뀌고 새 계정이 '초대됨'으로 상세에 열린다
    await expect(operator.page.getByRole('status').filter({ hasText: '초대 링크를 보냈습니다' })).toBeVisible();
    await expect(operator.page.getByRole('tab', { name: '파트너 계정' })).toHaveAttribute('aria-selected', 'true');
    await expect(detailPanel(operator.page).locator('strong', { hasText: displayName })).toBeVisible();
    await expect(detailPanel(operator.page)).toContainText('초대됨');
    // 서버: 그 파트너사의 계정 목록에 초대 중으로 있다
    const list = await api(operator.page, 'GET', `/v1/ops/admin-accounts?group=PARTNER&promoterId=${promoterId}&limit=50`);
    expect(list.status).toBe(200);
    expect(list.body.items).toEqual([expect.objectContaining({ adminAccountId: account.adminAccountId, status: 'INVITED', role: 'partner_admin' })]);
  } finally {
    await operator.context.close();
  }
});

test('BOT-152 ㉓-3 operator가 commander의 세션 하나를 재인증 없이 끝내고 그 세션이 401이 된다', async ({ browser }) => {
  // commander 세션 둘(A·B). 세션 상한이 둘이라 둘째 로그인 뒤에는 이 둘만 살아 있다
  const a = await login(browser, 'commander');
  const b = await login(browser, 'commander');
  const operator = await login(browser, 'operator');
  try {
    const me = (who) => api(who.page, 'GET', '/v1/ops/auth/sessions/me').then((r) => r.status);
    expect([await me(a), await me(b)]).toEqual([200, 200]);
    const before = await api(operator.page, 'GET', `/v1/ops/admin-accounts/${a.account.id}`);
    expect(before.status).toBe(200);
    expect(before.body.sessions).toHaveLength(2);
    const name = String(before.body.displayName);

    await openAccounts(operator.page);
    await selectAccount(operator.page, name);
    const sessions = sessionsPanel(operator.page);
    await expect(sessions.locator('li')).toHaveCount(2);
    const ended = operator.page.waitForResponse((r) => /\/v1\/ops\/admin-accounts\/[^/]+\/sessions\/[^/]+$/.test(r.url()) && r.request().method() === 'DELETE');
    // 두 세션은 같은 엔진·같은 계정이라 어느 쪽을 끝내도 같다. 아래에서 A·B 가운데 정확히 하나만 끝났는지 본다
    await sessions.getByRole('button', { name: /세션 강제 종료$/ }).first().click();
    const confirm = operator.page.getByRole('alertdialog', { name: '세션을 강제 종료할까요?' });
    await expect(confirm).toContainText('재인증은 필요하지 않습니다');
    await confirm.getByRole('button', { name: '강제 종료', exact: true }).click();
    expect((await ended).status()).toBe(204);
    // 재인증 대화상자는 열리지 않는다(I-T61 ①)
    await expect(reauthDialog(operator.page)).toHaveCount(0);
    await expect(operator.page.getByRole('status').filter({ hasText: '세션을 강제 종료했습니다.' })).toBeVisible();
    await expect(sessions.locator('li')).toHaveCount(1);

    // 끝낸 세션만 수 초 안에 401이고 다른 세션은 그대로다(I-T61 ①②)
    await expect.poll(async () => [await me(a), await me(b)].sort(), { timeout: SESSION_END_WITHIN }).toEqual([200, 401]);
    // 계정 상태는 그대로다
    const after = await api(operator.page, 'GET', `/v1/ops/admin-accounts/${a.account.id}`);
    expect(after.body).toMatchObject({ status: before.body.status, role: 'commander', version: before.body.version });
    expect(after.body.sessions).toHaveLength(1);
  } finally {
    await a.context.close();
    await b.context.close();
    await operator.context.close();
  }
});

test('BOT-152 ㉓-4 commander가 지정을 넣고 권한 변경 내역에 같은 시각으로 보인다', async ({ browser }) => {
  test.setTimeout(REAUTH_TIMEOUT * 2);
  const t = tag();
  // 준비(무대 psql): 활성 cs_lead 한 명(부정 거래 조사관은 cs_lead·commander만 받는다, identity §6 SetAdminDesignation·I-T66 ①). 활성 관리 계정을 만드는 API는 없다
  const leadId = randomUUID();
  const leadName = `F096 조사 담당 ${t.slice(-6)}`;
  psql(status, 'identity', `insert into admin_account (id, role, status, email, display_name, created_at, updated_at) values (${sqlText(leadId)}, 'cs_lead', 'ACTIVE', ${sqlText(`gate-f096-lead-${t}@peaket.test`)}, ${sqlText(leadName)}, now(), now())`);
  const commander = await login(browser, 'commander');
  try {
    const fresh = (await stageStatus()).accounts.commander;
    const token = await reauthTokenByRest(commander.page, fresh, 'PERMISSION_CHANGE', status.previewUrl);
    const basis = `F-09-6 T2 조사관 지정서 ${t}`;
    const made = await api(commander.page, 'POST', `/v1/ops/admin-accounts/${leadId}/designations`, { kind: 'FRAUD_INVESTIGATOR', basis }, { 'idempotency-key': randomUUID(), 'x-reauth-token': token });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body).toMatchObject({ kind: 'FRAUD_INVESTIGATOR', basis, designatedBy: fresh.id });
    const at = String(made.body.designatedAt);
    expect(new Date(Date.parse(at)).toISOString()).toBe(at);

    const changes = await api(commander.page, 'GET', `/v1/ops/admin-accounts/${leadId}/permission-changes`);
    expect(changes.status).toBe(200);
    const designated = changes.body.items.filter((i) => i.action === 'DESIGNATED');
    expect(designated).toHaveLength(1);
    // 응답의 지정 시각과 권한 변경 내역의 그 줄 시각이 같다(identity §6 ②, C-T69)
    expect(designated[0]).toMatchObject({ action: 'DESIGNATED', designationKind: 'FRAUD_INVESTIGATOR', actorAdminAccountId: fresh.id, actorRole: 'commander', changedAt: at });

    // 화면: 상세의 지정 칸과 권한 이력에 그 지정이 보인다
    await openAccounts(commander.page);
    await selectAccount(commander.page, leadName);
    await expect(detailPanel(commander.page).locator('dd', { hasText: '부정 거래 조사관' })).toBeVisible();
    await expect(historyPanel(commander.page).locator('li', { hasText: '지정 부정 거래 조사관' })).toHaveCount(1);
  } finally {
    await commander.context.close();
  }
});

test('BOT-152 ㉓-5 viewer는 /accounts 쓰기 단추가 없고 관제 경로가 403이다', async ({ browser }) => {
  const viewer = await login(browser, 'viewer');
  try {
    await viewer.page.goto(`${BASE}/accounts`);
    await expect(viewer.page.getByRole('alert').filter({ hasText: '이 화면은 운영자·총괄 책임자만 씁니다' })).toBeVisible({ timeout: 30_000 });
    for (const name of ['초대 보내기', '역할 바꾸기', '모든 세션 강제 종료', '강제 종료']) await expect(viewer.page.getByRole('button', { name, exact: true })).toHaveCount(0);
    // 서버도 viewer의 관리 계정 경로를 모두 막는다(AZ-T14 ①). 대상은 무대 operator 계정이다
    const target = status.accounts.operator.id;
    const calls = [
      ['GET', '/v1/ops/admin-accounts?group=OPS&limit=10', undefined, {}],
      ['GET', `/v1/ops/admin-accounts/${target}`, undefined, {}],
      ['GET', `/v1/ops/admin-accounts/${target}/permission-changes`, undefined, {}],
      ['POST', '/v1/ops/admin-accounts', { email: `gate-f096-viewer-${tag()}@stella.example`, displayName: '막혀야 함', role: 'partner_member', promoterId: randomUUID() }, { 'idempotency-key': randomUUID() }],
      ['DELETE', `/v1/ops/admin-accounts/${target}/sessions`, undefined, {}],
    ];
    for (const [method, path, body, headers] of calls) {
      const r = await api(viewer.page, method, path, body, headers);
      expect(r.status, `${method} ${path} ${JSON.stringify(r.body)}`).toBe(403);
    }
  } finally {
    await viewer.context.close();
  }
});
