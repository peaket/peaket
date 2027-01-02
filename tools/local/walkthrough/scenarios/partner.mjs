// 파트너 콘솔의 사용자 흐름
import { signOutAdmin } from '../../flows/lib/admin.mjs';
import { URLS } from '../../flows/lib/stage.mjs';
import { addPasskey, adminActor, adminEmail, adminSecrets, freshCode, untilNextCode } from '../lib/actors.mjs';
import { loginOnScreen, reauthOnScreen } from '../lib/console-ui.mjs';
import { expectText } from '../lib/expect.mjs';
import { acceptInvitation, keepAccount, mailLink, newAdminEmail, newPassword, setupKeyOf } from '../lib/new-admin.mjs';

/** 이 흐름에서만 쓰고 버리는 계정. 비밀번호를 바꾸거나 잠그는 장면에 기존 시험 계정을 쓰지 않는다 */
const DISPOSABLE = 'v-disposable-partner';
const PARTNER_NAME = '(주)스텔라엔터테인먼트';

export default [
  {
    id: 'P01-login',
    app: 'partner',
    title: '파트너 로그인과 첫 화면',
    async run({ recorder, stage }) {
      const key = 'stella-admin';
      const a = await recorder.actor('파트너 관리자');
      await addPasskey(a, adminSecrets(stage, key).passkey);
      await recorder.step(a, '로그인하지 않고 공연 목록을 열면 로그인 화면으로 간다', async (p) => {
        await p.goto(`${URLS.partnerWeb}/events`);
        await p.waitForURL(/\/login/);
      });
      await recorder.step(a, '이메일과 비밀번호를 넣는다', async (p) => {
        await p.getByRole('textbox', { name: '이메일' }).fill(adminEmail(stage, key));
        await p.locator('input[type=password]').fill(adminSecrets(stage, key).password);
        await p.getByRole('button', { name: /^(로그인|다음|계속)/ }).click();
      });
      await recorder.step(a, '인증 앱 코드를 넣으면 공연 목록이 열린다', async (p) => {
        const code = p.getByRole('textbox', { name: /코드/ });
        await code.waitFor();
        await code.fill(await freshCode(stage, key));
        await p.getByRole('button', { name: /^(확인|로그인)/ }).click();
        await p.waitForURL(/\/events/);
      });
    },
  },
  {
    id: 'P02-invite',
    app: 'partner',
    title: '초대를 받아 계정을 만들고 보안 설정을 바꾼다',
    async run({ recorder, stage, cleanup }) {
      const inviter = await adminActor({ recorder, stage }, '관제 운영자', 'v-operator');
      cleanup(() => signOutAdmin(inviter.admin));
      const email = newAdminEmail('v-new-partner');
      const key = DISPOSABLE;
      await untilNextCode(stage, 'v-operator');
      await recorder.step(inviter, '운영자가 새 파트너 관리자를 업무 이메일로 초대한다', async (p) => {
        await p.goto(`${URLS.console}/accounts`);
        await p.getByRole('button', { name: '초대 보내기' }).click();
        const d = p.getByRole('dialog', { name: '관리 계정 초대' });
        await d.getByLabel(/업무 이메일/).fill(email);
        await d.getByLabel(/표시 이름/).fill('새 파트너 관리자');
        await d.getByLabel(/역할/).selectOption('partner_admin');
        await d.getByLabel(/소속 파트너/).selectOption({ label: PARTNER_NAME });
        await d.getByRole('button', { name: '초대 링크 보내기' }).click();
        await reauthOnScreen(p, stage, 'v-operator');
        await expectText(p, /초대 링크를 보냈습니다/);
      }, { covers: ['console.accounts.invite', 'console.reauth'] });
      const link = await mailLink(stage, email, 'INVITATION');

      const a = await recorder.actor('새 파트너 관리자');
      await acceptInvitation({ actor: a, stage, key, email, role: 'partner_admin', link, step: (title, act) => recorder.step(a, title, act, { covers: ['partner.invite.accept'] }) });
      await untilNextCode(stage, key);
      await recorder.step(a, '방금 만든 비밀번호와 인증 앱 코드로 로그인한다', async (p) => {
        await p.getByRole('link', { name: '로그인', exact: true }).click();
        await loginOnScreen(p, stage, key, { email, password: adminSecrets(stage, key).password });
        await p.waitForURL(/\/events/);
      }, { covers: ['partner.login.password', 'partner.login.totp'] });
      await recorder.step(a, '한 번 쓴 초대 링크를 다른 창에서 다시 열면 쓸 수 없다고 나온다', async () => {
        const again = await a.context.newPage();
        await again.goto(link);
        await expectText(again, /초대/);
        await expectText(again, /만료|쓸 수 없|이미/);
        await again.close();
      }, { covers: ['partner.invite.used'] });

      await recorder.step(a, '내 계정에서 프로필과 보안 설정을 본다', async (p) => {
        await p.getByRole('link', { name: '내 계정' }).click();
        await expectText(p, '등록된 패스키 1개');
        await expectText(p, '남은 코드 10개');
      }, { covers: ['partner.account.profile', 'partner.account.security'] });
      const secrets = () => adminSecrets(stage, key);
      const nextPassword = newPassword();
      await recorder.step(a, '비밀번호를 바꾼다. 지금 비밀번호가 틀리면 바뀌지 않는다', async (p) => {
        await p.getByRole('button', { name: '비밀번호 바꾸기' }).click();
        const d = p.getByRole('dialog', { name: '비밀번호 바꾸기' });
        const send = async (current) => {
          await d.getByLabel('지금 비밀번호', { exact: true }).fill(current);
          await d.getByLabel('새 비밀번호', { exact: true }).fill(nextPassword);
          await d.getByLabel('새 비밀번호 다시 입력', { exact: true }).fill(nextPassword);
          await d.getByRole('button', { name: '비밀번호 바꾸기' }).click();
        };
        await send('this-is-not-my-password');
        await expectText(d, /비밀번호가 맞지 않습니다/);
        await send(secrets().password);
        await expectText(p, /비밀번호를 바꿨습니다/);
      }, { covers: ['partner.account.password'] });
      keepAccount(stage, key, { ...stage.secrets.accounts[key], password: nextPassword, passkey: stage.secrets.passkeys[key] });

      await untilNextCode(stage, key);
      await recorder.step(a, '다시 인증하고 두 번째 패스키를 등록한다', async (p) => {
        await addPasskey(a, undefined, { transport: 'usb' });
        await p.getByRole('button', { name: '패스키 등록' }).click();
        await reauthOnScreen(p, stage, key);
        await p.getByLabel('패스키 이름').fill('사무실 보안 키');
        await p.getByRole('button', { name: '다음' }).click();
        await expectText(p, '등록된 패스키 2개');
      }, { covers: ['partner.account.passkey-add', 'partner.account.reauth'] });
      await untilNextCode(stage, key);
      await recorder.step(a, '쓰지 않는 패스키를 지운다', async (p) => {
        await p.getByRole('button', { name: '사무실 보안 키 패스키 지우기' }).click();
        await reauthOnScreen(p, stage, key);
        await expectText(p, '등록된 패스키 1개');
      }, { covers: ['partner.account.passkey-delete'] });

      await untilNextCode(stage, key);
      await recorder.step(a, '복구 코드를 새로 만들고 보관했다고 표시한다', async (p) => {
        const answered = p.waitForResponse((r) => r.url().endsWith('/recovery-codes') && r.request().method() === 'POST');
        await p.getByRole('button', { name: '다시 만들기' }).click();
        await reauthOnScreen(p, stage, key);
        const { recoveryCodes } = await (await answered).json();
        keepAccount(stage, key, { ...stage.secrets.accounts[key], recoveryCodes, passkey: stage.secrets.passkeys[key] });
        const d = p.getByRole('dialog', { name: '복구 코드' });
        await d.getByRole('checkbox').check();
        await d.getByRole('button', { name: '닫기' }).click();
        await expectText(p, '남은 코드 10개');
      }, { covers: ['partner.account.recovery-codes'] });

      await untilNextCode(stage, key);
      await recorder.step(a, '인증 앱을 새 기기로 옮기려고 다시 인증하고 QR을 받는다', async (p) => {
        const answered = p.waitForResponse((r) => r.url().endsWith('/totp-enrollments') && r.request().method() === 'POST');
        await p.getByRole('button', { name: '인증 앱 다시 등록' }).click();
        await reauthOnScreen(p, stage, key);
        const totpSeed = setupKeyOf(await (await answered).json());
        await p.getByRole('dialog', { name: '인증 앱 다시 등록' }).waitFor();
        keepAccount(stage, key, { ...stage.secrets.accounts[key], totpSeed, passkey: stage.secrets.passkeys[key] });
      }, { covers: ['partner.account.totp'] });
      await untilNextCode(stage, key);
      await recorder.step(a, '새 인증 앱에 뜬 코드를 넣으면 옛 인증 앱은 쓸 수 없게 된다', async (p) => {
        const d = p.getByRole('dialog', { name: '인증 앱 다시 등록' });
        await d.getByLabel(/새로 등록한 인증 앱의 6자리 코드/).fill(await freshCode(stage, key));
        await d.getByRole('button', { name: '인증 앱 등록을 마칩니다' }).click();
        await d.waitFor({ state: 'hidden' });
      }, { covers: ['partner.account.totp'] });
    },
  },

  {
    id: 'P03-unlock',
    app: 'partner',
    title: '비밀번호를 거듭 틀려 잠긴 계정을 메일 링크로 푼다',
    async run({ recorder, stage }) {
      const key = DISPOSABLE;
      const account = () => adminSecrets(stage, key);
      if (stage.secrets.accounts[key] === undefined) throw new Error('P02-invite를 먼저 찍어 주세요. 거기서 만든 계정을 잠급니다');
      const { email } = stage.secrets.accounts[key];
      const startedAt = Date.now();
      const a = await recorder.actor('파트너 관리자');
      await recorder.step(a, '비밀번호를 틀리면 남은 횟수를 알려 준다', async (p) => {
        await p.goto(`${URLS.partnerWeb}/login`);
        await p.getByRole('textbox', { name: /이메일/ }).fill(email);
        await p.locator('input[type=password]').fill('wrong-password-once-1');
        await p.getByRole('button', { name: '다음' }).click();
        await expectText(p, '이메일이나 비밀번호가 맞지 않습니다');
        await expectText(p, /남은 시도 \d+회/);
      }, { covers: ['partner.login.wrong-password'] });
      await recorder.step(a, '세 번 틀리면 사람 확인을 묻는다. 동의하지 않고 이메일로 확인하는 길을 고른다', async (p) => {
        for (const wrong of ['wrong-password-once-2', 'wrong-password-once-3']) {
          await p.locator('input[type=password]').fill(wrong);
          await p.getByRole('button', { name: '다음' }).click();
          await expectText(p, '이메일이나 비밀번호가 맞지 않습니다');
        }
        await p.getByRole('button', { name: '동의하지 않고 이메일로 확인하기' }).click();
        await expectText(p, /링크/);
      }, { covers: ['partner.login.human-check-by-mail'] });
      const link = await mailLink(stage, email, 'UNLOCK_LINK', { after: startedAt });
      await recorder.step(a, '메일의 링크를 열어 틀린 코드를 넣으면 풀리지 않는다', async (p) => {
        await p.goto(link);
        await p.getByLabel('인증 앱의 6자리 코드').fill('000000');
        await p.getByRole('button', { name: '잠금 풀기' }).click();
        await expectText(p, /맞지 않습니다/);
      }, { covers: ['partner.unlock.wrong-code'] });
      await recorder.step(a, '보관해 둔 복구 코드를 넣으면 잠금이 풀린다', async (p) => {
        await p.getByRole('button', { name: '복구 코드로 풀기' }).click();
        const [code, ...rest] = stage.secrets.accounts[key].recoveryCodes;
        await p.getByLabel('복구 코드', { exact: true }).fill(code);
        await p.getByRole('button', { name: '잠금 풀기' }).click();
        await expectText(p, '잠금을 풀었습니다');
        keepAccount(stage, key, { ...stage.secrets.accounts[key], recoveryCodes: rest, passkey: stage.secrets.passkeys[key] });
      }, { covers: ['partner.unlock.recovery-code'] });
      await recorder.step(a, '인증 앱이 없어도 복구 코드로 로그인한다', async (p) => {
        await p.getByRole('link', { name: '로그인', exact: true }).click();
        await p.getByRole('textbox', { name: /이메일/ }).fill(email);
        await p.locator('input[type=password]').fill(account().password);
        await p.getByRole('button', { name: '다음' }).click();
        await p.getByRole('button', { name: '복구 코드로 로그인' }).click();
        const [code, ...rest] = stage.secrets.accounts[key].recoveryCodes;
        await p.getByLabel('복구 코드', { exact: true }).fill(code);
        await p.getByRole('button', { name: '로그인', exact: true }).click();
        await p.waitForURL(/\/events/);
        keepAccount(stage, key, { ...stage.secrets.accounts[key], recoveryCodes: rest, passkey: stage.secrets.passkeys[key] });
      }, { covers: ['partner.login.recovery-code'] });
      await recorder.step(a, '계정 메뉴에서 로그아웃하면 로그인 화면으로 나온다', async (p) => {
        await p.getByRole('button', { name: /계정 메뉴/ }).click();
        await p.getByRole('menuitem', { name: '로그아웃' }).or(p.getByRole('button', { name: '로그아웃' })).first().click();
        await p.waitForURL(/\/login/);
      }, { covers: ['partner.shell.logout'] });
    },
  },
];
