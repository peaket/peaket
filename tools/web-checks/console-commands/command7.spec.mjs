// F-03-7-close T2-14: 명령 7(대기실 공지) dry-run을 실제 무대에서 본다(OPS-390, 계획 docs/review/plans/F-03-7-close.md §4.4·§4.5·§5).
// 정본: docs/features/control-tower.md §3 명령 7(operator, 1인 승인, 법무·운영 승인을 미리 마친 문구 템플릿으로 한정), §4(dry-run), POL-021,
// openapi createOpsCommandDryRun(200 CommandDryRun: version 1, approvalMode, 422 invalid-command)·createOpsNoticeTemplate(201, Idempotency-Key)·
// listOpsNoticeTemplates(status=APPROVED)·createOpsNoticeTemplateApproval, d5 SCR-030 '그 밖의 명령'·SCR-068 템플릿 승인.
// 접수·받는 쪽 적용 확인·대기열 공지 값은 F-03-5-close T17 ②(notices-actual.spec.mjs)가 같은 무대에서 본다. 이 시험은 그 시험이 보지 않는 미리보기만 본다.
// 픽스처: 템플릿은 operator 실제 REST로 만들고, commander가 공지 관리 화면(SCR-068)에서 재인증(act APPROVAL, 패스키)해 승인한다(시험 파일끼리 가져오지 않는다).
// 엔진: 템플릿 승인에 패스키 가상 인증기(CDP)가 필요해 Chromium만. 무대는 console-close 설정이 띄운다(core 켬, 이 시험은 core를 쓰지 않는다).
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { installPasskey, signIn } from './accounts.mjs';
import { stageStatus } from './stage-client.mjs';
import { catalog, commandList, reauthenticate } from './ui.mjs';

const SHOT_DIR = fileURLToPath(new URL('../../../docs/review/browser-check/F-03-7/', import.meta.url));
const API_TIMEOUT = 30_000;
const REAUTH_TIMEOUT = 150_000;
const LANGS = ['ko', 'en', 'ja', 'zh'];

// skip-until: 2027-06-30 Firefox·WebKit에는 Playwright CDP WebAuthn 가상 인증기가 없어 템플릿 승인(패스키 재인증)을 만들 수 없다 F-03-7-close
test.skip(({ browserName }) => browserName !== 'chromium', '패스키 가상 인증기(CDP WebAuthn)는 Chromium만');

let status;
const who = {};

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

/** 재인증 대화상자가 인증 앱 코드 칸 경계(401)·같은 계정 30초 겹침(429)으로 한 번 더 할 때의 자원 실패 보고만 뺀다(시험 도구의 시간 맞춤 탓) */
function expectNoConsoleErrors(errors, allowReauthRetry = false) {
  const retry = (e) => allowReauthRetry && e.text.startsWith('Failed to load resource') && /\/v1\/ops\/auth\/reauthentications/.test(e.url) && /status of (401|429)/.test(e.text);
  const unexpected = errors.filter((e) => !retry(e)).map((e) => `${e.text} @ ${e.url}`);
  expect(unexpected, JSON.stringify(unexpected)).toEqual([]);
}

test.beforeAll(async ({ browser }) => {
  status = await stageStatus();
  mkdirSync(SHOT_DIR, { recursive: true });
  const open = async (key) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors = track(page);
    await signIn(page, status.accounts[key], status.previewUrl);
    await installPasskey(page, status.accounts[key]);
    return { context, page, errors };
  };
  const [operator, commander] = await Promise.all([open('operator'), open('commander')]);
  who.operator = operator;
  who.commander = commander;
});

test.afterAll(async () => {
  await who.operator?.context.close();
  await who.commander?.context.close();
});

