// 파트너·관제 화면에서 되풀이하는 손동작. 화면의 글과 역할로만 찾는다.
import { expectText } from './expect.mjs';
import { adminSecrets, freshCode } from './actors.mjs';

/** 비밀번호와 인증 앱 코드를 묻는 창을 채운다. 패스키는 addPasskey로 넣은 열쇠가 저절로 답한다 */
export async function reauthOnScreen(page, stage, accountKey, { button } = {}) {
  const dialog = page.getByRole('dialog').filter({ has: page.locator('input[type=password]') }).last();
  await dialog.waitFor();
  await dialog.locator('input[type=password]').fill(adminSecrets(stage, accountKey).password);
  const code = dialog.getByLabel(/인증 앱.*코드/);
  await code.fill(await freshCode(stage, accountKey));
  await (button ? dialog.getByRole('button', { name: button }) : dialog.getByRole('button', { name: /확인하고 계속|다시 인증/ })).click();
}

/** 로그인 두 단계. 파트너와 관제의 칸 이름이 달라 둘 다 받는다 */
export async function loginOnScreen(page, stage, accountKey, { email, password, code }) {
  await page.getByRole('textbox', { name: /이메일/ }).fill(email);
  await page.locator('input[type=password]').fill(password);
  await page.getByRole('button', { name: /^다음/ }).click();
  const field = page.getByLabel(/인증 앱의 6자리 코드/);
  await field.waitFor();
  await field.fill(code ?? (await freshCode(stage, accountKey)));
  await page.getByRole('button', { name: /^(관제 콘솔에 )?로그인$/ }).click();
}

export const seesText = (page, text, options) => expectText(page, text, options);
