// F-03-7 T4 WebKit HTTPS 무대 확인(SCR-031·032, 실제 ops/identity).
// HTTP 무대에서는 콘솔 로그인 쿠키(`__Host-`·Secure)를 WebKit이 저장하지 못해 `/login`으로 돌아갔다.
// 이 대본은 stage.mjs를 HTTPS로 띄우고 ① 무대 자동 로그인(`/stage/login`)으로 들어가 `__Host-` 쿠키가
// 실제로 저장되는지, ② 실제 명령 원장·체크포인트가 `/audit`에, ③ 실제 통보·자료 요청이
// `/compliance?tab=requests`에 그려지는지, ④ 콘솔 오류가 0인지 본다. 패스키(CDP)는 WebKit 범위가 아니다.
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { stageStatus } from './stage-client.mjs';

const SHOT_DIR = fileURLToPath(new URL('../../../docs/review/browser-check/F-03-7/', import.meta.url));
const API_TIMEOUT = 30_000;

let status;
let context;
let page;
const errors = [];

const track = (target) => {
  target.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  target.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
};

const resetErrors = () => {
  errors.splice(0);
};

// WebKit은 React가 CSSOM으로 쓴 style-src-attr까지 위반으로 보고한다(스타일은 적용됨, Chromium·Firefox는 보고 0).
// 이 엔진 특유의 보고는 따로 세고, 그 밖의 콘솔 오류가 0인지 본다.
const WEBKIT_STYLE_CSP = "Refused to apply a stylesheet because its hash, its nonce, or 'unsafe-inline' does not appear in the style-src directive of the Content Security Policy.";

function expectNoUnexpectedErrors() {
  const known = errors.filter((e) => e === WEBKIT_STYLE_CSP);
  const unexpected = errors.filter((e) => e !== WEBKIT_STYLE_CSP);
  if (known.length > 0) {
    console.log(`[webkit] 알려진 CSP style-src-attr 보고 ${known.length}건(스타일은 적용됨, 엔진 특유)`);
    test.info().annotations.push({ type: 'webkit-csp', description: `style-src-attr 보고 ${known.length}건(적용됨)` });
  }
  expect(unexpected, JSON.stringify(unexpected)).toEqual([]);
}

async function api(path, method, body, headers = {}) {
  return page.evaluate(
    async ({ path, method, body, headers }) => {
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
    { path, method, body, headers },
  );
}

async function waitCommandState(commandId, states, timeoutMs) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const r = await api(`/v1/ops/commands/${commandId}`, 'GET');
    if (r.status === 200 && states.includes(r.body.state)) return r.body;
    if (Date.now() > until) throw new Error(`명령 ${commandId}가 ${states.join('·')}에 이르지 않았다: ${r.status} ${JSON.stringify(r.body)}`);
    await page.waitForTimeout(300);
  }
}

/** 실제 REST로 /audit·/compliance가 그릴 데이터를 만든다(서비스에 시험 분기를 넣지 않는다) */
async function makeAuditFixtures() {
  const tag = `webkit-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`;
  const commandReason = `F-03-7 T4 WebKit ${tag} 감사 원장 명령 1`;
  const command = await api('/v1/ops/commands', 'POST', {
    type: 'ADMISSION_TARGET',
    reason: commandReason,
    params: { eventId: randomUUID(), target: 3000 },
  }, { 'Idempotency-Key': randomUUID() });
  expect(command.status, JSON.stringify(command.body)).toBe(201);
  await waitCommandState(command.body.commandId, ['ACKED', 'FAILED'], 20_000);

  const checkpointReason = `F-03-7 T4 WebKit ${tag} 수동 체크포인트`;
  const checkpoint = await api('/v1/ops/audit-checkpoints', 'POST', { reason: checkpointReason });
  expect(checkpoint.status, JSON.stringify(checkpoint.body)).toBe(201);
  return { tag, commandReason, commandId: command.body.commandId, checkpointReason };
}

