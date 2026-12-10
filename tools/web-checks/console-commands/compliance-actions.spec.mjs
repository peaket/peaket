// F-03-7-close T2-8~T2-13: SCR-032 법정 조치의 쓰기 흐름을 실제 무대(core 켬)에서 끝까지 누른다(OPS-390·OPS-400, 계획 docs/review/plans/F-03-7-close.md §4·§5).
// 정본: docs/features/control-tower.md §9(통보 차단·철회 복원, 자료 추출·제출 승인 — 요청자가 아닌 commander가 패스키 재인증으로 승인, 접속기록 점검 — 운영에서는 본인 종결 403),
// C-T22·C-T24·C-T59·C-T60, docs/design/d5-screen-blueprint.md SCR-032(요청자 본인 승인 이유 "요청한 분은 승인할 수 없습니다. 다른 commander가 승인합니다",
// 운영 본인 이상 건 이유 "본인 접속기록은 다른 commander가 점검하고 종결합니다."), openapi createOpsComplianceNoticeTakedown·Withdrawal(200)·
// createOpsComplianceDataRequestExtractionRequest(202, X-Reauth-Token)·Approval(200, 403 data-request-self-approval)·createOpsComplianceAccessFindingResolution(403 access-finding-self-resolution),
// docs/frontend.md §4.1(서버 title·detail을 화면에 그대로 보이지 않는다), docs/security/asvs/control-tower.md v5.0.0-3.3.4(재인증 토큰은 그 요청 하나에만).
// 무대: console-commands/stage.mjs를 core 켜기(PEAKET_CONSOLE_STAGE_CORE=1)로 띄운다 — 실제 PostgreSQL·identity-svc·ops-svc·core-svc·받는 쪽 넷, 운영 빌드 콘솔.
// 서버 API를 page.route로 가로채지 않는다. 픽스처: 통보·자료 요청은 실제 REST, core 후기와 접속기록 점검·이상 건은 생성 REST가 없어
// 무대 PostgreSQL에 마이그레이션 스키마대로 psql로 넣고, 효과(core review·takedown_action, ops access_finding)도 psql로 읽는다.
// 엔진: 통보 차단·철회(T2-8·T2-9)와 본인 이상 건(T2-13)은 Chromium·Firefox, 자료 추출·승인(T2-10~T2-12)은 패스키 가상 인증기(CDP)가 있는 Chromium만.
// 차례: T2-8 → T2-9(같은 통보), T2-10 → T2-11(같은 요청)만 serial로 묶는다. 앞이 실패하면 뒤는 건너뛰고, 다른 시험은 따로 돈다.
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { installPasskey, signIn } from './accounts.mjs';
import { stageStatus } from './stage-client.mjs';
import { reauthDialog, reauthenticate } from './ui.mjs';

const SHOT_DIR = fileURLToPath(new URL('../../../docs/review/browser-check/F-03-7/', import.meta.url));
const API_TIMEOUT = 30_000;
/** 재인증(비밀번호·TOTP 30초 칸·패스키)을 거치는 응답 기다림 */
const REAUTH_TIMEOUT = 150_000;
const CHROMIUM_ONLY = '패스키 가상 인증기(CDP WebAuthn)는 Chromium만';
const CORE_REQUIRED = 'core를 켠 무대가 아니다 — PEAKET_CONSOLE_STAGE_CORE=1';
/** d5 SCR-032 요청자 본인 승인 막힘 이유(정본 글의 앞부분) */
const SELF_APPROVAL_TEXT = '요청한 분은 승인할 수 없습니다';
/** d5 SCR-032 ⑧ 운영 환경의 본인 이상 건 이유 */
const SELF_FINDING_TEXT = '본인 접속기록은 다른 commander가 점검하고 종결합니다.';
/** 계획 §4.4 제출 기록 단추의 막힘 까닭(추출 원천이 없어 제출 파일이 생기지 않는다, '감독에게' 3) */
const SUBMIT_BLOCKED = '제출 파일이 만들어진 뒤에만 제출을 기록할 수 있습니다';
/** 엔진마다 다른 이상 건 규칙(같은 점검·같은 대상의 유일 색인 access_finding_review_rule_subject_uq를 엔진끼리 나눈다)과 그 화면 이름 */
const SELF_RULE = { chromium: ['MANUAL_REVIEW', '수동 검토'], firefox: ['OUT_OF_SCOPE', '권한 밖 조회'], webkit: ['INV_CASE_VOLUME', '조사 사건 대량 조회'] };

