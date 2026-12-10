// FE-T18 2.1.4 한 글자 단축키 키보드 시나리오(F-03-7-close, OPS-390, 계획 docs/review/plans/F-03-7-close.md §4.4·§5).
// 정본: docs/design/d4-handoff-checklist.md #21(관제 콘솔의 한 글자 단축키 '?'는 처음에 꺼져 있고 /me 스위치로 켠다. 켜도 입력 칸·선택 상자·편집 영역에
// 초점이 있으면 동작하지 않는다. 감사 리플레이 Space는 플레이어에 초점이 있을 때만), docs/frontend.md FE-T18 행('단축키가 꺼졌거나 입력 칸에 초점이 있을 때
// 동작 0')·§3.12(peaket.console.ui, 값이 없으면 끔), d5 §3.3 단축키 표·SCR-031 리플레이.
// 무대: console-commands/stage.mjs(실제 identity-svc·ops-svc, 운영 빌드 콘솔). Chromium·Firefox는 HTTP 무대(console-close), WebKit은 HTTPS 무대(console-webkit,
// HTTP에서는 __Host- 쿠키를 저장하지 못한다)로 돈다. 로그인은 HTTP면 화면 로그인(accounts.mjs signIn), HTTPS면 무대 자동 로그인(webkit-https.spec.mjs와 같은 길).
// '아무 일도 없다'는 단언은 같은 화면의 양성 대조(본문 초점의 '?'로 안내가 열린다)와 짝이고, 키를 누른 뒤 0을 볼 때는 고정 시간 대신
// 화면이 다음 그림을 두 번 그린 뒤(requestAnimationFrame 두 번)를 기준으로 한다.
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { signIn } from './accounts.mjs';
import { stageStatus } from './stage-client.mjs';
import { catalog, commandList, formSection, pickCommand } from './ui.mjs';

const SHOT_DIR = fileURLToPath(new URL('../../../docs/review/browser-check/F-03-7/', import.meta.url));
const API_TIMEOUT = 30_000;
const PREFS_KEY = 'peaket.console.ui';
// WebKit은 React가 CSSOM으로 쓴 style-src-attr까지 위반으로 보고한다(스타일은 적용됨, webkit-https.spec.mjs와 같은 방식으로 이 보고만 따로 센다)
const WEBKIT_STYLE_CSP = "Refused to apply a stylesheet because its hash, its nonce, or 'unsafe-inline' does not appear in the style-src directive of the Content Security Policy.";

let status;
let engine;
/** 로그인한 commander 문맥 하나를 ②~⑦이 쓴다(로그인은 TOTP 30초 칸을 기다려 비싸다). 각 시험은 /me 스위치로 자기 출발 상태를 스스로 만든다 */
let main;

function track(page) {
  const errors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  return errors;
}

function expectNoConsoleErrors(errors) {
  const known = engine === 'webkit' ? errors.filter((e) => e === WEBKIT_STYLE_CSP) : [];
  const unexpected = errors.filter((e) => !(engine === 'webkit' && e === WEBKIT_STYLE_CSP));
  if (known.length > 0) test.info().annotations.push({ type: 'webkit-csp', description: `style-src-attr 보고 ${known.length}건(적용됨)` });
  expect(unexpected, JSON.stringify(unexpected)).toEqual([]);
}

const contextOptions = () => (status.https ? { ignoreHTTPSErrors: true } : {});
const shortcuts = (page) => page.getByRole('dialog', { name: '단축키 안내' });
const singleKeySwitch = (page) => page.getByRole('switch', { name: '한 글자 단축키 쓰기' });
/** 키 처리 뒤 화면이 두 번 그려질 때까지(고정 시간 대신) */
const settle = (page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))));

/** 콘솔 셸이 문서를 열 때마다 한 번 부르는 경보 목록 요청(ConsoleLayout → startLive → GET /v1/ops/alerts) */
const isAlertsList = (req) => req.method() === 'GET' && new URL(req.url()).pathname === '/v1/ops/alerts';