/** 실제 REST로 통보·자료 요청을 만든다(commander도 등록할 수 있다) */
async function makeComplianceFixtures() {
  const tag = `webkit2-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`;
  const now = new Date();
  const due = new Date(now.getTime() + 48 * 60 * 60_000);
  const noticeAgency = `F-03-7 ${tag} 신고기관`;
  const notice = await api('/v1/ops/compliance/notices', 'POST', {
    requester: 'POLICE',
    agencyName: noticeAgency,
    receivedAt: now.toISOString(),
    deadline: 'H24',
    reviewIds: [randomUUID()],
    summary: `F-03-7 T4 WebKit ${tag} 통보 요약`,
  }, { 'Idempotency-Key': randomUUID() });
  expect(notice.status, JSON.stringify(notice.body)).toBe(201);

  const requestAgency = `F-03-7 ${tag} 수사기관`;
  const request = await api('/v1/ops/compliance/data-requests', 'POST', {
    requester: 'AGENCY',
    agencyName: requestAgency,
    kind: 'REPORT',
    receivedAt: now.toISOString(),
    dueAt: due.toISOString(),
    legalBasis: '공연법 제4조의3',
    purpose: `F-03-7 T4 WebKit ${tag} 부정 예매 조사`,
    subjects: [{ kind: 'ACCOUNT_ID', value: `fan-${tag}` }],
    dataItems: ['BOOKINGS', 'ACCESS_LOGS'],
    checklist: { legalBasisChecked: true, purposeChecked: true, scopeChecked: true, dueChecked: true, courtWarrantAttached: false },
  }, { 'Idempotency-Key': randomUUID() });
  expect(request.status, JSON.stringify(request.body)).toBe(201);
  return { tag, noticeAgency, requestAgency };
}

test.beforeAll(async ({ browser }) => {
  status = await stageStatus();
  expect(status.https, '무대가 HTTPS 모드가 아니다(PEAKET_CONSOLE_COMMANDS_HTTPS=1)').toBe(true);
  expect(status.previewUrl.startsWith('https://localhost:')).toBe(true);
  context = await browser.newContext({ ignoreHTTPSErrors: true });
  page = await context.newPage();
  track(page);
});

test.afterAll(async () => {
  await context?.close();
});