let status;
let engine;
/** @type {Record<'operator'|'commander', { context: import('@playwright/test').BrowserContext, page: import('@playwright/test').Page, errors: { text: string, url: string }[], me: Record<string, unknown> }>} */
const who = {};

const problemType = (body) => String(body?.type ?? '').split('/').filter(Boolean).pop() ?? '';
const tag = () => `${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`;
const list = (page) => page.locator('section[aria-labelledby="comp-list-h"]');
const detail = (page) => page.locator('section[aria-labelledby="comp-detail-h"]');
/** 상태 배지(글이 정확히 그 말인 span). 같은 글의 단추(노출 차단)와 가른다 */
const badge = (scope, text) => scope.locator('span', { hasText: new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) });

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

function track(page) {
  const errors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push({ text: msg.text(), url: msg.location()?.url ?? '' });
  });
  page.on('pageerror', (err) => errors.push({ text: `pageerror: ${err.message}`, url: '' }));
  return errors;
}

/** 재인증 대화상자가 인증 앱 코드 칸 경계(401)·같은 계정 30초 겹침(429)으로 한 번 더 할 때 브라우저가 남기는 자원 실패 보고. 시험 도구의 시간 맞춤 탓이라 뺀다 */
const REAUTH_RETRY = [
  { path: /\/v1\/ops\/auth\/reauthentications/, status: 401 },
  { path: /\/v1\/ops\/auth\/reauthentications/, status: 429 },
];

/** 콘솔 오류 0. 시험이 일부러 낸 실패 응답(경로·상태)이 남기는 'Failed to load resource' 보고만 뺀다 */
function expectNoConsoleErrors(errors, expected = []) {
  const known = (e) => e.text.startsWith('Failed to load resource') && expected.some((x) => x.path.test(e.url) && e.text.includes(`status of ${x.status}`));
  const unexpected = errors.filter((e) => !known(e)).map((e) => `${e.text} @ ${e.url}`);
  expect(unexpected, JSON.stringify(unexpected)).toEqual([]);
}

/** 무대 PostgreSQL의 그 DB에 슈퍼유저로 SQL을 보낸다(잡은 Docker 자리의 이 무대 컨테이너만) */
function psql(db, sql) {
  return execFileSync('docker', ['exec', status.postgres.containerId, 'psql', '-U', 'postgres', '-d', db, '-tAc', sql], { encoding: 'utf8' });
}
/** -tAc 결과에서 명령 태그(INSERT 0 1 등)를 뺀 줄 */
const lines = (out) => out.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== '' && !/^(INSERT|UPDATE|DELETE) \d/.test(l));
const sqlText = (v) => `'${String(v).replaceAll("'", "''")}'`;

async function signedIn(browser, key) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = track(page);
  const me = await signIn(page, status.accounts[key], status.previewUrl);
  if (engine === 'chromium') await installPasskey(page, status.accounts[key]);
  return { context, page, errors, me };
}

test.beforeAll(async ({ browser }) => {
  status = await stageStatus();
  engine = browser.browserType().name();
  mkdirSync(SHOT_DIR, { recursive: true });
  const [operator, commander] = await Promise.all([signedIn(browser, 'operator'), signedIn(browser, 'commander')]);
  who.operator = operator;
  who.commander = commander;
});

test.afterAll(async () => {
  await who.operator?.context.close();
  await who.commander?.context.close();
});

async function openRequests(page) {
  const notices = page.waitForResponse((r) => r.url().includes('/v1/ops/compliance/notices') && r.request().method() === 'GET', { timeout: API_TIMEOUT });
  const requests = page.waitForResponse((r) => r.url().includes('/v1/ops/compliance/data-requests') && r.request().method() === 'GET', { timeout: API_TIMEOUT });
  await page.goto(`${status.previewUrl}/compliance?tab=requests`);
  expect((await notices).status()).toBe(200);
  expect((await requests).status()).toBe(200);
}

async function openItem(page, agency) {
  await openRequests(page);
  const row = list(page).getByRole('button').filter({ hasText: agency });
  await expect(row).toHaveCount(1, { timeout: API_TIMEOUT });
  await row.click();
  await expect(detail(page)).toContainText(agency, { timeout: API_TIMEOUT });
}