/**
 * 화면을 옮기거나 새로 읽고(go), 새 문서의 경보 목록 요청이 끝날 때까지 기다린다(F-03-7-close 시험 이의, 2026-12-04).
 * 그 요청이 끝나기 전에 시험이 다음 goto·reload로 옮기면 WebKit은 취소된 요청('Load request cancelled')을
 * 'Fetch API cannot load … due to access control checks.' 오류로 남기고 Playwright가 pageerror로 넘긴다(콘솔은 그 실패를 삼키고 화면엔 아무것도 없다).
 * 그 보고를 걸러 세면 진짜 CORS 오류까지 가릴 수 있어, 오류 기록은 그대로 두고 이동 쪽에서 요청이 끝나기를 기다린다(고정 시간 없이 requestfinished로).
 * 기다림은 이동 전에 걸어 두어 이동 중에 끝난 요청도 놓치지 않는다. 이 파일의 모든 이동이 이 도우미를 지나므로 다음 이동 때 앞 문서의 요청은 늘 끝나 있다.
 */
async function navigateSettled(page, go) {
  const alertsDone = page.waitForEvent('requestfinished', { predicate: isAlertsList, timeout: API_TIMEOUT });
  try {
    await go();
  } catch (e) {
    // 이동 자체가 실패하면 그 실패만 알린다(남은 기다림이 뒤늦게 처리 안 된 거부로 새지 않게)
    alertsDone.catch(() => undefined);
    throw e;
  }
  await alertsDone;
}

/** 초점을 조작 요소 밖(문서 본문)으로 둔다 */
async function focusBody(page) {
  await page.evaluate(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body) active.blur();
  });
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
}

async function pressQuestion(page) {
  await page.keyboard.press('?');
  await settle(page);
}

/** 양성 대조: 본문 초점의 '?'는 안내를 연다(켠 상태). Esc로 닫는다 */
async function expectOpensFromBody(page) {
  await focusBody(page);
  await page.keyboard.press('?');
  await expect(shortcuts(page)).toBeVisible();
  await expect(shortcuts(page)).toContainText('지금 켜져 있습니다');
  await page.keyboard.press('Escape');
  await expect(shortcuts(page)).toHaveCount(0);
}

/** /me의 스위치로 켜거나 끈다(사용자 동작) */
async function setSingleKey(page, on) {
  await navigateSettled(page, () => page.goto(`${status.previewUrl}/me`));
  const sw = singleKeySwitch(page);
  await expect(sw).toBeVisible({ timeout: API_TIMEOUT });
  if (on) await sw.check();
  else await sw.uncheck();
  await expect(sw).toBeChecked({ checked: on });
}

async function openCommandsScreen(page) {
  await navigateSettled(page, () => page.goto(`${status.previewUrl}/commands?event=${randomUUID()}`));
  await expect(catalog(page)).toBeVisible({ timeout: API_TIMEOUT });
  await expect(commandList(page)).toBeVisible();
}

