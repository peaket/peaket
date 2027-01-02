// 파트너 콘솔의 사용자 흐름
import { loginAdmin, signOutAdmin } from '../../flows/lib/admin.mjs';
import { createSellableEvent, solidPng } from '../../flows/lib/event.mjs';
import { URLS } from '../../flows/lib/stage.mjs';
import { addPasskey, adminActor, adminEmail, adminSecrets, freshCode, untilNextCode } from '../lib/actors.mjs';
import { loginOnScreen, reauthOnScreen } from '../lib/console-ui.mjs';
import { expectEqual, expectGone, expectText } from '../lib/expect.mjs';
import { acceptInvitation, keepAccount, mailLink, newAdminEmail, newPassword, setupKeyOf } from '../lib/new-admin.mjs';
import commerce from './partner/commerce.mjs';
import events from './partner/events.mjs';
import more from './partner/more.mjs';

/** 이 흐름에서만 쓰고 버리는 계정. 비밀번호를 바꾸거나 잠그는 장면에 기존 시험 계정을 쓰지 않는다 */
const DISPOSABLE = 'v-disposable-partner';
const ADMIN = 'v-partner-admin';
const MEMBER = 'v-partner-member';
/** 시드의 파트너 공연. 판매 중이고 아무 흐름도 고치지 않는다 */
const SEEDED_SHOW = '/events/b0000003-0000-4000-8000-000000000003';
const tag = () => Date.now().toString(36).slice(-5);
/** 화면의 시각 칸(datetime-local)에 넣는 한국 시각 */
const kstInput = (ms) => new Date(ms + 9 * 3_600_000).toISOString().slice(0, 16);

/** 로그인한 파트너 사용자. 끝나면 로그아웃한다 */
async function partnerActor(ctx, name, key = ADMIN) {
  const actor = await adminActor(ctx, name, key);
  ctx.cleanup(() => signOutAdmin(actor.admin));
  return actor;
}