// ---------- 통보 차단·철회(core-svc까지) ----------

/** core 후기 한 건(VISIBLE)과 그 후기를 가리키는 통보(operator 실제 REST) */
async function makeNotice(label) {
  const t = tag();
  const reviewId = randomUUID();
  psql(
    'core',
    `insert into review (id, event_id, account_id, basis_order_id, rating, body, status, content_fingerprint, author_display, edited, created_at, updated_at)
     values ('${reviewId}', '${randomUUID()}', '${randomUUID()}', '${randomUUID()}', 2, ${sqlText(`F-03-7-close ${label} ${t} 통보 대상 후기`)}, 'VISIBLE', '${randomBytes(32).toString('hex')}', '***', false, now(), now())`,
  );
  expect(coreReview(reviewId, randomUUID()).status, 'core 후기 픽스처가 들어가지 않았다').toBe('VISIBLE');
  const agency = `F-03-7-close ${label} ${t} 신고기관`;
  const created = await api(who.operator.page, 'POST', '/v1/ops/compliance/notices', {
    requester: 'AGENCY',
    agencyName: agency,
    receivedAt: new Date().toISOString(),
    deadline: 'H24',
    reviewIds: [reviewId],
    summary: `F-03-7-close ${label} ${t} 통보 요약`,
  }, { 'Idempotency-Key': randomUUID() });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  return { noticeId: created.body.noticeId, reviewId, agency };
}

/** core DB의 후기 상태와 그 통보의 가림 기록(takedown_action) */
function coreReview(reviewId, noticeId) {
  const reviewStatus = lines(psql('core', `select status from review where id = '${reviewId}'`))[0] ?? '';
  const actions = lines(psql('core', `select reason || '|' || (restored_at is not null)::text from takedown_action where notice_id = '${noticeId}' and review_id = '${reviewId}' order by hidden_at`)).map((l) => {
    const [reason, restored] = l.split('|');
    return { reason, restored: restored === 'true' };
  });
  return { status: reviewStatus, actions };
}

