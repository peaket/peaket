// F-03-4 실제 서버 화면 시험의 화면 조작 도우미. 글·단언 값은 정본(control-tower §3·§4·§6·§12, d5 §7.3)에서 온다.
import { expect } from '@playwright/test';
import { freshCode } from './accounts.mjs';

export const BASE = process.env.PEAKET_CONSOLE_COMMANDS_BASE ?? 'http://localhost:4280';
export const card = (page) => page.locator('article[aria-label^="명령 "]');
/** 왼쪽 '명령 내기' 목록. 휴대폰과 viewer에는 없다 */
export const catalog = (page) => page.locator('section[aria-labelledby="h-catalog"]');
/** '명령 기록'. 작성 판이나 상세가 열려 있으면 그 자리에 없다 */
export const commandHistory = (page) => page.locator('section[aria-labelledby="h-cmd"]');
export const formSection = (page) => page.locator('section[aria-labelledby="h-form"]');
const detailSection = (page) => page.locator('section[aria-labelledby="h-detail"]');
export const killDialog = (page) => page.getByRole('alertdialog', { name: '판매 일시정지(킬스위치)를 실행합니다' });
export const revertDialog = (page) => page.locator('[role="dialog"][aria-labelledby="revert-h"]');
export const reauthDialog = (page) => page.locator('[role="dialog"][aria-labelledby="reauth-h"]');

export async function openCommands(page, eventId) {
  await page.goto(`${BASE}/commands?event=${eventId}`);
  await expect(commandHistory(page)).toBeVisible({ timeout: 30_000 });
}

/** 명령 내기 목록에서 그 이름의 단추. 명령 6의 모드는 'Degraded 전환'을 펼친 뒤에 보인다 */
export const catalogButton = (page, name) =>
  catalog(page)
    .getByRole('button')
    .filter({ has: page.getByText(name, { exact: true }) });

export const openDegradedModes = (page) => catalog(page).locator('summary').filter({ hasText: 'Degraded 전환' }).click();

/** 명령 내기 목록에서 명령을 골라 작성 판을 연다 */
export async function pickCommand(page, name) {
  await catalogButton(page, name).click();
  await expect(formSection(page).getByRole('heading', { name: `${name} 작성` })).toBeVisible();
}

/** 명령 6 '대체 결제사 전환'을 골라 보낼 결제사까지 정한다 */
export async function pickPgFallback(page, pg) {
  await openDegradedModes(page);
  await pickCommand(page, '대체 결제사 전환');
  await expect(formSection(page).getByLabel('회차 하나')).toBeChecked();
  await formSection(page).getByLabel('보낼 결제사').selectOption(pg);
}

export async function fillReason(page, reason) {
  await formSection(page).locator('#cmd-form-reason').fill(reason);
}

/** 작성 폼의 실행 단추(명령 3은 위험 확인 대화상자를 연다) */
export async function submitForm(page, label) {
  await formSection(page).getByRole('button', { name: label, exact: true }).click();
}

/** 위험 확인 대화상자(명령 3)의 사유와 확인 문구를 채우고 실행을 누른다. 무대의 회차는 공연 이름이 없는 새 ID라 확인 문구가 '판매 일시정지'다 */
export async function confirmKillSwitch(page, reason) {
  const dialog = killDialog(page);
  await expect(dialog).toBeVisible();
  await dialog.locator('#kill-reason').fill(reason);
  await expect(dialog.getByRole('button', { name: '다시 인증하고 실행', exact: true })).toBeDisabled();
  await dialog.getByLabel(/^확인 문구/).fill('판매 일시정지');
  await dialog.getByRole('button', { name: '다시 인증하고 실행', exact: true }).click();
}