/** 이 흐름만 쓰는 판매 승인된 공연. 준비는 API로 한다 */
async function ownShow(ctx, partner, title, options = {}) {
  const ops = await loginAdmin(ctx.stage, 'v-operator');
  try {
    return await createSellableEvent({ stage: ctx.stage, partner: partner.admin, ops, title, ...options });
  } finally {
    await signOutAdmin(ops);
  }
}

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
      await recorder.step(a, '새 인증 앱의 코드를 넣으면 등록이 끝나고 새 복구 코드를 받는다', async (p) => {
        const d = p.getByRole('dialog', { name: '인증 앱 다시 등록' });
        await d.getByLabel(/새로 등록한 인증 앱의 6자리 코드/).fill(await freshCode(stage, key));
        const answered = p.waitForResponse((r) => r.url().endsWith('/totp-confirmations') && r.request().method() === 'POST');
        await d.getByRole('button', { name: '인증 앱 등록을 마칩니다' }).click();
        const { recoveryCodes } = await (await answered).json();
        keepAccount(stage, key, { ...stage.secrets.accounts[key], recoveryCodes, passkey: stage.secrets.passkeys[key] });
        // 인증 앱을 바꾸면 옛 복구 코드도 함께 무효가 되고 새 코드가 나온다
        const codes = p.getByRole('dialog', { name: '복구 코드' });
        await codes.getByRole('checkbox').check();
        await codes.getByRole('button', { name: '닫기' }).click();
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
        await p.getByRole('menuitem', { name: '로그아웃', exact: true }).or(p.getByRole('button', { name: '로그아웃', exact: true })).first().click();
        await p.waitForURL(/\/login/);
      }, { covers: ['partner.shell.logout'] });
    },
  },
  {
    id: 'P04-home',
    app: 'partner',
    title: '출근해서 할 일을 보고 공연을 찾는다',
    async run(ctx) {
      const { recorder } = ctx;
      const a = await partnerActor(ctx, '파트너 관리자');
      await recorder.step(a, '공연 관리를 열어 오늘 할 일의 수를 본다', async (p) => {
        await p.goto(`${URLS.partnerWeb}/events`);
        await expectText(p, '할 일');
        await expectText(p, /정산 이의 기한/);
        await expectText(p, /미처리 이상 표시/);
      }, { covers: ['partner.home.todo'] });
      await recorder.step(a, '목록을 끝까지 더 불러온다', async (p) => {
        const rows = p.getByRole('region', { name: '공연 목록 표' }).getByRole('row');
        const before = await rows.count();
        await p.getByRole('button', { name: /더 보기|더 불러오기/ }).click();
        await p.waitForFunction((n) => document.querySelectorAll('[aria-label="공연 목록 표"] tr').length > n, before);
      }, { covers: ['partner.home.more'] });
      await recorder.step(a, '판매 승인과 이름으로 좁혀 공연 하나를 찾는다', async (p) => {
        await p.getByLabel('판매 승인', { exact: true }).selectOption({ label: '승인' });
        await p.getByLabel('공연명').fill('BAM POP');
        await p.getByRole('button', { name: '찾기' }).click();
        await p.waitForURL(/BAM/);
        await p.getByRole('link', { name: 'BAM POP 단독 콘서트' }).waitFor();
        expectEqual('찾은 공연 수', await p.getByRole('region', { name: '공연 목록 표' }).locator('tbody tr').count(), 1);
      }, { covers: ['partner.home.filter'] });
      await recorder.step(a, '없는 이름으로 찾으면 없다고 알려 준다', async (p) => {
        await p.getByLabel('공연명').fill('이런공연은없습니다');
        await p.getByRole('button', { name: '찾기' }).click();
        await expectText(p, /맞는 공연이 없습니다|공연이 없습니다/);
      }, { covers: ['partner.home.empty'] });
      await recorder.step(a, '찾은 공연의 개요에서 진행 단계와 회차, 판매자 고지를 본다', async (p) => {
        await p.goBack();
        await p.getByRole('link', { name: 'BAM POP 단독 콘서트' }).click();
        await expectText(p, '진행 단계');
        await p.getByRole('region', { name: '회차 표' }).waitFor();
        await p.getByText('판매자 고지 미리보기').scrollIntoViewIfNeeded();
        await expectText(p, '(주)스텔라엔터테인먼트');
      }, { covers: ['partner.overview.steps', 'partner.overview.rounds', 'partner.overview.seller'] });
      await recorder.step(a, '알림함에서 알림 하나를 누르면 그 공연으로 가고 읽지 않은 수가 준다', async (p) => {
        const bell = p.getByRole('button', { name: /^알림함/ });
        const unread = async () => Number(/\d+/.exec((await bell.getAttribute('aria-label')) ?? '')?.[0] ?? 0);
        const before = await unread();
        await bell.click();
        await p.getByRole('dialog', { name: '알림함' }).getByRole('link', { name: /^읽지 않음/ }).first().click();
        await p.waitForURL(/\/events\/[0-9a-f-]{36}/);
        await p.waitForFunction((n) => Number(/\d+/.exec(document.querySelector('button[aria-label^="알림함"]')?.getAttribute('aria-label') ?? '')?.[0] ?? 0) < n, before);
      }, { covers: ['partner.shell.inbox'] });
      await recorder.step(a, '왼쪽 메뉴로 상품과 설정 화면을 오간다', async (p) => {
        await p.keyboard.press('Escape');
        const menu = p.getByRole('navigation', { name: '파트너 메뉴' });
        await menu.getByRole('link', { name: '상품' }).click();
        await p.getByRole('heading', { name: '상품', level: 1 }).waitFor();
        await menu.getByRole('link', { name: '판매자 정보' }).click();
        await p.getByRole('heading', { name: '판매자 정보', level: 1 }).waitFor();
      }, { covers: ['partner.shell.menu', 'partner.seller.view'] });
      await recorder.step(a, '없는 주소로 가면 길을 알려 준다', async (p) => {
        await p.goto(`${URLS.partnerWeb}/events/00000000-0000-4000-8000-000000000000`);
        await expectText(p, /찾을 수 없습니다/);
      }, { covers: ['partner.shell.not-found'] });
    },
  },
  {
    id: 'P05-policy',
    app: 'partner',
    title: '팬클럽 선예매 조건을 정하고 미리 시험한다',
    async run(ctx) {
      const { recorder } = ctx;
      const a = await partnerActor(ctx, '파트너 관리자');
      const show = await ownShow(ctx, a, '팬클럽 선예매');
      const listKey = `fan-${tag()}`;
      const [fanCode] = ctx.stage.rows('identity', `select member_code as code from account where status = 'ACTIVE' and member_code is not null limit 1`);
      await recorder.step(a, '팬클럽 회원 명단을 파일로 올린다', async (p) => {
        await p.goto(`${URLS.partnerWeb}/events/${show.productionId}/policy`);
        await p.getByLabel('명단 키').fill(listKey);
        await p.getByLabel('명단 이름').fill('팬클럽 3기');
        await p.locator('input[type=file]').setInputFiles({ name: 'fanclub.csv', mimeType: 'text/csv', buffer: Buffer.from(`${fanCode.code}\nNOTACODE1\n`) });
        await p.getByRole('button', { name: '명단 올리기' }).click();
        await expectText(p, /을\(를\) 올렸습니다/);
      }, { covers: ['partner.policy.list-upload'] });
      await recorder.step(a, '명단에 있는 사람만 먼저 사는 규칙을 적어 넣는다', async (p) => {
        await p.getByLabel('규칙 이름').fill('팬클럽 선예매');
        await p.getByLabel(/^적용 시작/).fill(kstInput(Date.now() + 3_600_000));
        await p.getByLabel(/^적용 끝/).fill(kstInput(Date.now() + 2 * 3_600_000));
        await p.getByRole('combobox', { name: '판매 자격 명단' }).selectOption(listKey);
        await p.getByLabel('1인 한도(매)').fill('2');
        await p.getByRole('button', { name: '폼 값을 규칙에 넣기' }).click();
        await expectText(p, /저장하지 않은 변경이 있습니다/);
      }, { covers: ['partner.policy.rule-presale'] });
      await recorder.step(a, '취소 공제율 규칙도 하나 더하고 JSON으로 본다', async (p) => {
        await p.getByRole('button', { name: '새 규칙' }).click();
        await p.getByRole('radio', { name: '취소 공제율 구간' }).check();
        await p.getByLabel('규칙 이름').fill('공연 이틀 전 공제');
        await p.getByLabel('남은 일수 이상').fill('1');
        await p.getByLabel('남은 일수 이하').fill('2');
        await p.getByLabel('공제율(%)').fill('20');
        await p.getByRole('button', { name: 'JSON 보기' }).click();
        await p.getByLabel('규칙 JSON, 읽기 전용').waitFor();
        await p.getByRole('button', { name: '폼 값을 규칙에 넣기' }).click();
      }, { covers: ['partner.policy.rule-fee', 'partner.policy.json'] });
      await recorder.step(a, '저장하기 전에 몇 매까지 살 수 있는지 시험해 본다', async (p) => {
        await p.getByLabel('매수').scrollIntoViewIfNeeded();
        await p.getByLabel('매수').fill('9');
        await expectText(p, /거부 · 1인 \d+매까지/);
        await p.getByLabel('매수').fill('1');
        await expectText(p, /허용 · 1인 \d+매까지/);
      }, { covers: ['partner.policy.simulate'] });
      await recorder.step(a, '규칙 하나를 지우고, 저장하지 않은 내용을 버린다', async (p) => {
        await p.getByRole('button', { name: '공연 이틀 전 공제 지우기' }).first().click();
        await expectGone(p, '공연 이틀 전 공제');
        p.once('dialog', (d) => void d.accept());
        await p.reload();
        await expectText(p, '등록한 규칙이 없습니다');
      }, { covers: ['partner.policy.rule-delete'] });
      await recorder.step(a, '올린 명단을 지운다', async (p) => {
        await p.getByRole('button', { name: '팬클럽 3기 지우기' }).first().click();
        await p.getByRole('button', { name: '명단 지우기' }).click();
        await expectGone(p, '팬클럽 3기');
      }, { covers: ['partner.policy.list-delete'] });
    },
  },
  {
    id: 'P06-settings',
    app: 'partner',
    title: '회사 정보와 팀, 웹훅을 관리한다',
    async run(ctx) {
      const { recorder } = ctx;
      const a = await partnerActor(ctx, '파트너 관리자');
      await recorder.step(a, '같은 회사의 계정과 역할을 본다', async (p) => {
        await p.goto(`${URLS.partnerWeb}/settings/team`);
        await expectText(p, '영상 파트너 구성원');
      }, { covers: ['partner.team.view'] });
      await recorder.step(a, '정산금을 받을 계좌와 지급 보류가 있는지 본다', async (p) => {
        await p.getByRole('link', { name: '정산 계좌' }).first().click();
        await expectText(p, /끝 4자리/);
        await expectText(p, '예금주 확인 완료');
      }, { covers: ['partner.payout.view'] });
      await untilNextCode(ctx.stage, ADMIN);
      // 로컬 지급대행은 흉내 서버이고 시드 계좌 말고는 모두 422로 거절한다(tools/local/README.md). 그래서 파트너사의 계좌는 바뀌지 않는다
      await recorder.step(a, '예금주를 확인할 수 없는 계좌는 받지 않는다', async (p) => {
        await p.getByRole('button', { name: '계좌 바꾸기' }).click();
        await reauthOnScreen(p, ctx.stage, ADMIN);
        const d = p.getByRole('dialog', { name: '정산 계좌 바꾸기' });
        await d.getByLabel('은행').selectOption({ index: 1 });
        await d.getByLabel('계좌번호').fill('11012345678');
        await d.getByLabel('예금주', { exact: true }).fill('전혀 다른 사람');
        await d.getByRole('button', { name: /^계좌를 바꾸고/ }).click();
        // 거절되면 쓴 인증이 끝나므로 다시 인증하는 창으로 돌아가 까닭을 보인다
        const again = p.getByRole('dialog', { name: '다시 인증합니다' });
        await expectText(again, /예금주가 판매자 상호나 대표자와 같은 계좌만 받습니다/);
        await again.getByRole('button', { name: '바꾸지 않고 닫기' }).click();
        await again.waitFor({ state: 'hidden' });
        await expectText(p, /끝 4자리/);
      }, { covers: ['partner.payout.mismatch'] });
      const url = `https://example.com/peaket-webhook-${tag()}`;
      await recorder.step(a, '웹훅 주소를 새로 등록하고 서명 비밀을 받는다', async (p) => {
        await p.getByRole('link', { name: '웹훅' }).first().click();
        await p.getByRole('button', { name: '새 웹훅 추가' }).click();
        await p.getByLabel('웹훅 주소 (필수)').fill(url);
        await p.getByRole('button', { name: '웹훅 등록' }).click();
        await expectText(p, '지금 한 번만 보입니다');
        await p.getByRole('button', { name: '비밀을 확인했습니다' }).click();
      }, { covers: ['partner.webhook.register'] });
      await recorder.step(a, '받을 일을 골라 저장한다', async (p) => {
        await p.getByRole('region', { name: '구독할 이벤트' }).getByRole('checkbox').first().click();
        await p.getByRole('button', { name: '구독 저장' }).click();
        await expectText(p, /저장했습니다/);
      }, { covers: ['partner.webhook.events'] });
      await recorder.step(a, '개발자에게 전달할 내용을 펼쳐 본다', async (p) => {
        await p.getByRole('button', { name: '개발자에게 전달할 내용' }).click();
        await expectText(p, /HMAC-SHA256/);
      }, { covers: ['partner.webhook.guide'] });
      await recorder.step(a, '쓰지 않을 웹훅을 끈다', async (p) => {
        await p.getByRole('button', { name: '웹훅 끄기' }).click();
        await p.getByRole('button', { name: '다시 켜기' }).waitFor();
      }, { covers: ['partner.webhook.toggle'] });
    },
  },
  {
    id: 'P07-member',
    app: 'partner',
    title: '구성원은 할 수 있는 일과 관리자만 하는 일이 다르다',
    async run(ctx) {
      const { recorder } = ctx;
      const a = await partnerActor(ctx, '파트너 구성원', MEMBER);
      await recorder.step(a, '구성원도 공연 목록과 배송 처리를 본다', async (p) => {
        await p.goto(`${URLS.partnerWeb}/products?tab=ship`);
        await p.getByRole('heading', { name: '배송·반품 처리' }).waitFor();
        await expectText(p, '송장 등록');
      }, { covers: ['partner.member.allowed'] });
      await recorder.step(a, '배송 명단 내려받기는 관리자만 할 수 있다고 알려 준다', async (p) => {
        await expectText(p, /배송 명단 내려받기는 파트너 관리자만/);
      }, { covers: ['partner.member.limits'] });
      await recorder.step(a, '예매자 명단도 관리자만 본다', async (p) => {
        await p.goto(`${URLS.partnerWeb}${SEEDED_SHOW}/settlement`);
        await p.getByRole('tab', { name: '예매자 명단' }).click();
        await expectText(p, /예매자 명단은 파트너 관리자만 볼 수 있습니다/);
      }, { covers: ['partner.member.limits'] });
      await recorder.step(a, '회차 취소 요청과 팀 계정도 열리지 않는다', async (p) => {
        await p.goto(`${URLS.partnerWeb}${SEEDED_SHOW}/cancellation`);
        await expectText(p, /파트너 관리자만/);
        await p.goto(`${URLS.partnerWeb}/settings/team`);
        await expectText(p, /파트너 관리자만/);
      }, { covers: ['partner.member.limits'] });
    },
  },
  {
    id: 'P08-register',
    app: 'partner',
    title: '새 공연을 등록하고, 반려된 것을 고쳐 판매 승인을 받는다',
    async run(ctx) {
      const { recorder, stage } = ctx;
      const a = await partnerActor(ctx, '파트너 관리자');
      const title = `[영상] 겨울 소극장 연극 ${tag()}`;
      const next = (p) => p.getByRole('button', { name: '다음', exact: true }).click();
      await recorder.step(a, '새 공연 등록을 누르고 빈 채로 넘기면 채울 칸을 알려 준다', async (p) => {
        await p.goto(`${URLS.partnerWeb}/events`);
        await p.getByRole('link', { name: '새 공연 등록' }).click();
        // 이 계정의 앞 작업이 남아 있으면 먼저 묻는다
        const fresh = p.getByRole('button', { name: '새 공연 등록' });
        await p.getByLabel(/공연명/).or(fresh).first().waitFor();
        if (await fresh.isVisible()) await fresh.click();
        await next(p);
        await expectText(p, /\d+건을 고쳐야 넘어갈 수 있습니다/);
      }, { covers: ['partner.wizard.validation'] });
      await recorder.step(a, '공연장을 찾아 고르고 아티스트와 기본 정보를 적는다', async (p) => {
        await p.getByLabel(/공연명/).fill(title);
        await p.getByRole('combobox', { name: /공연장/ }).fill('피켓');
        await p.getByRole('option', { name: /피켓 소극장/ }).click();
        await p.getByRole('combobox', { name: /아티스트/ }).fill('새벽');
        await p.getByRole('option', { name: '새벽 세 시' }).click();
        await p.getByLabel(/장르/).selectOption('연극');
        await p.getByLabel(/청소년 유해/).selectOption({ label: '해당하지 않음' });
        await p.getByLabel(/관람 연령/).selectOption({ label: '만 7세 이상' });
        await p.getByLabel(/러닝타임/).fill('90');
        await p.getByLabel(/기획사/).fill(PARTNER_NAME);
        const alias = p.getByPlaceholder('다른 이름 더하기');
        await alias.fill('Winter Play');
        await alias.press('Enter');
      }, { covers: ['partner.wizard.basic'] });
      await recorder.step(a, '설명을 서식과 함께 쓰고 포스터와 상세 이미지를 고른다', async (p) => {
        const editor = p.getByRole('textbox', { name: /공연 설명/ });
        await editor.click();
        await p.getByRole('toolbar', { name: '공연 설명 서식' }).getByRole('button', { name: '굵게' }).click();
        await p.keyboard.type('한겨울 작은 극장에서 만나는 이야기');
        const choose = async (slot, name, width, height, color) => {
          await p.getByRole('group', { name: slot }).locator('input[type=file]').first().setInputFiles({ name, mimeType: 'image/png', buffer: solidPng(width, height, color) });
          await expectText(p, name);
        };
        await choose(/^포스터/, 'poster.png', 800, 1_120, [52, 73, 94]);
        await choose(/^상세 이미지/, 'detail.png', 900, 600, [142, 68, 173]);
        for (const box of await p.getByLabel(/대체 텍스트/).all()) await box.fill('겨울 소극장 연극의 그림');
      }, { covers: ['partner.wizard.images'] });
      await recorder.step(a, '회차를 둘 두고 시각과 재입장을 정한 뒤, 하나를 뺀다', async (p) => {
        await next(p);
        const startsAt = Date.now() + 21 * 86_400_000;
        // 오픈은 다른 공연과 5분 넘게 떨어져야 해 날마다 다른 분을 고른다
        const openAt = Date.now() + 6 * 86_400_000 + (Date.now() % 600) * 60_000;
        await p.getByRole('textbox', { name: /^공연 시작/ }).first().fill(kstInput(startsAt));
        await p.getByRole('textbox', { name: /^오픈 시각/ }).first().fill(kstInput(openAt));
        await p.getByRole('switch', { name: '재입장 허용' }).first().click();
        await p.getByRole('button', { name: '회차 더하기' }).click();
        await p.getByRole('group', { name: '2회차' }).waitFor();
        await p.getByRole('button', { name: '2회차 빼기' }).click();
        await p.getByRole('group', { name: '2회차' }).waitFor({ state: 'detached' });
        await p.getByRole('switch', { name: '가상계좌 허용' }).click();
      }, { covers: ['partner.wizard.rounds', 'partner.wizard.reentry'] });
      await recorder.step(a, '여기까지 내 계정에 임시저장하고 목록으로 나온다', async (p) => {
        await p.getByRole('button', { name: '임시저장', exact: true }).click();
        await expectText(p, /계정에.*저장|임시저장/);
        await p.getByRole('link', { name: '공연 관리' }).first().click();
        await p.getByRole('link', { name: `${title} 이어서 하기` }).or(p.getByText(title)).first().waitFor();
      }, { covers: ['partner.wizard.save-draft'] });
      await recorder.step(a, '작성 중 목록에서 이어서 한다', async (p) => {
        await p.getByRole('link', { name: `${title} 이어서 하기` }).click();
        await expectText(p, '2 / 5단계');
      }, { covers: ['partner.wizard.resume', 'partner.home.drafts'] });
      await recorder.step(a, '소극장 템플릿으로 좌석맵을 시작한다', async (p) => {
        await next(p);
        await p.getByRole('button', { name: /템플릿으로 시작/ }).click();
        const d = p.getByRole('dialog', { name: '템플릿으로 시작' });
        await d.getByRole('button', { name: /소극장 · 블랙박스/ }).click();
        await d.getByLabel('목표 좌석 수').fill('120');
        await d.getByRole('region', { name: '구역별 좌석 수' }).getByRole('row').nth(1).waitFor();
        await d.getByRole('button', { name: '이 템플릿으로 만들기' }).click();
        await p.getByRole('treeitem', { name: /A구역/ }).waitFor();
      }, { covers: ['partner.wizard.seatmap', 'partner.seatmap.template', 'partner.seatmap.template-sections'] });
      await recorder.step(a, '빈 구역에 좌석을 한 번에 채운다. 실행 취소와 다시 실행도 된다', async (p) => {
        await p.getByRole('tab', { name: /좌석 채우기/ }).click();
        await p.getByRole('button', { name: '빈 구역 모두 채우기' }).click();
        const empty = p.getByRole('treeitem', { name: 'A구역 0석' });
        await empty.waitFor({ state: 'detached' });
        await p.getByRole('button', { name: '실행 취소' }).click();
        await empty.waitFor();
        await p.getByRole('button', { name: '다시 실행' }).click();
        await empty.waitFor({ state: 'detached' });
      }, { covers: ['partner.seatmap.fill', 'partner.seatmap.undo'] });
      await recorder.step(a, '팬이 볼 모습을 미리 본다', async (p) => {
        await p.getByRole('tab', { name: '미리보기' }).click();
        await p.getByRole('img', { name: /좌석맵 미리보기/ }).waitFor();
        await p.getByRole('group', { name: '미리보기 배율' }).getByRole('button', { name: '확대' }).click();
      }, { covers: ['partner.seatmap.preview'] });
      await recorder.step(a, '판매 방식을 확인하고 공연을 등록한다', async (p) => {
        await next(p);
        await p.getByRole('radio', { name: /자동 배정/ }).check();
        await expectText(p, '배정 기준 고지 미리보기');
        await p.getByRole('radio', { name: /직접 선택/ }).check();
        await p.getByRole('button', { name: '1인 한도 1매 줄이기' }).click();
        await p.getByRole('button', { name: '공연 등록', exact: true }).click();
        await expectText(p, '공연을 초안으로 등록했습니다', { timeoutMs: 45_000 });
        await expectText(p, '좌석맵과 가격 등급을 저장했습니다.', { timeoutMs: 45_000 });
        await expectGone(p, '올리는 중', { timeoutMs: 45_000 });
      }, { covers: ['partner.wizard.policy', 'partner.wizard.register', 'partner.wizard.assign-notice'] });
      const [{ id }] = stage.rows('core', `select id from production where title = '${title}'`);

      await recorder.step(a, '판매 승인을 요청하려 하면 입장 게이트가 빠졌다고 알려 준다', async (p) => {
        await p.goto(`${URLS.partnerWeb}/events/${id}/sale-review`);
        await expectText(p, '입장 게이트를 채워야 승인을 요청할 수 있습니다');
        await p.getByRole('link', { name: '좌석맵 고치기' }).first().click();
        await p.getByRole('treeitem', { name: /A구역/ }).waitFor();
      }, { covers: ['partner.review.validation'] });
      await recorder.step(a, '구역마다 입장 게이트를 적고 좌석맵을 저장한다', async (p) => {
        const names = await p.getByRole('treeitem', { level: 1 }).filter({ hasText: '구역' }).all();
        for (const item of names) {
          await item.click();
          await p.getByLabel('입장 게이트').fill('정문');
          await p.getByLabel('입장 게이트').press('Enter');
        }
        await p.getByRole('button', { name: '좌석맵 저장' }).click();
        await expectText(p, /\d{2}:\d{2}에 저장함/);
      }, { covers: ['partner.seatmap.section', 'partner.seatmap.save'] });
      const request = async (p) => {
        await p.goto(`${URLS.partnerWeb}/events/${id}/sale-review`);
        await expectText(p, /휠체어석 \d+석 · 기준 \d+석 이상/);
        await p.getByRole('checkbox', { name: /휠체어석의 수와 위치/ }).check();
        await p.getByLabel(/기준보다 적은 이유/).selectOption({ label: '공연장이 휠체어석 설치 권장 시설입니다' });
        await p.getByRole('button', { name: '판매 승인 요청', exact: true }).click();
        await p.getByRole('button', { name: '판매 승인 요청 보내기' }).click();
        await expectText(p, /운영자가 판매자 정보·회차·규모·판매 정책을 확인하고 있습니다/);
      };
      await recorder.step(a, '판매자 정보와 휠체어석을 확인하고 판매 승인을 요청한다', request, { covers: ['partner.review.request', 'partner.review.wheelchair'] });

      const op = await adminActor(ctx, '관제 운영자', 'v-operator');
      ctx.cleanup(() => signOutAdmin(op.admin));
      await recorder.step(op, '운영자가 내용을 보고 무엇을 고칠지 적어 반려한다', async (p) => {
        await p.goto(`${URLS.console}/sale-reviews/${id}`);
        await expectText(p, title);
        await p.getByRole('button', { name: '반려', exact: true }).last().click();
        const d = p.getByRole('alertdialog');
        await d.getByLabel(/반려 사유/).fill('안내 사항에 늦게 도착한 관객의 입장 방법을 적어 주세요.');
        await d.getByRole('button', { name: '반려', exact: true }).click();
        await d.waitFor({ state: 'detached' });
      }, { covers: ['console.sale.review', 'console.sale.reject'] });
      await recorder.step(a, '파트너가 반려된 까닭을 보고 안내 사항을 고친다', async (p) => {
        await p.goto(`${URLS.partnerWeb}/events/${id}/edit`);
        await expectText(p, /늦게 도착한 관객의 입장 방법/);
        await p.getByLabel(/안내 사항/).fill('공연이 시작되면 안내에 따라 뒷문으로 들어갑니다.');
        await p.getByRole('button', { name: '저장', exact: true }).click();
        await expectText(p, '저장했습니다');
      }, { covers: ['partner.review.rejected', 'partner.edit.fields'] });
      await recorder.step(a, '다시 판매 승인을 요청한다', request, { covers: ['partner.review.request'] });
      await recorder.step(op, '운영자가 회차 규모를 정하고 판매를 승인한다', async (p) => {
        await p.reload();
        await expectText(p, title);
        await p.getByRole('radio', { name: /소형/ }).first().check();
        await p.getByRole('button', { name: '판매 승인', exact: true }).last().click();
        const d = p.getByRole('alertdialog').or(p.getByRole('dialog')).last();
        await d.getByRole('button', { name: '판매 승인', exact: true }).click();
        await d.waitFor({ state: 'detached' });
      }, { covers: ['console.sale.approve'] });
      await recorder.step(a, '파트너 화면에도 판매 승인이 끝났다고 나온다', async (p) => {
        await p.goto(`${URLS.partnerWeb}/events/${id}/sale-review`);
        await expectText(p, '판매 승인이 끝났습니다.');
      }, { covers: ['partner.review.approved'] });
    },
  },
  {
    id: 'P09-webhook-receiver',
    app: 'partner',
    title: '웹훅이 우리 서버에 닿는지 시험하고 실패한 것을 다시 보낸다',
    waitsFor: '웹훅 수신 서버 대역(localhost:28926, ADR-0728)',
    async run(ctx) {
      const { recorder } = ctx;
      const a = await partnerActor(ctx, '파트너 관리자');
      const dev = await recorder.actor('파트너 회사의 개발자');
      const RECEIVER = 'http://localhost:28926/';
      let secret;
      const register = async (p, path) => {
        await p.getByRole('button', { name: '새 웹훅 추가' }).click();
        await p.getByLabel('웹훅 주소 (필수)').fill(`https://webhook.receiver.example/${path}`);
        const answered = p.waitForResponse((r) => r.url().endsWith('/webhook-endpoints') && r.request().method() === 'POST');
        await p.getByRole('button', { name: '웹훅 등록' }).click();
        secret = (await (await answered).json()).secret;
        // 비밀은 화면에 한 번 보인다. 영상에서는 흐린다
        await p.getByText(/^whsec_/).first().evaluate((e) => e.setAttribute('data-walkthrough-secret', '')).catch(() => {});
        await p.getByRole('button', { name: '비밀을 확인했습니다' }).click();
      };
      await recorder.step(a, '우리 회사 서버의 주소를 등록하고 시험 웹훅을 보낸다', async (p) => {
        await p.goto(`${URLS.partnerWeb}/settings/webhooks`);
        await register(p, `orders-${tag()}`);
        await p.getByRole('button', { name: '시험 웹훅 보내기' }).click();
        await p.getByRole('region', { name: '보낸 이벤트와 재시도 표' }).getByText('성공').first().waitFor({ timeout: 45_000 });
      }, { covers: ['partner.webhook.test', 'partner.webhook.log'] });
      await recorder.step(dev, '개발자가 받은 내용을 보고 서명이 맞는지 확인한다', async (p) => {
        await p.goto(RECEIVER);
        const field = p.getByRole('textbox').first();
        await field.evaluate((e) => e.setAttribute('data-walkthrough-secret', ''));
        await field.fill(secret);
        await field.press('Enter');
        await expectText(p, '서명이 맞습니다');
      }, { covers: ['partner.webhook.test'] });
      await recorder.step(a, '서버가 실패로 답하면 실패로 남는다. 실패한 것만 골라 다시 보낸다', async (p) => {
        await register(p, `orders-${tag()}/fail`);
        await p.getByRole('button', { name: '시험 웹훅 보내기' }).click();
        await p.getByRole('group', { name: '발송 상태로 거르기' }).getByRole('button', { name: '재시도 중' }).click();
        await p.getByRole('button', { name: '다시 보내기' }).first().click();
        await expectText(p, /webhook-id로 다시 보냅니다|다시 보냈습니다/);
      }, { covers: ['partner.webhook.resend', 'partner.webhook.log'] });
      await recorder.step(a, '서명 비밀을 새로 만든다. 옛 비밀은 24시간 함께 쓸 수 있다', async (p) => {
        await p.getByRole('button', { name: '서명 비밀 재발급' }).click();
        await p.getByRole('button', { name: '새 비밀 만들기' }).click();
        await p.getByText(/^whsec_/).first().evaluate((e) => e.setAttribute('data-walkthrough-secret', '')).catch(() => {});
        await expectText(p, /까지 함께 유효합니다/);
      }, { covers: ['partner.webhook.rotate'] });
    },
  },
  {
    id: 'P10-reserved',
    app: 'partner',
    title: '좌석을 빼 두었다가 초대권으로 쓰고, 남은 것은 판매로 돌린다',
    async run(ctx) {
      const { recorder } = ctx;
      const a = await partnerActor(ctx, '파트너 관리자');
      const show = await ownShow(ctx, a, '유보석과 초대권');
      const row = (p) => p.getByRole('region', { name: '유보석 표' });
      await recorder.step(a, '일반 판매에서 좌석 네 석을 빼 둔다', async (p) => {
        await p.goto(`${URLS.partnerWeb}/events/${show.productionId}/reserved-seats`);
        await p.getByRole('button', { name: '좌석 유보하기' }).click();
        const d = p.getByRole('dialog', { name: '좌석 유보하기' });
        const seats = d.getByRole('list', { name: '구역의 좌석' }).getByRole('checkbox');
        for (let i = 0; i < 4; i += 1) await seats.nth(i).check();
        await d.getByRole('button', { name: '4석 유보하기' }).click();
        await row(p).getByRole('checkbox').nth(4).waitFor();
      }, { covers: ['partner.reserved.reserve'] });
      await recorder.step(a, '한 석을 손님에게 초대권으로 발행하고 받는 사람을 확인한다', async (p) => {
        await row(p).getByRole('checkbox').nth(1).check();
        await p.getByRole('button', { name: '초대권 발행' }).click();
        const d = p.getByRole('dialog', { name: /초대권 1장 발행/ });
        await d.getByLabel('받는 사람 이름').fill('영상 손님');
        await d.getByRole('button', { name: '발행하기' }).click();
        await d.waitFor({ state: 'hidden' });
        await p.getByRole('button', { name: '받는 사람 보기' }).click();
        await expectText(p, '영상 손님');
      }, { covers: ['partner.reserved.invite', 'partner.reserved.invite-names'] });
      await recorder.step(a, '초대권을 거두면 좌석은 유보석으로 남는다', async (p) => {
        await p.getByRole('button', { name: /초대권 거두기$/ }).first().click();
        await p.getByRole('dialog', { name: '초대권을 거둡니다' }).getByRole('button', { name: '거두기' }).click();
        await expectText(p, /초대권을 거뒀습니다/);
      }, { covers: ['partner.reserved.invite-cancel'] });
      await recorder.step(a, '유보석 한 석을 판매로 돌린다', async (p) => {
        await row(p).getByRole('checkbox').nth(2).check();
        await p.getByRole('button', { name: '풀기', exact: true }).click();
        await p.getByRole('dialog', { name: /유보석 1석을 풉니다/ }).getByRole('button', { name: '풀기' }).click();
        await p.getByRole('region', { name: '유보석 3석' }).waitFor();
      }, { covers: ['partner.reserved.release'] });
    },
  },
  {
    id: 'P11-staff',
    app: 'partner',
    title: '현장 스태프를 부르고 매표소 판매를 켠다',
    async run(ctx) {
      const { recorder } = ctx;
      const a = await partnerActor(ctx, '파트너 관리자');
      const show = await ownShow(ctx, a, '현장 준비');
      const email = `v-gate-${tag()}@peaket.test`;
      await recorder.step(a, '이메일 모양이 틀린 줄이 있으면 아무도 초대하지 않는다', async (p) => {
        await p.goto(`${URLS.partnerWeb}/events/${show.productionId}/staff`);
        await p.getByRole('tab', { name: '스태프' }).click();
        await p.getByLabel(/초대할 이메일/).fill(`${email}\n틀린주소`);
        await p.getByRole('button', { name: '초대 보내기' }).click();
        await expectText(p, /아무도 초대하지 않았습니다/);
      }, { covers: ['partner.staff.invite'] });
      await recorder.step(a, '고쳐서 보내면 명단에 초대 중으로 보인다', async (p) => {
        await p.getByLabel(/초대할 이메일/).fill(email);
        await p.getByRole('button', { name: '초대 보내기' }).click();
        await p.getByRole('button', { name: '재발송' }).first().waitFor();
      }, { covers: ['partner.staff.invite'] });
      await recorder.step(a, '초대를 거둔다', async (p) => {
        await p.getByRole('button', { name: '권한 해제' }).first().click();
        await p.getByRole('alertdialog').or(p.getByRole('dialog')).last().getByRole('button', { name: '권한 해제' }).click();
        await expectText(p, /해제/);
      }, { covers: ['partner.staff.revoke'] });
      await recorder.step(a, '현장 운영에서 준비 점검과 구역별 입장을 본다', async (p) => {
        await p.getByRole('tab', { name: '현장 운영' }).click();
        await expectText(p, '준비 점검(입장 30분 전)');
        await p.getByText('스캐너 기기 등록·배치·교체 방법').click();
      }, { covers: ['partner.ops.view', 'partner.ops.device-guide'] });
      await recorder.step(a, '이 회차의 재입장을 허용으로 바꾼다', async (p) => {
        await p.getByRole('button', { name: '재입장 정책 바꾸기' }).click();
        await p.getByRole('button', { name: '재입장 허용으로 바꾸기' }).click();
        await expectText(p, /재입장 허용으로 바꿨습니다/);
      }, { covers: ['partner.ops.reentry'] });
      await recorder.step(a, '매표소 판매를 켰다가 끈다', async (p) => {
        await p.getByRole('tab', { name: '매표소' }).click();
        const toggle = p.getByRole('switch', { name: '이 회차에서 매표소 판매' });
        await toggle.click();
        await p.getByRole('button', { name: '매표소 판매 켜기' }).click();
        await p.waitForFunction(() => document.querySelector('input[role=switch]')?.checked === true);
        await toggle.click();
        await p.waitForFunction(() => document.querySelector('input[role=switch]')?.checked === false);
      }, { covers: ['partner.boxoffice.toggle'] });
    },
  },
  ...commerce,
  ...events,
  ...more,
];