test.describe.serial('F-03-7-close C-T22 통보 노출 차단 → 철회 복원(실제 ops-svc·core-svc)', () => {
  /** T2-8이 만든 통보(T2-9가 같은 통보를 철회한다) */
  let notice;

  test('F-03-7 T2-8 FR-033·C-T22 ① 통보 노출 차단: 200, 배지 노출 차단, 통보 TAKEN_DOWN, core 후기 HIDDEN과 NOTICE 가림 기록, 503 글 없음', async () => {
    expect((await stageStatus()).core, CORE_REQUIRED).toEqual({ enabled: true, ready: true });
    const { page, errors } = who.operator;
    errors.splice(0);
    notice = await makeNotice('T2-8');

    await openItem(page, notice.agency);
    const d = detail(page);
    await expect(d).toContainText(notice.reviewId);
    await expect(badge(d, '처리 중')).toBeVisible();
    await d.getByLabel('집행 사유(노출 차단·철회 복원에 필요)', { exact: true }).fill(`F-03-7-close T2-8 통보에 따른 노출 차단 ${notice.noticeId.slice(0, 8)}`);
    const takedown = page.waitForResponse((r) => r.url().endsWith(`/v1/ops/compliance/notices/${notice.noticeId}/takedown`) && r.request().method() === 'POST', { timeout: API_TIMEOUT });
    await d.getByRole('button', { name: '노출 차단', exact: true }).click();
    const res = await takedown;
    expect(res.status(), await res.text()).toBe(200);

    await expect(badge(d, '노출 차단')).toBeVisible({ timeout: API_TIMEOUT });
    await expect(badge(d, '처리 중')).toHaveCount(0);
    // core 통보 경로 503(compliance-core-unavailable)이면 화면이 문제 글(role=alert, '…(503)…')을 띄운다. 아무 문제 글도 없어야 한다
    await expect(page.getByRole('alert')).toHaveCount(0);

    const again = await api(page, 'GET', `/v1/ops/compliance/notices/${notice.noticeId}`);
    expect([again.status, again.body?.status], JSON.stringify(again.body)).toEqual([200, 'TAKEN_DOWN']);
    await expect.poll(() => coreReview(notice.reviewId, notice.noticeId), { timeout: 15_000 }).toEqual({ status: 'HIDDEN', actions: [{ reason: 'NOTICE', restored: false }] });

    expectNoConsoleErrors(errors);
    // 갈무리는 오류를 센 뒤에 찍는다(Firefox·WebKit 갈무리가 넣는 style 요소가 CSP 보고를 남길 수 있다)
    await page.screenshot({ path: `${SHOT_DIR}scr032-compliance-takedown-${engine}.png`, fullPage: true });
  });

  test('F-03-7 T2-9 FR-033·C-T22 ② 통보 철회로 복원: 200, 배지 철회, 통보 WITHDRAWN, core 후기 VISIBLE과 가림 기록 restored_at', async () => {
    expect((await stageStatus()).core, CORE_REQUIRED).toEqual({ enabled: true, ready: true });
    expect(notice, 'T2-8이 만든 통보가 없다').toEqual({ noticeId: expect.any(String), reviewId: expect.any(String), agency: expect.any(String) });
    const { page, errors } = who.operator;
    errors.splice(0);

    await openItem(page, notice.agency);
    const d = detail(page);
    await expect(badge(d, '노출 차단')).toBeVisible();
    await d.getByLabel('집행 사유(노출 차단·철회 복원에 필요)', { exact: true }).fill(`F-03-7-close T2-9 기관이 통보를 정식 철회함 ${notice.noticeId.slice(0, 8)}`);
    const withdrawal = page.waitForResponse((r) => r.url().endsWith(`/v1/ops/compliance/notices/${notice.noticeId}/withdrawal`) && r.request().method() === 'POST', { timeout: API_TIMEOUT });
    await d.getByRole('button', { name: '통보 철회로 복원하기', exact: true }).click();
    const res = await withdrawal;
    expect(res.status(), await res.text()).toBe(200);

    await expect(badge(d, '철회')).toBeVisible({ timeout: API_TIMEOUT });
    await expect(badge(d, '노출 차단')).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveCount(0);

    const again = await api(page, 'GET', `/v1/ops/compliance/notices/${notice.noticeId}`);
    expect([again.status, again.body?.status], JSON.stringify(again.body)).toEqual([200, 'WITHDRAWN']);
    await expect.poll(() => coreReview(notice.reviewId, notice.noticeId), { timeout: 15_000 }).toEqual({ status: 'VISIBLE', actions: [{ reason: 'NOTICE', restored: true }] });

    expectNoConsoleErrors(errors);
    await page.screenshot({ path: `${SHOT_DIR}scr032-compliance-withdrawn-${engine}.png`, fullPage: true });
  });
});

// ---------- 자료 추출 요청·승인(AUTHORITY_DATA 재인증, 패스키) ----------

/** 그 계정이 실제 REST로 자료 요청서를 등록한다(점검표 넷 참, 신고기관 자료라 법원 허가서 없음). 항목 둘 가운데 하나만 추출을 요청한다 */
async function makeDataRequest(page, label) {
  const t = tag();
  const agency = `F-03-7-close ${label} ${t} 수사기관`;
  const now = Date.now();
  const created = await api(page, 'POST', '/v1/ops/compliance/data-requests', {
    requester: 'POLICE',
    agencyName: agency,
    kind: 'REPORT',
    receivedAt: new Date(now).toISOString(),
    dueAt: new Date(now + 48 * 60 * 60_000).toISOString(),
    legalBasis: '공연법 제4조의3',
    purpose: `F-03-7-close ${label} ${t} 부정 예매 조사`,
    subjects: [{ kind: 'ACCOUNT_ID', value: `fan-${t}` }],
    dataItems: ['BOOKINGS', 'ACCESS_LOGS'],
    checklist: { legalBasisChecked: true, purposeChecked: true, scopeChecked: true, dueChecked: true, courtWarrantAttached: false },
  }, { 'Idempotency-Key': randomUUID() });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  return { requestId: created.body.requestId, agency };
}

/**
 * 상세에서 항목 하나(예매 내역)만 고르고 사유를 적어 [추출 요청] → AUTHORITY_DATA 재인증(비밀번호·TOTP·패스키).
 * 그동안 나간 관제 요청 가운데 X-Reauth-Token 머리가 실린 것의 목록과 추출 요청 응답을 돌려준다
 */