/** 재인증 대화상자를 채워 OPS_COMMAND 토큰을 받는다(패스키는 Chromium 가상 인증기가 답한다) */
export async function reauthenticate(page, account) {
  const dialog = reauthDialog(page);
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  await expect(dialog).toContainText('admin');
  for (let attempt = 0; attempt < 3; attempt += 1) {
    // 앞 시도의 오류 글이 남아 있으면 submit이 지울 때까지 기다린다(다음 시도의 성공을 오류로 읽지 않게)
    if (attempt > 0) await dialog.locator('[role="alert"]').waitFor({ state: 'detached', timeout: 5_000 }).catch(() => undefined);
    await dialog.locator('input[type="password"]').fill(account.password);
    const code = await freshCode(account);
    await dialog.locator('input[autocomplete="one-time-code"]').fill(code);
    await dialog.getByRole('button', { name: '확인하고 계속', exact: true }).click();
    const hidden = dialog.waitFor({ state: 'hidden', timeout: 40_000 }).then(() => true, () => false);
    const failed = dialog.locator('[role="alert"]').waitFor({ state: 'visible', timeout: 40_000 }).then(() => false, () => true);
    if (await Promise.race([hidden, failed])) return;
    // 오류 응답이 끝나 단추가 다시 눌릴 때까지 기다린 뒤 글을 읽는다
    await expect(dialog.getByRole('button', { name: '확인하고 계속', exact: true })).toBeEnabled({ timeout: 10_000 });
    const message = await dialog.locator('[role="alert"]').innerText().catch(() => '');
    // 비밀번호·인증 앱 코드 오류는 다음 30초 칸에서 한 번만 다시 한다
    if (attempt < 2 && message.includes('인증 앱 코드')) continue;
    // 같은 계정의 재인증이 30초 안에 겹치면 서버가 admin-login-busy(429)로 막는다. 잠시 뒤 한 번 더 한다
    if (attempt < 2 && /다시 인증하지 못했습니다|잠시 뒤 다시/.test(message)) {
      await page.waitForTimeout(31_000);
      continue;
    }
    throw new Error(`재인증하지 못했다: ${message}`);
  }
  throw new Error('재인증하지 못했다');
}

/** 명령 기록에서 사유가 같은 명령을 찾아 상세를 연다. 다른 상세가 열려 있으면 먼저 목록으로 돌아간다 */
export async function selectCommand(page, reason) {
  const history = commandHistory(page);
  await expect(history.or(detailSection(page))).toBeVisible({ timeout: 20_000 });
  if (await detailSection(page).isVisible()) await detailSection(page).getByRole('button', { name: '목록으로' }).click();
  await history.getByLabel('불러온 기록에서 찾기').fill(reason);
  // 넓은 화면은 표의 줄, 휴대폰은 목록의 칸이다
  const row = history.locator('tbody tr, ul > li').filter({ hasText: reason });
  await expect(row).toHaveCount(1, { timeout: 20_000 });
  await row.getByRole('button').click();
  await expect(card(page)).toContainText(reason, { timeout: 20_000 });
}

export async function waitCardText(page, text, timeout = 15_000) {
  await expect(card(page)).toContainText(text, { timeout });
}

export async function postJson(page, path, body) {
  return page.evaluate(
    async ({ path, body }) => {
      const r = await fetch(path, {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() },
        body: JSON.stringify(body),
      });
      return { status: r.status, body: await r.json().catch(() => null) };
    },
    { path, body },
  );
}

export async function getJson(page, path) {
  return page.evaluate(async (path) => {
    const r = await fetch(path, { credentials: 'include' });
    return { status: r.status, body: await r.json().catch(() => null) };
  }, path);
}

/** 서버(REST)가 그 상태가 될 때까지 센다. 화면과 별개로 '서버 ACKED' 시각을 재는 데 쓴다 */
export async function waitServerState(page, commandId, wanted, timeoutMs = 15_000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const r = await getJson(page, `/v1/ops/commands/${commandId}`);
    if (r.status === 200 && wanted.includes(r.body?.state)) return { at: Date.now(), state: r.body.state, body: r.body };
    if (Date.now() > end) throw new Error(`명령 ${commandId}가 ${timeoutMs}ms 안에 ${wanted.join('/')}가 되지 않았다(지금 ${r.status} ${r.body?.state})`);
    await new Promise((res) => setTimeout(res, 100));
  }
}