async function api(page, method, path, body, headers = {}) {
  return page.evaluate(
    async ({ method, path, body, headers }) => {
      const r = await fetch(path, {
        method,
        credentials: 'include',
        headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      return { status: r.status, body: await r.json().catch(() => null) };
    },
    { method, path, body, headers },
  );
}

test.beforeAll(async ({ browser }) => {
  status = await stageStatus();
  engine = browser.browserType().name();
  mkdirSync(SHOT_DIR, { recursive: true });
  const context = await browser.newContext(contextOptions());
  const page = await context.newPage();
  const errors = track(page);
  if (status.https) {
    // 자동 로그인 뒤 /dashboard(셸) 문서가 열리므로 그 경보 목록 요청이 끝날 때까지 기다린다
    await navigateSettled(page, async () => {
      await page.goto(`${status.stageUrl}/stage/login?account=commander&next=/dashboard`);
      await page.waitForURL(`${status.previewUrl}/dashboard`, { timeout: API_TIMEOUT });
    });
  } else {
    await signIn(page, status.accounts.commander, status.previewUrl);
  }
  main = { context, page, errors };
  // ⑦ 리플레이의 첫 사건: 실제 명령 1(commander). 체크포인트는 ⑦이 만들어 두 사건 사이가 벌어지게 한다(Space 일시정지를 자연 끝과 가르려고)
  const command = await api(page, 'POST', '/v1/ops/commands', { type: 'ADMISSION_TARGET', reason: `FE-T18 2.1.4 ⑦ 리플레이 사건 ${randomUUID().slice(0, 8)}`, params: { eventId: randomUUID(), target: 3000 } }, { 'Idempotency-Key': randomUUID() });
  expect(command.status, JSON.stringify(command.body)).toBe(201);
  await expect
    .poll(async () => (await api(page, 'GET', `/v1/ops/commands/${command.body.commandId}`)).body?.state, { timeout: 20_000 })
    .toMatch(/^(ACKED|FAILED)$/);
});

test.afterAll(async () => {
  await main?.context.close();
});

test('FE-T18 2.1.4 ① 처음 꺼짐: 브라우저 저장소가 빈 새 문맥에서 본문 초점의 ?는 단축키 안내를 열지 않고, 계정 메뉴로 열면 꺼져 있다고 말한다', async ({ browser }) => {
  // 로그인 쿠키만 옮기고 출처 저장소(localStorage)는 비운 새 문맥
  const fresh = await browser.newContext({ ...contextOptions(), storageState: { cookies: await main.context.cookies(), origins: [] } });
  try {
    const page = await fresh.newPage();
    const errors = track(page);
    await navigateSettled(page, () => page.goto(`${status.previewUrl}/dashboard`));
    await expect(page.locator('main h1')).toBeVisible({ timeout: API_TIMEOUT });
    expect(await page.evaluate((key) => window.localStorage.getItem(key), PREFS_KEY), '시험 전제: 화면 설정 저장 값이 없다').toBeNull();

    await focusBody(page);
    await pressQuestion(page);
    await expect(shortcuts(page)).toHaveCount(0);

    // 양성 대조: 같은 화면에서 계정 메뉴의 '단축키 안내'로는 열리고, 지금 꺼져 있다고 말한다
    await page.getByRole('button', { name: /계정 메뉴/ }).click();
    await page.getByRole('menuitem', { name: '단축키 안내' }).click();
    await expect(shortcuts(page)).toBeVisible();
    await expect(shortcuts(page)).toContainText('지금 꺼져 있습니다');
    await page.keyboard.press('Escape');
    await expect(shortcuts(page)).toHaveCount(0);
    expectNoConsoleErrors(errors);
  } finally {
    await fresh.close();
  }
});

test('FE-T18 2.1.4 ② /me 스위치로 켜면 저장되어 새로 읽어도 켜져 있고, 다른 화면에서 ?가 안내를 열며 Esc로 닫으면 초점이 원래 자리로 돌아온다', async () => {
  const { page, errors } = main;
  await setSingleKey(page, false);
  errors.splice(0);
  await setSingleKey(page, true);
  expect(await page.evaluate((key) => window.localStorage.getItem(key), PREFS_KEY), '켠 값이 브라우저 저장소에 없다').not.toBeNull();
  // 저장: 문서를 새로 읽어도(저장소에서 다시 읽음) 켜져 있다
  await navigateSettled(page, () => page.reload());
  await expect(singleKeySwitch(page)).toBeChecked({ timeout: API_TIMEOUT });

  // 다른 화면(새 문서)
  await navigateSettled(page, () => page.goto(`${status.previewUrl}/audit`));
  await expect(page.locator('main h1')).toBeVisible({ timeout: API_TIMEOUT });
  await expectOpensFromBody(page);

  // 초점 되돌림: 입력 칸이 아닌 조작 요소(계정 메뉴 단추)에 초점을 두고 ?로 연 뒤 Esc로 닫으면 그 단추로 돌아온다
  const account = page.getByRole('button', { name: /계정 메뉴/ });
  await account.focus();
  await expect(account).toBeFocused();
  await page.keyboard.press('?');
  await expect(shortcuts(page)).toBeVisible();
  expect(await page.evaluate(() => document.activeElement?.closest('[role="dialog"]') !== null), '연 뒤 초점이 대화상자 안에 있지 않다').toBe(true);
  await page.keyboard.press('Escape');
  await expect(shortcuts(page)).toHaveCount(0);
  await expect(account).toBeFocused();

  expectNoConsoleErrors(errors);
  // 갈무리는 오류를 센 뒤에 찍는다(Firefox·WebKit 갈무리가 넣는 style 요소가 CSP 보고를 남길 수 있다)
  await focusBody(page);
  await page.keyboard.press('?');
  await expect(shortcuts(page)).toBeVisible();
  await page.screenshot({ path: `${SHOT_DIR}fe-t18-shortcuts-${engine}.png` });
  await page.keyboard.press('Escape');
});

test('FE-T18 2.1.4 ③ 켠 상태에서 입력 칸(명령 목록 검색)에 초점이 있으면 ?는 글자로 들어가고 안내를 열지 않는다', async () => {
  const { page, errors } = main;
  await setSingleKey(page, true);
  errors.splice(0);
  await openCommandsScreen(page);
  await expectOpensFromBody(page);

  const search = commandList(page).getByLabel('검색', { exact: true });
  await search.focus();
  await pressQuestion(page);
  await expect(shortcuts(page)).toHaveCount(0);
  await expect(search).toHaveValue('?');
  expectNoConsoleErrors(errors);
});

test('FE-T18 2.1.4 ④ 켠 상태에서 선택 상자(그 밖의 명령의 명령 고르기)에 초점이 있으면 ?는 안내를 열지 않는다', async () => {
  const { page, errors } = main;
  await setSingleKey(page, true);
  errors.splice(0);
  await openCommandsScreen(page);
  await expectOpensFromBody(page);

  const select = page.locator('section[aria-labelledby="more-h"]').getByRole('combobox', { name: '명령', exact: true });
  await select.focus();
  await expect(select).toBeFocused();
  await pressQuestion(page);
  await expect(shortcuts(page)).toHaveCount(0);
  expectNoConsoleErrors(errors);
});

test('FE-T18 2.1.4 ⑤ 켠 상태에서 편집 영역(명령 사유 글 상자, contenteditable)에 초점이 있으면 ?는 글자로 들어가고 안내를 열지 않는다', async () => {
  const { page, errors } = main;
  await setSingleKey(page, true);
  errors.splice(0);
  await openCommandsScreen(page);
  await pickCommand(page, '명령 1');
  await expectOpensFromBody(page);

  const reason = formSection(page).locator('#cmd-form-reason');
  await reason.focus();
  await pressQuestion(page);
  await expect(shortcuts(page)).toHaveCount(0);
  await expect(reason).toHaveValue(/\?/);

  // 콘솔 실제 화면에는 contenteditable 요소가 없다. DOM API로 하나 붙여 같은 거름을 본다(innerHTML 없이, Trusted Types와 부딪히지 않게)
  await page.evaluate(() => {
    const el = document.createElement('div');
    el.id = 'fe-t18-editable';
    el.contentEditable = 'true';
    el.setAttribute('role', 'textbox');
    el.setAttribute('aria-label', 'FE-T18 시험 편집 영역');
    el.style.minHeight = '24px';
    document.body.appendChild(el);
  });
  const editable = page.getByRole('textbox', { name: 'FE-T18 시험 편집 영역' });
  try {
    await editable.focus();
    await expect(editable).toBeFocused();
    await pressQuestion(page);
    await expect(shortcuts(page)).toHaveCount(0);
    await expect(editable).toHaveText('?');
  } finally {
    await page.evaluate(() => document.getElementById('fe-t18-editable')?.remove());
  }
  expectNoConsoleErrors(errors);
});

test('FE-T18 2.1.4 ⑥ /me에서 다시 끄면 본문 초점의 ?가 안내를 열지 않는다(켠 상태의 양성 대조와 짝)', async () => {
  const { page, errors } = main;
  await setSingleKey(page, true);
  errors.splice(0);
  await navigateSettled(page, () => page.goto(`${status.previewUrl}/audit`));
  await expect(page.locator('main h1')).toBeVisible({ timeout: API_TIMEOUT });
  await expectOpensFromBody(page);

  await setSingleKey(page, false);
  await navigateSettled(page, () => page.goto(`${status.previewUrl}/audit`));
  await expect(page.locator('main h1')).toBeVisible({ timeout: API_TIMEOUT });
  await focusBody(page);
  await pressQuestion(page);
  await expect(shortcuts(page)).toHaveCount(0);
  // 계정 메뉴로 연 안내도 꺼져 있다고 말한다
  await page.getByRole('button', { name: /계정 메뉴/ }).click();
  await page.getByRole('menuitem', { name: '단축키 안내' }).click();
  await expect(shortcuts(page)).toContainText('지금 꺼져 있습니다');
  await page.keyboard.press('Escape');
  await expect(shortcuts(page)).toHaveCount(0);
  expectNoConsoleErrors(errors);
});

test('FE-T18 2.1.4 ⑦ 리플레이 Space는 스위치와 상관없이 플레이어 초점에서만 재생·일시정지를 바꾸고, 본문 초점의 Space는 바꾸지 않는다', async () => {
  const { page, errors } = main;
  await setSingleKey(page, false);
  // 두 번째 사건: 체크포인트(beforeAll의 명령 1 뒤로 시간이 벌어진다)
  const checkpoint = await api(page, 'POST', '/v1/ops/audit-checkpoints', { reason: `FE-T18 2.1.4 ⑦ 체크포인트 ${randomUUID().slice(0, 8)}` });
  expect(checkpoint.status, JSON.stringify(checkpoint.body)).toBe(201);
  errors.splice(0);

  const commands = page.waitForResponse((r) => r.url().includes('/v1/ops/commands?') && r.request().method() === 'GET' && r.status() === 200, { timeout: API_TIMEOUT });
  const checkpoints = page.waitForResponse((r) => r.url().includes('/v1/ops/audit-checkpoints') && r.request().method() === 'GET' && r.status() === 200, { timeout: API_TIMEOUT });
  await navigateSettled(page, () => page.goto(`${status.previewUrl}/audit`));
  await Promise.all([commands, checkpoints]);
  const replay = page.locator('section[aria-labelledby="replay-h"]');
  const play = replay.getByRole('button', { name: '재생', exact: true });
  const pause = replay.getByRole('button', { name: '일시정지', exact: true });
  await expect(play).toBeVisible({ timeout: API_TIMEOUT });
  const clock = replay.getByText(/^\d{2}:\d{2}:\d{2} \/ \d{2}:\d{2}:\d{2}$/);
  const seconds = (hms) => hms.split(':').map(Number).reduce((a, b) => a * 60 + b, 0);
  const position = async () => {
    const [at, total] = (await clock.innerText()).split(' / ').map(seconds);
    return { at, total };
  };

  await replay.getByRole('button', { name: '처음으로', exact: true }).click();
  const start = await position();
  expect(start.at).toBe(0);
  expect(start.total, '리플레이 사건 사이가 1초보다 짧다(일시정지를 자연 끝과 가를 수 없다)').toBeGreaterThanOrEqual(1);

  // 플레이어에 초점: Space로 재생, 다시 Space로 일시정지
  await replay.focus();
  await expect(replay).toBeFocused();
  await page.keyboard.press('Space');
  await expect(pause).toBeVisible();
  await page.keyboard.press('Space');
  await expect(play).toBeVisible();
  const paused = await position();
  expect(paused.at, 'Space가 아니라 재생이 끝까지 가서 멈췄다').toBeLessThan(paused.total);

  // 플레이어 밖(본문)에 초점: Space는 재생 상태를 바꾸지 않는다(위 양성 대조와 짝)
  await focusBody(page);
  await page.keyboard.press('Space');
  await settle(page);
  await expect(play).toBeVisible();
  await expect(pause).toHaveCount(0);
  expect(await position()).toEqual(paused);
  expectNoConsoleErrors(errors);
});