async function requestExtraction(page, account, request, reason) {
  const d = detail(page);
  await expect(badge(d, '접수')).toBeVisible();
  const items = d.locator('fieldset[aria-label="추출할 자료 항목"]');
  await items.getByRole('checkbox', { name: '예매 내역', exact: true }).check();
  await expect(items.getByRole('checkbox', { name: '통신 접속기록', exact: true })).not.toBeChecked();
  await d.getByLabel('이 범위가 꼭 필요한 이유(사유)', { exact: true }).fill(reason);
  const sent = [];
  const onRequest = (r) => {
    if (r.url().includes('/v1/ops/')) sent.push(r);
  };
  page.on('request', onRequest);
  try {
    const extracted = page.waitForResponse((r) => r.url().endsWith(`/v1/ops/compliance/data-requests/${request.requestId}/extraction-requests`) && r.request().method() === 'POST', { timeout: REAUTH_TIMEOUT });
    await d.getByRole('button', { name: '추출 요청', exact: true }).click();
    await expect(reauthDialog(page)).toContainText('수사기관 자료 재인증');
    await reauthenticate(page, account);
    const res = await extracted;
    const withToken = [];
    for (const r of sent) {
      const headers = await r.allHeaders();
      if (headers['x-reauth-token']) withToken.push(`${r.method()} ${new URL(r.url()).pathname}`);
    }
    return { res, withToken };
  } finally {
    page.off('request', onRequest);
  }
}

test.describe.serial('F-03-7-close C-T59 ⑤ 자료 추출 요청 → 요청자가 아닌 commander 승인', () => {
  /** T2-10이 만든 요청(T2-11이 같은 요청을 승인한다) */
  let request;

  test('F-03-7 T2-10 C-T59 ⑤ operator 추출 요청(AUTHORITY_DATA 재인증): 202, 토큰은 그 요청 하나에만, 승인 대기와 남은 시간, 서버 PENDING_APPROVAL·operator·고른 항목, 행 수 0을 그리지 않음', async ({ browserName }) => {
    // skip-until: 2027-06-30 Firefox·WebKit에는 Playwright CDP WebAuthn 가상 인증기가 없다(패스키 재인증) F-03-7-close
    test.skip(browserName !== 'chromium', CHROMIUM_ONLY);
    const { page, errors } = who.operator;
    errors.splice(0);
    request = await makeDataRequest(page, 'T2-10');
    await openItem(page, request.agency);
    const reason = `F-03-7-close T2-10 예매 내역만 필요 ${request.requestId.slice(0, 8)}`;
    const { res, withToken } = await requestExtraction(page, status.accounts.operator, request, reason);
    expect(res.status(), await res.text()).toBe(202);
    // 재인증 토큰은 추출 요청 하나의 머리에만 실린다(ASVS v5.0.0-3.3.4)
    expect(withToken).toEqual([`POST /v1/ops/compliance/data-requests/${request.requestId}/extraction-requests`]);

    const d = detail(page);
    await expect(badge(d, '승인 대기')).toBeVisible({ timeout: API_TIMEOUT });
    await expect(d.getByRole('status').filter({ hasText: '승인 대기' })).toContainText(/승인 대기 남은 시간 \d+시간 \d+분/);
    // operator는 승인하지 못한다(승인은 commander)
    await expect(d.getByRole('button', { name: '승인', exact: true })).toBeDisabled();

    const got = await api(page, 'GET', `/v1/ops/compliance/data-requests/${request.requestId}`);
    expect(got.status, JSON.stringify(got.body)).toBe(200);
    expect(got.body.status).toBe('PENDING_APPROVAL');
    expect(got.body.extraction).toMatchObject({ dataItems: ['BOOKINGS'], requesterRole: 'operator', reason });
    expect(Date.parse(got.body.extraction.approvalExpiresAt)).toBeGreaterThan(Date.now());
    // 행 수 원천이 없다: 값을 지어내지 않고 rowCounts를 빼며, 화면은 행 수를 0으로 그리지 않는다
    expect(Object.hasOwn(got.body.extraction, 'rowCounts'), JSON.stringify(got.body.extraction)).toBe(false);
    const now = d.getByText(/^지금 요청:/);
    await expect(now).toBeVisible();
    await expect(now).not.toHaveText(/행 수[^,]*\b0\b/);

    expectNoConsoleErrors(errors, REAUTH_RETRY);
    await page.screenshot({ path: `${SHOT_DIR}scr032-compliance-extraction-chromium.png`, fullPage: true });
  });

  test('F-03-7 T2-11 C-T59 ⑤ commander 승인(AUTHORITY_DATA 재인증): 200, 배지 승인됨, 서버 APPROVED와 commander 승인 한 줄, 제출 기록은 까닭과 함께 막힘', async ({ browserName }) => {
    // skip-until: 2027-06-30 Firefox·WebKit에는 Playwright CDP WebAuthn 가상 인증기가 없다(패스키 재인증) F-03-7-close
    test.skip(browserName !== 'chromium', CHROMIUM_ONLY);
    expect(request, 'T2-10이 만든 요청이 없다').toEqual({ requestId: expect.any(String), agency: expect.any(String) });
    const { page, errors } = who.commander;
    errors.splice(0);
    await openItem(page, request.agency);
    const d = detail(page);
    await expect(badge(d, '승인 대기')).toBeVisible();

    const sent = [];
    const onRequest = (r) => {
      if (r.url().includes('/v1/ops/')) sent.push(r);
    };
    page.on('request', onRequest);
    let res;
    try {
      const approved = page.waitForResponse((r) => r.url().endsWith(`/v1/ops/compliance/data-requests/${request.requestId}/approvals`) && r.request().method() === 'POST', { timeout: REAUTH_TIMEOUT });
      await d.getByRole('button', { name: '승인', exact: true }).click();
      await expect(reauthDialog(page)).toContainText('수사기관 자료 재인증');
      await reauthenticate(page, status.accounts.commander);
      res = await approved;
    } finally {
      page.off('request', onRequest);
    }
    expect(res.status(), await res.text()).toBe(200);
    const withToken = [];
    for (const r of sent) if ((await r.allHeaders())['x-reauth-token']) withToken.push(`${r.method()} ${new URL(r.url()).pathname}`);
    expect(withToken).toEqual([`POST /v1/ops/compliance/data-requests/${request.requestId}/approvals`]);

    await expect(badge(d, '승인됨')).toBeVisible({ timeout: API_TIMEOUT });
    const got = await api(page, 'GET', `/v1/ops/compliance/data-requests/${request.requestId}`);
    expect(got.status, JSON.stringify(got.body)).toBe(200);
    // 추출 원천이 없어 EXTRACTED로 가지 않고 APPROVED에 머문다(계획 '감독에게' 3, 남은 몫 §10)
    expect(got.body.status).toBe('APPROVED');
    expect(got.body.decisions.map((x) => [x.decision, x.deciderRole])).toEqual([['APPROVED', 'commander']]);

    const submit = d.getByRole('button', { name: '제출 기록', exact: true });
    await expect(submit).toBeDisabled();
    await expect(submit).toHaveAttribute('title', SUBMIT_BLOCKED);

    expectNoConsoleErrors(errors, REAUTH_RETRY);
  });
});