/** operator가 REST로 템플릿을 만들고 commander가 SCR-068에서 패스키 재인증으로 승인한다. 승인 목록에 오른 것까지 본다 */
async function approvedTemplate() {
  const templateId = `t2-14-${randomUUID().slice(0, 8)}`;
  const texts = {
    ko: `대기 인원이 많아 입장이 늦어지고 있습니다 ${templateId}`,
    en: 'Entry is delayed due to heavy traffic',
    ja: '混雑のため入場が遅れています',
    zh: '由于访问量大，入场延迟',
  };
  expect(Object.keys(texts)).toEqual(LANGS);
  const created = await api(who.operator.page, 'POST', '/v1/ops/notice-templates', { templateId, title: `T2-14 입장 지연 ${templateId}`, texts }, { 'Idempotency-Key': randomUUID() });
  expect(created.status, JSON.stringify(created.body)).toBe(201);

  const page = who.commander.page;
  await page.goto(`${status.previewUrl}/notices?tab=templates`);
  await expect(page.getByRole('heading', { name: '공지 관리' })).toBeVisible({ timeout: API_TIMEOUT });
  const row = page.getByRole('row').filter({ hasText: templateId });
  await expect(row).toContainText('검토 중', { timeout: API_TIMEOUT });
  const approval = page.waitForResponse((r) => r.url().endsWith(`/v1/ops/notice-templates/${templateId}/approvals`) && r.request().method() === 'POST', { timeout: REAUTH_TIMEOUT });
  await row.getByRole('button', { name: '승인', exact: true }).click();
  await reauthenticate(page, status.accounts.commander);
  const approvalRes = await approval;
  expect(approvalRes.status(), await approvalRes.text()).toBe(200);
  await expect(row).toContainText('승인됨');

  const approved = await api(who.operator.page, 'GET', '/v1/ops/notice-templates?status=APPROVED&limit=100');
  expect(approved.status, JSON.stringify(approved.body)).toBe(200);
  expect(approved.body.items.map((t) => t.templateId)).toContain(templateId);
  return { templateId, texts };
}

test('F-03-7 T2-14 FR-030·POL-021 명령 7 dry-run: 승인 템플릿을 고르면 POST /v1/ops/command-dry-runs가 200이고 1인 실행 미리보기가 그 자리에 보이며 422 글·명령 접수가 없다', async () => {
  // 로그인 화면을 거친 beforeAll의 보고(세션 없음 401 등)는 이 시험의 몫이 아니다
  who.commander.errors.splice(0);
  const t = await approvedTemplate();
  const { page, errors } = who.operator;
  errors.splice(0);
  const eventId = randomUUID();
  const reason = `F-03-7-close T2-14 대기실 공지 미리보기 ${t.templateId}`;

  // dry-run은 저장하지 않는다: 이 화면에서 명령 접수(POST /v1/ops/commands)가 나가면 안 된다
  const commandPosts = [];
  const onRequest = (r) => {
    if (r.method() === 'POST' && new URL(r.url()).pathname === '/v1/ops/commands') commandPosts.push(r.url());
  };
  page.on('request', onRequest);
  try {
    // 승인 템플릿 목록은 화면이 열릴 때 한 번 읽는다. 승인 뒤에 연다
    await page.goto(`${status.previewUrl}/commands?event=${eventId}`);
    await expect(catalog(page)).toBeVisible({ timeout: API_TIMEOUT });
    await expect(commandList(page)).toBeVisible();
    const more = page.locator('section[aria-labelledby="more-h"]');
    // <label><span>명령</span><select>…</select></label> 꼴이라 접근성 이름(정확히 '명령')으로 찾는다(T17 ②와 같은 선택자)
    await more.getByRole('combobox', { name: '명령', exact: true }).selectOption('LOBBY_BANNER');
    await more.getByLabel(/^회차/).fill(eventId);
    await more.getByLabel('실행 사유(필수)').fill(reason);

    const dryRun = page.waitForResponse(
      (r) => r.url().endsWith('/v1/ops/command-dry-runs') && r.request().method() === 'POST' && (r.request().postData() ?? '').includes(t.templateId),
      { timeout: 60_000 },
    );
    await more.getByLabel('승인된 문구 템플릿 ID').selectOption(t.templateId);
    const res = await dryRun;
    const body = await res.json();
    expect(res.status(), JSON.stringify(body)).toBe(200);
    // 보낸 본문은 명령 접수와 같은 꼴이다(유형 LOBBY_BANNER, 회차·승인 템플릿)
    expect(JSON.parse(res.request().postData() ?? '{}')).toMatchObject({ type: 'LOBBY_BANNER', reason, params: { eventId, templateId: t.templateId } });
    // 명령 7은 1인 승인이다(control-tower §3 표)
    expect(body).toMatchObject({ version: 1, approvalMode: 'ONE' });

    const preview = more.getByLabel('실행 전 모의 결과');
    await expect(preview).toContainText('1인 실행입니다');
    await expect(preview).not.toContainText('칸을 모두 채우면');
    // 422 invalid-command 같은 dry-run·접수 문제 글이 이 구역에 없다
    await expect(more.getByRole('alert')).toHaveCount(0);
  } finally {
    page.off('request', onRequest);
  }
  expect(commandPosts, 'dry-run이 명령을 접수했다').toEqual([]);

  expectNoConsoleErrors(errors);
  expectNoConsoleErrors(who.commander.errors, true);
  await page.screenshot({ path: `${SHOT_DIR}scr030-command7-dry-run-chromium.png`, fullPage: true });
});