test.describe.serial('F-03-7 T4 WebKit HTTPS 무대', () => {
  test('T4-1 /stage/login으로 __Host- 쿠키가 HTTPS에서 저장되고 /audit이 실제 데이터로 뜬다', async () => {
    resetErrors();
    await page.goto(`${status.stageUrl}/stage/login?account=commander&next=/audit`);
    await page.waitForURL(`${status.previewUrl}/audit`, { timeout: API_TIMEOUT });
    await expect(page.getByRole('heading', { name: '감사 로그·인시던트 리플레이' })).toBeVisible({ timeout: API_TIMEOUT });

    // WebKit의 cookie 저장소 조회는 SameSite를 'None'으로 보고한다(Playwright WebKit이 Set-Cookie 머리도 감춘다.
    // SameSite=Strict인 쿠키도 'None'으로 나오는 것을 별도 확인). 여기서는 __Host- 규칙과 저장·전송 여부를 본다.
    const cookies = await context.cookies(status.previewUrl);
    const shown = cookies.map((c) => ({ name: c.name, domain: c.domain, path: c.path, secure: c.secure, httpOnly: c.httpOnly, sameSite: c.sameSite }));
    const at = cookies.find((c) => c.name === '__Host-peaket_ops_at');
    const rt = cookies.find((c) => c.name === '__Host-peaket_ops_rt');
    expect(at, `로그인 쿠키가 없다: ${JSON.stringify(shown)}`).toBeTruthy();
    expect(rt, `갱신 쿠키가 없다: ${JSON.stringify(shown)}`).toBeTruthy();
    for (const c of [at, rt]) {
      expect(c.secure, `${c.name}가 Secure가 아니다`).toBe(true);
      expect(c.path, `${c.name} Path`).toBe('/');
      expect(c.httpOnly, `${c.name}가 HttpOnly가 아니다`).toBe(true);
      expect(c.domain.replace(/^\./, ''), `${c.name} Domain`).toBe('localhost');
    }

    const fixtures = await makeAuditFixtures();

    const commands = page.waitForResponse((r) => r.url().includes('/v1/ops/commands?') && r.request().method() === 'GET' && r.status() === 200, { timeout: API_TIMEOUT });
    const checkpoints = page.waitForResponse((r) => r.url().includes('/v1/ops/audit-checkpoints') && r.request().method() === 'GET' && r.status() === 200, { timeout: API_TIMEOUT });
    await page.goto(`${status.previewUrl}/audit`);
    await Promise.all([commands, checkpoints]);

    const row = page.locator('section[aria-labelledby="audit-list-h"]').getByRole('row').filter({ hasText: fixtures.commandReason });
    await expect(row).toBeVisible({ timeout: API_TIMEOUT });
    await row.getByRole('button').click();

    const detail = page.locator('section[aria-labelledby="audit-detail-h"]');
    await expect(detail.getByRole('heading', { name: '동시 입장 목표', exact: true })).toBeVisible({ timeout: API_TIMEOUT });
    await expect(detail).toContainText(fixtures.commandReason);
    await expect(detail).toContainText('3,000명');
    await expect(detail.locator('.badge').filter({ hasText: '적용 확인' })).toHaveCount(1);

    // 실제 체크포인트가 있고, 서명·게시 전이라 '게시 대기'다(빈 상태 문구가 아니다).
    await expect(page.getByText('공개 체크포인트가 아직 없습니다')).toHaveCount(0);
    await expect(page.getByRole('status').filter({ hasText: '게시 대기' })).toContainText('서명과 게시를 기다리고 있습니다');
    const replay = page.locator('section[aria-labelledby="replay-h"]');
    await expect(replay).toContainText('인시던트 리플레이');
    await expect(replay).toContainText('체크포인트');
    await expect(replay.getByText('0개 사건', { exact: true })).toHaveCount(0);

    // 알려진 CSP 보고가 실제 차단은 아님을 확인한다: style 속성이 붙은 요소의 선언이 살아 있어야 한다.
    const blockedInline = await page.evaluate(
      () => [...document.querySelectorAll('[style]')].filter((e) => (e.getAttribute('style') ?? '').trim() !== '' && e.style.length === 0).length,
    );
    expect(blockedInline, 'WebKit이 style 속성을 실제로 막았다').toBe(0);

    await page.screenshot({ path: `${SHOT_DIR}scr031-audit-webkit-https.png`, fullPage: true });
    expectNoUnexpectedErrors();
  });

  test('T4-2 /compliance?tab=requests가 실제 통보·자료 요청으로 뜬다', async () => {
    resetErrors();
    const fixtures = await makeComplianceFixtures();

    const notices = page.waitForResponse((r) => r.url().includes('/v1/ops/compliance/notices') && r.request().method() === 'GET' && r.status() === 200, { timeout: API_TIMEOUT });
    const requests = page.waitForResponse((r) => r.url().includes('/v1/ops/compliance/data-requests') && r.request().method() === 'GET' && r.status() === 200, { timeout: API_TIMEOUT });
    await page.goto(`${status.previewUrl}/compliance?tab=requests`);
    await Promise.all([notices, requests]);

    const list = page.locator('section[aria-labelledby="comp-list-h"]');
    const detail = page.locator('section[aria-labelledby="comp-detail-h"]');
    await expect(list.getByRole('button').filter({ hasText: fixtures.noticeAgency })).toBeVisible({ timeout: API_TIMEOUT });
    await expect(list.getByRole('button').filter({ hasText: fixtures.requestAgency })).toBeVisible();

    await list.getByRole('button').filter({ hasText: fixtures.noticeAgency }).click();
    await expect(detail).toContainText(fixtures.noticeAgency);
    await expect(detail).toContainText(`F-03-7 T4 WebKit ${fixtures.tag} 통보 요약`);
    await expect(detail).toContainText('대상 게시물');

    await list.getByRole('button').filter({ hasText: fixtures.requestAgency }).click();
    await expect(detail).toContainText(fixtures.requestAgency);
    await expect(detail).toContainText('공연법 제4조의3');
    await expect(detail).toContainText(`F-03-7 T4 WebKit ${fixtures.tag} 부정 예매 조사`);
    await expect(detail).toContainText('최소 범위 추출');

    await page.screenshot({ path: `${SHOT_DIR}scr032-compliance-requests-webkit-https.png`, fullPage: true });
    expectNoUnexpectedErrors();
  });
});