test('F-03-7 T2-12 C-T59 ② 요청자 본인 승인 막힘 글: 서버 403 data-request-self-approval, 화면은 "요청한 분은 승인할 수 없습니다"이고 서버 원문 없음, 승인 대기 그대로', async ({ browserName }) => {
  // skip-until: 2027-06-30 Firefox·WebKit에는 Playwright CDP WebAuthn 가상 인증기가 없다(패스키 재인증) F-03-7-close
  test.skip(browserName !== 'chromium', CHROMIUM_ONLY);
  const { page, errors } = who.commander;
  errors.splice(0);
  // commander가 직접 요청서를 등록하고 추출까지 요청한다(요청자 = 이 commander)
  const request = await makeDataRequest(page, 'T2-12');
  await openItem(page, request.agency);
  const { res: extracted } = await requestExtraction(page, status.accounts.commander, request, `F-03-7-close T2-12 본인 요청 ${request.requestId.slice(0, 8)}`);
  expect(extracted.status(), await extracted.text()).toBe(202);
  const d = detail(page);
  await expect(badge(d, '승인 대기')).toBeVisible({ timeout: API_TIMEOUT });

  // 같은 계정으로 [승인]: 화면은 미리 막지 못한다(상세에 본인 여부 칸이 없다, 계획 '감독에게' 4). 서버가 막고 화면이 그 까닭을 우리 글로 보인다
  const approval = page.waitForResponse((r) => r.url().endsWith(`/v1/ops/compliance/data-requests/${request.requestId}/approvals`) && r.request().method() === 'POST', { timeout: REAUTH_TIMEOUT });
  await d.getByRole('button', { name: '승인', exact: true }).click();
  await reauthenticate(page, status.accounts.commander);
  const res = await approval;
  const problem = await res.json();
  expect([res.status(), problemType(problem)], JSON.stringify(problem)).toEqual([403, 'data-request-self-approval']);

  const alert = page.getByRole('alert');
  await expect(alert).toContainText(SELF_APPROVAL_TEXT, { timeout: API_TIMEOUT });
  // 서버 title(openapi 등록 글)·detail은 화면에 그대로 싣지 않는다
  expect(typeof problem.title, JSON.stringify(problem)).toBe('string');
  const serverTexts = [problem.title, problem.detail].filter((x) => typeof x === 'string' && x !== '');
  for (const s of serverTexts) await expect(page.locator('main')).not.toContainText(s);
  await expect(badge(d, '승인 대기')).toBeVisible();
  await expect(badge(d, '승인됨')).toHaveCount(0);

  const got = await api(page, 'GET', `/v1/ops/compliance/data-requests/${request.requestId}`);
  expect([got.status, got.body?.status, got.body?.decisions], JSON.stringify(got.body)).toEqual([200, 'PENDING_APPROVAL', []]);

  expectNoConsoleErrors(errors, [...REAUTH_RETRY, { path: new RegExp(`/v1/ops/compliance/data-requests/${request.requestId}/approvals$`), status: 403 }]);
  await page.screenshot({ path: `${SHOT_DIR}scr032-compliance-self-approval-chromium.png`, fullPage: true });
});

// ---------- 접속기록 본인 이상 건(운영 설정) ----------

const kstPeriod = () => {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit' }).formatToParts(new Date());
  const get = (type) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}`;
};

const monthBounds = (period) => {
  const [year, month] = period.split('-').map(Number);
  const offset = 9 * 60 * 60_000;
  return {
    from: new Date(Date.UTC(year, month - 1, 1) - offset).toISOString(),
    to: new Date().toISOString(),
    due: new Date(Date.UTC(year, month, 1) - offset - 1_000).toISOString(),
  };
};

/** 이번 달 점검(없으면 만든다)에 commander 본인이 대상인 이상 건 하나와 남이 대상인 이상 건 하나(양성 대조)를 넣는다 */
function makeSelfFinding() {
  const commanderId = status.accounts.commander.id;
  const [rule, ruleLabel] = SELF_RULE[engine];
  const period = kstPeriod();
  const bounds = monthBounds(period);
  const reviewId = lines(psql(
    'ops',
    `insert into access_review (id, period, window_from, window_to, reviewer, due_at, version, created_at, updated_at)
     values ('${randomUUID()}', ${sqlText(period)}, ${sqlText(bounds.from)}, ${sqlText(bounds.to)}, '${commanderId}', ${sqlText(bounds.due)}, 1, now(), now())
     on conflict (period) do update set updated_at = access_review.updated_at
     returning id`,
  )).find((l) => /^[0-9a-f-]{36}$/.test(l));
  expect(reviewId).toMatch(/^[0-9a-f-]{36}$/);
  const insertFinding = (subject) =>
    lines(psql(
      'ops',
      `insert into access_finding (id, review_id, rule, subject_account_id, detected_at, version, created_at, updated_at)
       values ('${randomUUID()}', '${reviewId}', '${rule}', '${subject}', now(), 1, now(), now())
       on conflict (review_id, rule, subject_account_id) do update set updated_at = access_finding.updated_at
       returning id`,
    )).find((l) => /^[0-9a-f-]{36}$/.test(l));
  const selfFindingId = insertFinding(commanderId);
  const otherSubject = randomUUID();
  const otherFindingId = insertFinding(otherSubject);
  expect([selfFindingId, otherFindingId].every((id) => /^[0-9a-f-]{36}$/.test(id ?? ''))).toBe(true);
  return { period, commanderId, ruleLabel, selfFindingId, otherSubject };
}

function findingRow(findingId) {
  const [row] = lines(psql('ops', `select (closed_at is not null)::text || '|' || self_review_demo::text from access_finding where id = '${findingId}'`));
  const [closed, demo] = (row ?? '').split('|');
  return { closed: closed === 'true', selfReviewDemo: demo === 'true' };
}

test('F-03-7 T2-13 C-T60·C-T24 본인 이상 건 종결 막힘(운영 설정): 본인 배지와 이유 글, 종결 단추 막힘·요청 0, 직접 보내면 403 access-finding-self-resolution, 자기 점검(시연) 없음', async () => {
  const { page, errors, me } = who.commander;
  errors.splice(0);
  // 화면은 세션의 관리 계정 ID와 이상 건 대상을 견준다. 무대 계정 ID가 세션 ID와 같아야 '본인' 판정이 이 픽스처를 가리킨다
  expect(me.adminAccountId, JSON.stringify(me)).toBe(status.accounts.commander.id);
  const fx = makeSelfFinding();

  const resolutions = [];
  const onRequest = (r) => {
    if (r.url().includes('/resolution')) resolutions.push(`${r.method()} ${r.url()}`);
  };
  page.on('request', onRequest);
  let selfCard;
  try {
    const reviews = page.waitForResponse((r) => r.url().includes('/v1/ops/compliance/access-reviews') && r.request().method() === 'GET', { timeout: API_TIMEOUT });
    await page.goto(`${status.previewUrl}/compliance?tab=access-reviews`);
    expect((await reviews).status()).toBe(200);
    const reviewRow = list(page).getByRole('button').filter({ hasText: fx.period });
    await expect(reviewRow).toBeVisible({ timeout: API_TIMEOUT });
    await reviewRow.click();
    const d = detail(page);
    await expect(d).toContainText(`접속기록 정기 점검 ${fx.period}`);
    // 이상 건 카드는 역할 이름이 없어 기존 시험(audit-compliance T2-4)과 같은 카드 틀로 찾고, 대상 계정과 규칙 이름으로 좁힌다
    selfCard = d.locator('div.card-flat').filter({ hasText: fx.commanderId }).filter({ hasText: fx.ruleLabel });
    const otherCard = d.locator('div.card-flat').filter({ hasText: fx.otherSubject });
    await expect(selfCard).toHaveCount(1, { timeout: API_TIMEOUT });
    await expect(otherCard).toHaveCount(1);

    await expect(badge(selfCard, '본인')).toBeVisible();
    await expect(selfCard).toContainText(SELF_FINDING_TEXT);
    await expect(selfCard.getByRole('button', { name: '이상 건 종결', exact: true })).toBeDisabled();
    await expect(selfCard.getByLabel('확인한 사유(소명)', { exact: true })).toBeDisabled();
    // 양성 대조: 같은 점검의 남이 대상인 이상 건은 같은 commander가 종결할 수 있다(본인일 때만 막힌다)
    await expect(badge(otherCard, '본인')).toHaveCount(0);
    await expect(otherCard.getByRole('button', { name: '이상 건 종결', exact: true })).toBeEnabled();
    // 운영 설정이라 자기 점검(시연) 배지·단추·안내가 없다
    await expect(d.getByText('자기 점검(시연)')).toHaveCount(0);
  } finally {
    page.off('request', onRequest);
  }
  expect(resolutions, '막힌 단추로 종결 요청이 나갔다').toEqual([]);

  // 화면을 건너 직접 보내도 운영 ops-svc는 본인 종결을 막는다
  const direct = await api(page, 'POST', `/v1/ops/compliance/access-findings/${fx.selfFindingId}/resolution`, { reason: 'F-03-7-close T2-13 본인 종결 시도', action: 'NONE' });
  expect([direct.status, problemType(direct.body)], JSON.stringify(direct.body)).toEqual([403, 'access-finding-self-resolution']);
  expect(findingRow(fx.selfFindingId)).toEqual({ closed: false, selfReviewDemo: false });

  // 다시 읽어도 본인 건은 열린 채이고 자기 점검(시연)은 없다
  await page.reload();
  const reviewRow = list(page).getByRole('button').filter({ hasText: fx.period });
  await expect(reviewRow).toBeVisible({ timeout: API_TIMEOUT });
  await reviewRow.click();
  await expect(selfCard).toHaveCount(1, { timeout: API_TIMEOUT });
  await expect(badge(selfCard, '열림')).toBeVisible();
  await expect(detail(page).getByText('자기 점검(시연)')).toHaveCount(0);

  expectNoConsoleErrors(errors, [{ path: new RegExp(`/v1/ops/compliance/access-findings/${fx.selfFindingId}/resolution$`), status: 403 }]);
  await page.screenshot({ path: `${SHOT_DIR}scr032-access-self-${engine}.png`, fullPage: true });
});
