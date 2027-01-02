// 관제의 운영 업무: 로그인과 내 계정, 계정 관리, 파트너사, 기기, 공지와 알림 문구, 검색 이름, 공연 그림
import { lit, URLS } from '../../../flows/lib/stage.mjs';
import { loginAdmin, signOutAdmin } from '../../../flows/lib/admin.mjs';
import { solidPng } from '../../../flows/lib/event.mjs';
import { addPasskey, adminEmail, adminSecrets, freshCode, untilNextCode } from '../../lib/actors.mjs';
import { consoleActor, ownShow, tag, WHO } from '../../lib/consoles.mjs';
import { loginOnScreen, reauthOnScreen } from '../../lib/console-ui.mjs';
import { expectGone, expectText } from '../../lib/expect.mjs';
import { acceptInvitation, keepAccount, mailLink, newAdminEmail, newPassword, setupKeyOf } from '../../lib/new-admin.mjs';
import { SCREEN } from '../../lib/recorder.mjs';

/** 만들고 바꾸고 지우는 장면에만 쓰는 운영자 계정 */
const DISPOSABLE = 'v-disposable-ops';
const at = (path) => `${URLS.console}${path}`;
const dialog = (p) => p.getByRole('dialog').or(p.getByRole('alertdialog')).last();
const idOf = (stage, key) => stage.secrets.accounts[key].id;

export default [
  {
    id: 'C06-unlock',
    app: 'console',
    title: '사람 확인에 동의하지 않고 이메일로 확인해 로그인한다',
    // 비밀번호를 거듭 틀려 사람 확인이 걸린 운영자 계정이 있어야 찍는다
    async run({ recorder, stage }) {
      const key = WHO.operator;
      const email = adminEmail(stage, key);
      const { password } = adminSecrets(stage, key);
      const startedAt = Date.now();
      const a = await recorder.actor('관제 운영자');
      await recorder.step(a, '비밀번호를 맞게 넣어도 사람 확인을 묻는다. 동의하지 않고 이메일로 확인하는 길을 고른다', async (p) => {
        await p.goto(at('/login'));
        await p.getByRole('textbox', { name: /이메일/ }).fill(email);
        await p.locator('input[type=password]').fill(password);
        await p.getByRole('button', { name: /^다음/ }).click();
        await p.getByRole('button', { name: '동의하지 않고 이메일로 확인하기' }).click();
        await expectText(p, /링크/);
      }, { covers: ['console.unlock'] });
      const link = await mailLink(stage, email, 'UNLOCK_LINK', { after: startedAt });
      await untilNextCode(stage, key);
      await recorder.step(a, '메일의 링크를 열고 인증 앱 코드를 넣으면 풀린다', async (p) => {
        await p.goto(link);
        await p.getByLabel('인증 앱의 6자리 코드').fill(await freshCode(stage, key));
        await p.getByRole('button', { name: '잠금 풀기' }).click();
        await expectText(p, '잠금을 풀었습니다');
      }, { covers: ['console.unlock'] });
      await untilNextCode(stage, key);
      await recorder.step(a, '이제 로그인하면 콘솔이 열린다', async (p) => {
        await p.goto(at('/login'));
        await loginOnScreen(p, stage, key, { email, password });
        await p.getByRole('navigation').first().waitFor();
      }, { covers: ['console.unlock'] });
    },
  },
  {
    id: 'C30-accounts',
    app: 'console',
    title: '운영자를 초대하고 역할을 바꾸고, 다 쓴 계정을 지운다',
    async run(ctx) {
      const { recorder, stage } = ctx;
      const email = newAdminEmail('ops');
      const startedAt = Date.now();
      const lead = await consoleActor(ctx, '총괄 책임자', WHO.lead);
      await recorder.step(lead, '계정을 상태로 걸러 보고 새 운영자를 초대한다', async (p) => {
        await p.goto(at('/accounts'));
        await p.getByLabel('상태', { exact: true }).selectOption({ label: '활성' });
        await p.getByRole('button', { name: '초대 보내기' }).click();
        const d = dialog(p);
        await d.getByLabel(/업무용? 이메일/).fill(email);
        await d.getByRole('textbox').nth(1).fill('영상 새 운영자');
        await d.getByLabel(/역할/).selectOption({ label: '운영자' });
        await d.getByRole('button', { name: /초대/ }).last().click();
        await reauthOnScreen(p, stage, WHO.lead);
        await expectText(p, /초대/);
      }, { covers: ['console.accounts.list', 'console.accounts.invite'] });
      const link = await mailLink(stage, email, 'INVITATION', { after: startedAt });
      const invited = await recorder.actor('새 운영자');
      await acceptInvitation({ actor: invited, stage, key: DISPOSABLE, email, role: 'operator', link, step: (title, act) => recorder.step(invited, title, act, { covers: ['console.invite.accept'] }) });
      const row = (p) => p.getByRole('button', { name: '영상 새 운영자' }).first().click();
      await untilNextCode(stage, WHO.lead);
      await recorder.step(lead, '새 운영자의 역할을 열람자로 바꾼다', async (p) => {
        await p.reload();
        await row(p);
        await p.getByRole('button', { name: '역할 바꾸기' }).click();
        const d = dialog(p);
        await d.getByLabel(/바꿀 역할/).selectOption({ label: '열람자' });
        await d.getByLabel(/바꾸는 사유/).fill('영상 촬영: 담당 업무 변경');
        await d.getByRole('button', { name: /역할 바꾸/ }).click();
        await reauthOnScreen(p, stage, WHO.lead);
        await expectText(p.getByRole('region', { name: '계정 상세' }), '열람자');
      }, { covers: ['console.accounts.role', 'console.accounts.history'] });
      await untilNextCode(stage, WHO.lead);
      await recorder.step(lead, '개인정보 보호책임자로 지정했다가 거둔다', async (p) => {
        await p.getByRole('button', { name: '영상 총괄 나' }).first().click();
        await p.getByRole('button', { name: '지정 관리' }).click();
        const d = dialog(p);
        await d.getByRole('radio').and(p.locator(':enabled')).first().check();
        await d.getByPlaceholder(/지정 문서/).fill('영상 촬영용 지정 문서 2027-01');
        await d.getByRole('button', { name: '지정하기' }).click();
        await reauthOnScreen(p, stage, WHO.lead);
        await d.getByRole('button', { name: '지정 거두기' }).first().click();
        await expectText(p.getByRole('region', { name: '권한 이력' }), /지정/);
      }, { covers: ['console.accounts.designate'] });
      await recorder.step(lead, '새 운영자의 로그인을 모두 끊는다', async (p) => {
        await row(p);
        await p.getByRole('button', { name: '모든 세션 강제 종료' }).click();
        await dialog(p).getByRole('button', { name: '강제 종료' }).click();
        await expectText(p, /활성 세션 0개|로그인한 세션이 없습니다/);
      }, { covers: ['console.accounts.sessions'] });
      await recorder.step(lead, '인증 앱을 잃어버렸다고 해 다시 초대한다', async (p) => {
        await p.getByRole('button', { name: '재초대(분실)' }).click();
        const d = dialog(p);
        await d.getByRole('textbox').fill('영상 촬영: 휴대폰 분실, 영상 통화로 본인 확인');
        await d.getByRole('button', { name: /재초대|초대/ }).last().click();
        await expectText(p, /초대됨|다시 초대/);
      }, { covers: ['console.accounts.reinvite'] });
      await recorder.step(lead, '다 쓴 계정을 지운다', async (p) => {
        await p.getByRole('button', { name: '계정 삭제' }).click();
        const d = dialog(p);
        await d.getByRole('textbox').fill('영상 촬영: 담당자 퇴사');
        await d.getByRole('button', { name: /삭제/ }).last().click();
        await expectText(p, /삭제/);
      }, { covers: ['console.accounts.remove'] });
    },
  },
  {
    id: 'C31-me',
    app: 'console',
    title: '내 계정의 비밀번호와 패스키, 인증 앱을 바꾸고 화면을 맞춘다',
    async run(ctx) {
      const { recorder, stage } = ctx;
      const key = WHO.viewer;
      const a = await consoleActor(ctx, '열람자', key);
      await recorder.step(a, '계정 메뉴에서 내 계정을 열고 밝은 화면과 어두운 화면을 바꿔 본다', async (p) => {
        await p.goto(at('/me'));
        const theme = p.getByRole('group', { name: '화면 테마' });
        for (const choice of (await theme.getByRole('button').all()).slice(0, 2)) await choice.click();
        await p.getByRole('heading', { name: '보안 설정과 로그인한 기기' }).waitFor();
      }, { covers: ['console.me.security', 'console.shell.theme', 'console.shell.account-menu'] });
      await untilNextCode(stage, key);
      const next = newPassword();
      await recorder.step(a, '비밀번호를 바꾼다', async (p) => {
        await p.getByRole('button', { name: '비밀번호 바꾸기' }).click();
        await p.getByLabel('지금 비밀번호', { exact: true }).fill(adminSecrets(stage, key).password);
        for (const box of await p.getByLabel(/^새 비밀번호/).all()) await box.fill(next);
        const code = p.getByLabel(/인증 앱.*코드/);
        if (await code.isVisible()) await code.fill(await freshCode(stage, key));
        await p.getByRole('button', { name: /비밀번호 바꾸기|바꾸기/ }).last().click();
        await expectText(p, /비밀번호를 바꿨습니다/);
        keepAccount(stage, key, { ...stage.secrets.accounts[key], password: next, passkey: stage.secrets.passkeys[key] });
      }, { covers: ['console.me.password'] });
      await untilNextCode(stage, key);
      await recorder.step(a, '보안 열쇠를 패스키로 하나 더 등록했다가 지운다', async (p) => {
        await addPasskey(a, null, { transport: 'usb' });
        await p.getByRole('button', { name: '패스키 등록' }).click();
        await reauthOnScreen(p, stage, key);
        const remove = p.getByRole('button', { name: /패스키 지우기$/ });
        await remove.nth(1).waitFor();
        await remove.last().click();
        await dialog(p).getByRole('button', { name: /지우기/ }).click();
        await remove.nth(1).waitFor({ state: 'detached' });
      }, { covers: ['console.me.passkey'] });
      await untilNextCode(stage, key);
      await recorder.step(a, '복구 코드를 새로 만들어 보관한다', async (p) => {
        await p.getByRole('button', { name: '복구 코드 다시 만들기' }).click();
        await reauthOnScreen(p, stage, key);
        const codes = await p.getByRole('list', { name: '복구 코드' }).getByRole('listitem').allInnerTexts();
        // 옛 코드는 이 순간 못 쓰게 된다
        keepAccount(stage, key, { ...stage.secrets.accounts[key], recoveryCodes: codes.map((c) => c.trim()), passkey: stage.secrets.passkeys[key] });
      }, { covers: ['console.me.recovery'] });
      await untilNextCode(stage, key);
      const elsewhere = await loginAdmin(stage, key);
      ctx.cleanup(() => signOutAdmin(elsewhere).catch(() => undefined));
      await recorder.step(a, '다른 기기의 로그인을 끊는다', async (p) => {
        await p.reload();
        const sessions = p.getByRole('region', { name: '보안 설정과 로그인한 기기' });
        const end = sessions.getByRole('button', { name: /끊기|로그아웃시키기|강제 종료/ });
        await end.first().click();
        await end.first().waitFor({ state: 'detached' });
      }, { covers: ['console.me.sessions'] });
      await recorder.step(a, '단축키 안내를 보고, 없는 주소를 열면 돌아갈 길을 알려 준다', async (p) => {
        await p.goto(at('/dashboard'));
        await p.getByRole('button', { name: /계정 메뉴/ }).click();
        await p.getByRole('menuitem', { name: '단축키 안내' }).or(p.getByRole('button', { name: '단축키 안내' })).first().click();
        await expectText(dialog(p), /단축키/);
        await p.keyboard.press('Escape');
        await p.goto(at('/no-such-page'));
        await expectText(p, /찾을 수 없습니다|없는 주소/);
      }, { covers: ['console.shell.shortcuts', 'console.shell.not-found'] });
    },
  },
  {
    id: 'C48-recovery',
    app: 'console',
    title: '인증 앱 없이 복구 코드로 로그인해 인증 앱을 다시 등록하고, 한 글자 단축키를 켠다',
    async run({ recorder, stage }) {
      const key = WHO.viewer;
      const a = await recorder.actor('열람자');
      await addPasskey(a, adminSecrets(stage, key).passkey);
      const keep = (changes) => keepAccount(stage, key, { ...stage.secrets.accounts[key], ...changes, passkey: stage.secrets.passkeys[key] });
      await recorder.step(a, '인증 앱이 든 휴대폰이 없어 복구 코드로 로그인한다', async (p) => {
        const [code, ...rest] = stage.secrets.accounts[key].recoveryCodes;
        await p.goto(at('/login'));
        await p.getByRole('textbox', { name: /이메일/ }).fill(adminEmail(stage, key));
        await p.locator('input[type=password]').fill(adminSecrets(stage, key).password);
        await p.getByRole('button', { name: /^다음/ }).click();
        await p.getByRole('button', { name: '복구 코드로 로그인' }).click();
        const field = p.getByLabel('복구 코드', { exact: true });
        await field.evaluate((e) => e.setAttribute('data-walkthrough-secret', ''));
        await field.fill(code);
        await p.getByRole('button', { name: /로그인$/ }).last().click();
        await p.getByRole('navigation').first().waitFor();
        keep({ recoveryCodes: rest });
      }, { covers: ['console.login.recovery'] });
      await untilNextCode(stage, key);
      await recorder.step(a, '새 휴대폰의 인증 앱으로 바꾸려고 다시 인증하고 QR을 받는다', async (p) => {
        await p.goto(at('/me'));
        const answered = p.waitForResponse((r) => r.url().endsWith('/totp-enrollments') && r.request().method() === 'POST');
        await p.getByRole('button', { name: '인증 앱 다시 등록' }).click();
        await reauthOnScreen(p, stage, key);
        keep({ totpSeed: setupKeyOf(await (await answered).json()) });
      }, { covers: ['console.me.totp'] });
      await untilNextCode(stage, key);
      await recorder.step(a, '새 인증 앱의 코드를 넣으면 끝나고 새 복구 코드를 받는다', async (p) => {
        const d = p.getByRole('dialog', { name: '인증 앱 다시 등록' });
        await d.getByLabel(/새로 등록한 인증 앱의 6자리 코드/).fill(await freshCode(stage, key));
        const answered = p.waitForResponse((r) => r.url().endsWith('/totp-confirmations') && r.request().method() === 'POST');
        await d.getByRole('button', { name: '인증 앱 등록을 마칩니다' }).click();
        const { recoveryCodes } = await (await answered).json();
        keep({ recoveryCodes });
        const codes = p.getByRole('dialog', { name: '복구 코드' });
        await codes.getByRole('checkbox').check();
        await codes.getByRole('button', { name: '닫기' }).click();
      }, { covers: ['console.me.totp'] });
      await recorder.step(a, '한 글자 단축키를 켜고 물음표를 눌러 안내를 연다', async (p) => {
        await p.getByRole('switch', { name: /한 글자 단축키/ }).or(p.getByRole('checkbox', { name: /한 글자 단축키/ })).first().click();
        await p.getByRole('heading', { name: '내 계정' }).click();
        await p.keyboard.press('?');
        await expectText(dialog(p), /단축키/);
        await p.keyboard.press('Escape');
      }, { covers: ['console.me.shortcuts'] });
    },
  },
  {
    id: 'C32-phone',
    app: 'console',
    title: '휴대폰에서는 보고 확인하는 일만 한다',
    async run(ctx) {
      const { recorder } = ctx;
      const a = await consoleActor(ctx, '총괄 책임자', WHO.lead, { size: SCREEN.phone });
      await recorder.step(a, '휴대폰에서 대시보드와 승인 대기를 본다', async (p) => {
        await p.goto(at('/dashboard'));
        await expectText(p, '중앙 관제 대시보드');
        await p.goto(at('/commands'));
        await p.getByRole('button', { name: '자동화 정지' }).waitFor();
      }, { covers: ['console.shell.phone', 'console.shell.badges'] });
      await recorder.step(a, '고치는 일은 큰 화면에서 하라고 알려 준다', async (p) => {
        await p.goto(at('/notices'));
        await expectText(p, /태블릿이나 데스크톱에서/);
      }, { covers: ['console.shell.phone'] });
    },
  },
  {
    id: 'C34-partners',
    app: 'console',
    title: '새 파트너사를 등록하고 사업자를 확인하고, 계약 조건을 바꾼다',
    async run(ctx) {
      const { recorder, stage } = ctx;
      const name = `영상공연기획 ${tag()}`;
      const op = await consoleActor(ctx, '관제 운영자', WHO.operator);
      const lead = await consoleActor(ctx, '총괄 책임자', WHO.lead);
      await recorder.step(op, '파트너사의 정보와 수수료율을 적어 등록한다(사업자 정보는 지어낸 값)', async (p) => {
        await p.goto(at('/partners'));
        await p.getByRole('button', { name: '파트너사 등록' }).click();
        const values = { 상호: name, 사업자등록번호: '000-00-00000', 대표자: '가상인', '사업장 주소': '서울특별시 예시구 시험로 2', '사업장 전화번호': '02-0000-0000', '사업장 이메일': 'office@example.com', '중개수수료율(%)': '10', '계약 보증(%)': '10' };
        for (const [label, value] of Object.entries(values)) await p.getByLabel(label).first().fill(value);
        await p.getByLabel('보증 종류').selectOption({ label: '보증금' });
        await p.getByRole('button', { name: '등록', exact: true }).click();
        await expectText(p, name);
      }, { covers: ['console.partner.create'] });
      await recorder.step(op, '상호로 찾아 사업자를 확인했다고 남긴다', async (p) => {
        await p.goto(at('/partners'));
        await p.getByRole('searchbox', { name: '상호 검색' }).fill(name);
        await p.getByRole('button', { name }).click();
        await p.getByRole('tab', { name: '판매자 정보' }).click();
        await p.getByRole('button', { name: '확인했습니다' }).click();
        await p.getByRole('button', { name: '확인했습니다' }).waitFor({ state: 'detached' });
      }, { covers: ['console.partner.search', 'console.partner.verify'] });
      await recorder.step(op, '결제사 등록 상태와 공연정보 전송 기록을 본다', async (p) => {
        await p.getByRole('tab', { name: '결제사 등록' }).click();
        await expectText(p, /결제사 지급대행 등록/);
        await p.getByRole('tab', { name: /공연정보 전송|KOPIS/ }).click();
        await expectText(p, /전송/);
      }, { covers: ['console.partner.pg', 'console.partner.kopis'] });
      await recorder.step(op, '수수료율을 8%로 낮추자고 요청한다', async (p) => {
        await p.getByRole('tab', { name: /계약/ }).click();
        await p.getByRole('button', { name: '변경 요청', exact: true }).click();
        await p.getByLabel(/수수료율\(%\)/).fill('8');
        await p.getByLabel(/변경 사유/).fill('영상 촬영: 연간 계약 갱신');
        await p.getByRole('button', { name: '변경 요청 보내기' }).click();
        await p.getByRole('link', { name: '승인 업무 보기' }).first().waitFor();
      }, { covers: ['console.partner.contract'] });
      const [{ id }] = stage.rows('ops', `select id from approval_request where requested_by = ${lit(idOf(stage, WHO.operator))} order by created_at desc limit 1`);
      await untilNextCode(stage, WHO.lead);
      await recorder.step(lead, '총괄 책임자가 바뀌는 조건을 보고 승인한다', async (p) => {
        await p.goto(at(`/cs/approvals/${id}`));
        await expectText(p, /8%/);
        await p.getByRole('button', { name: /승인/ }).last().click();
        await reauthOnScreen(p, stage, WHO.lead);
        await expectText(p, /실행했습니다|완료|승인했습니다/, { timeoutMs: 30_000 });
      }, { covers: ['console.appr.contract'] });
    },
  },
  {
    id: 'C35-devices',
    app: 'console',
    title: '스캐너 기기를 등록하고, 잃어버린 기기를 폐기한다',
    async run(ctx) {
      const { recorder } = ctx;
      const name = `영상 게이트 ${tag()}`;
      const a = await consoleActor(ctx, '관제 운영자', WHO.operator);
      await recorder.step(a, '기기 이름과 파트너를 정해 등록하면 한 번 쓰는 등록 코드가 나온다', async (p) => {
        await p.goto(at('/scanner-devices'));
        await p.getByRole('button', { name: '기기 등록하기' }).click();
        const d = dialog(p);
        await d.getByLabel(/기기 이름/).fill(name);
        await d.getByLabel(/배정 파트너/).selectOption({ label: '(주)스텔라엔터테인먼트' });
        await d.getByRole('button', { name: '등록', exact: true }).click();
        await p.getByRole('img', { name: /등록 코드 QR/ }).waitFor();
      }, { covers: ['console.device.register'] });
      await recorder.step(a, '코드를 놓쳐 새로 만든다', async (p) => {
        await p.getByRole('button', { name: '새 코드 만들기' }).click();
        await p.getByRole('img', { name: /등록 코드 QR/ }).waitFor();
      }, { covers: ['console.device.reissue'] });
      await recorder.step(a, '파트너와 상태로 걸러 기기를 찾는다', async (p) => {
        await p.getByLabel('파트너', { exact: true }).selectOption({ label: '(주)스텔라엔터테인먼트' });
        await p.getByLabel('상태', { exact: true }).selectOption({ label: '사용 중' });
        await p.getByRole('button', { name }).click();
      }, { covers: ['console.device.filter'] });
      await recorder.step(a, '잃어버렸다고 해 바로 폐기한다. 그 기기로는 더 찍을 수 없다', async (p) => {
        await p.getByRole('button', { name: '즉시 폐기' }).click();
        const d = dialog(p);
        await d.getByRole('textbox').fill('영상 촬영: 공연장에서 분실');
        await d.getByRole('button', { name: '폐기합니다' }).click();
        await expectText(p, /폐기됨|폐기했습니다/);
      }, { covers: ['console.device.revoke'] });
    },
  },
  {
    id: 'C36-notices',
    app: 'console',
    title: '대기실 문구를 승인받고, 파트너에게 급한 소식을 보내고, 첫 화면을 꾸민다',
    async run(ctx) {
      const { recorder, stage } = ctx;
      const templateId = `video-${tag()}`;
      const show = await ownShow(ctx, '첫 화면에 걸 공연');
      const op = await consoleActor(ctx, '관제 운영자', WHO.operator);
      const lead = await consoleActor(ctx, '총괄 책임자', WHO.lead);
      const partner = await consoleActor(ctx, '파트너 관리자', WHO.partnerAdmin);
      await recorder.step(op, '대기실에 띄울 문구를 네 언어로 적어 승인을 요청한다', async (p) => {
        await p.goto(at('/notices'));
        await p.getByRole('button', { name: '새 템플릿 작성' }).click();
        await p.locator('[name=template-title]').fill('영상 촬영 안내');
        await p.locator('[name=template-id]').fill(templateId);
        for (const [lang, text] of Object.entries({ ko: '입장이 조금 늦어지고 있습니다. 순서는 그대로입니다.', en: 'Entry is slightly delayed. Your place is kept.', ja: '入場が少し遅れています。順番はそのままです。', zh: '入场稍有延迟，您的顺序保持不变。' })) await p.locator(`[name^=template-${lang}]`).first().fill(text);
        await p.getByRole('button', { name: '저장하고 승인 요청하기' }).click();
        await expectText(p.getByRole('row').filter({ hasText: templateId }), '검토 중');
      }, { covers: ['console.notice.template', 'console.notice.lobby'] });
      await untilNextCode(stage, WHO.lead);
      await recorder.step(lead, '총괄 책임자가 문구를 읽고 승인한다', async (p) => {
        await p.goto(at('/notices'));
        await p.getByRole('row').filter({ hasText: templateId }).getByRole('button', { name: '승인', exact: true }).click();
        await reauthOnScreen(p, stage, WHO.lead);
        await p.getByRole('row').filter({ hasText: templateId }).getByRole('link', { name: '회차에 띄우기' }).waitFor();
      }, { covers: ['console.notice.template'] });
      await recorder.step(op, '파트너사 한 곳에 급한 소식을 보낸다', async (p) => {
        await p.getByRole('tab', { name: '파트너 긴급 공지' }).click();
        await p.locator('[name=partner-target]').selectOption({ index: 1 });
        await p.getByRole('button', { name: /회차 고르기/ }).click();
        await dialog(p).getByRole('searchbox').fill(show.title);
        await dialog(p).getByRole('button', { name: new RegExp(show.title.replace(/[[\]]/g, '\\$&')) }).first().click();
        await p.locator('[name=partner-title]').fill('결제 승인이 늦어지고 있습니다');
        await p.locator('[name=partner-body]').fill('영상 촬영용 공지입니다. 예매한 표는 그대로 유지됩니다.');
        await p.locator('[name=channel-console]').check();
        await p.getByRole('button', { name: '보내기', exact: true }).click();
        await dialog(p).getByRole('button', { name: '보내기' }).click();
        await dialog(p).waitFor({ state: 'hidden' });
      }, { covers: ['console.notice.partner'] });
      await recorder.step(partner, '파트너 화면에는 급한 공지가 바로 뜬다', async (p) => {
        await p.goto(URLS.partnerWeb);
        await expectText(p, '결제 승인이 늦어지고 있습니다', { timeoutMs: 30_000 });
      }, { covers: ['partner.shell.urgent-notice'] });
      await recorder.step(op, '팬 첫 화면에 배너를 더하고 미리 본 뒤 게시한다', async (p) => {
        await p.getByRole('tab', { name: '팬 첫 화면 꾸미기' }).click();
        await p.getByRole('button', { name: '배너 추가' }).click();
        const last = (await p.locator('[name^=banner-title-]').count()) - 1;
        await p.getByRole('button', { name: /공연을 골라|공연 고르기/ }).last().click();
        await dialog(p).getByRole('searchbox').fill(show.title);
        await dialog(p).getByRole('button', { name: new RegExp(show.title.replace(/[[\]]/g, '\\$&')) }).first().click();
        await p.locator(`[name=banner-image-${last}]`).setInputFiles({ name: 'banner.png', mimeType: 'image/png', buffer: solidPng(1600, 900, [44, 62, 120]) });
        await p.locator(`[name=banner-title-${last}]`).fill('영상 촬영 배너');
        await p.locator(`[name=banner-subtitle-${last}]`).fill('지금 예매할 수 있습니다');
        await p.locator(`[name=banner-alt-${last}]`).fill('파란 배경의 공연 배너');
        await p.locator('[name=home-reason]').fill('영상 촬영: 새 공연 알림');
        await p.getByRole('button', { name: '홈에 게시하기' }).click();
        await expectText(p, /게시했습니다/);
      }, { covers: ['console.notice.home'] });
      await recorder.step(op, '찍은 뒤 배너를 내려 원래대로 둔다', async (p) => {
        await p.getByRole('button', { name: /지우기$/ }).and(p.getByLabel(/영상 촬영 배너|배너.*지우기/)).last().click();
        await p.locator('[name=home-reason]').fill('영상 촬영: 배너를 내림');
        await p.getByRole('button', { name: '홈에 게시하기' }).click();
        await expectText(p, /게시했습니다/);
      }, { covers: ['console.notice.home'] });
    },
  },
  {
    id: 'C37-templates',
    app: 'console',
    title: '알림톡 문구의 새 판을 등록해 검토하고, 쓰지 않을 판을 치운다',
    async run(ctx) {
      const { recorder, stage } = ctx;
      const [{ next }] = stage.rows('ops', `select coalesce(max(version), 0) + 1 as next from notification_template where kind = 'BOOKING_CONFIRMED' and locale = 'ko'`);
      const op = await consoleActor(ctx, '관제 운영자', WHO.operator);
      const cs = await consoleActor(ctx, 'CS 책임자', WHO.csLead);
      const mine = (p) => p.getByRole('button', { name: new RegExp(`예매 확정 · 한국어 · v${next} 상세`) });
      await recorder.step(op, '종류와 언어로 걸러 지금 판을 본다', async (p) => {
        await p.goto(at('/notification-templates'));
        await p.getByLabel('종류', { exact: true }).selectOption({ label: '예매 확정' });
        await p.getByLabel('언어', { exact: true }).selectOption({ label: '한국어' });
        await p.getByRole('button', { name: / 상세$/ }).first().click();
        await expectText(p, /본문/);
      }, { covers: ['console.tpl.list'] });
      await recorder.step(op, '새 판을 등록하고 앞 판과 달라진 곳을 견준다', async (p) => {
        await p.goto(at('/notification-templates'));
        await p.getByRole('button', { name: '새 버전 등록' }).click();
        const d = dialog(p);
        await d.getByLabel(/알림 종류/).selectOption({ label: '예매 확정' });
        await d.getByLabel(/언어/).selectOption({ label: '한국어' });
        await d.locator('[name=notification-template-version]').fill(String(next));
        await d.getByRole('button', { name: '등록', exact: true }).click();
        await expectText(p, `v${next}`);
      }, { covers: ['console.tpl.create', 'console.tpl.compare'] });
      await recorder.step(cs, 'CS 책임자가 문구를 읽고 내부 검토를 승인한다', async (p) => {
        await p.goto(at('/notification-templates'));
        await mine(p).click();
        await p.getByRole('button', { name: '내부 검토 승인·반려' }).click();
        const d = dialog(p);
        for (const box of await d.getByRole('checkbox').all()) await box.check();
        await d.getByRole('button', { name: /승인/ }).last().click();
        await expectText(p, '제출 준비');
      }, { covers: ['console.tpl.review'] });
      await recorder.step(op, '쓰지 않기로 한 판을 까닭을 적고 폐기한다', async (p) => {
        await p.reload();
        await p.getByRole('heading', { name: '알림 템플릿 관리' }).waitFor();
        if (!(await p.getByRole('button', { name: '중지·폐기' }).isVisible())) await mine(p).click();
        await p.getByRole('button', { name: '중지·폐기' }).click();
        const d = dialog(p);
        await d.getByRole('textbox').fill('영상 촬영: 문구를 다시 쓴다');
        await d.getByRole('button', { name: '폐기', exact: true }).click();
        await expectText(p, /지난 버전|폐기/);
      }, { covers: ['console.tpl.retire'] });
    },
  },
  {
    id: 'C38-names-images',
    app: 'console',
    title: '찾지 못한 검색어에 다른 이름을 붙이고, 신고된 그림을 내렸다가 되돌린다',
    async run(ctx) {
      const { recorder } = ctx;
      const show = await ownShow(ctx, '그림을 내릴 공연');
      const alias = `영상별명${tag()}`;
      const op = await consoleActor(ctx, '관제 운영자', WHO.operator);
      const agent = await consoleActor(ctx, 'CS 담당자', WHO.csAgent);
      await recorder.step(op, '결과가 없었던 검색어를 눌러 어느 아티스트인지 찾는다', async (p) => {
        await p.goto(at('/search-names'));
        await p.getByRole('list', { name: '결과가 없었던 검색어' }).getByRole('button').first().click();
        await p.getByRole('searchbox').or(p.getByRole('textbox')).first().fill('LUMEN');
        await p.keyboard.press('Enter');
        await p.getByRole('button', { name: /다른 이름 고치기|고치기/ }).first().waitFor();
      }, { covers: ['console.names.zero'] });
      await recorder.step(op, '다른 이름을 더해 저장하고, 다시 지운다', async (p) => {
        const edit = p.getByRole('button', { name: /다른 이름 고치기|고치기/ }).first();
        await edit.click();
        const box = dialog(p).getByRole('textbox').first();
        const before = await box.inputValue();
        await box.fill(`${before}\n${alias}`.trim());
        await dialog(p).getByRole('button', { name: '저장' }).click();
        await expectText(p, alias);
        await edit.click();
        await dialog(p).getByRole('textbox').first().fill(before);
        await dialog(p).getByRole('button', { name: '저장' }).click();
        await expectGone(p, alias);
      }, { covers: ['console.names.alias'] });
      await recorder.step(agent, '공연을 찾아 그림을 본다. 본 기록이 남는다', async (p) => {
        await p.goto(at('/production-images'));
        await p.getByRole('searchbox').fill(show.title);
        await p.getByRole('button', { name: '찾기' }).click();
        await p.getByRole('link', { name: new RegExp(show.title.replace(/[[\]]/g, '\\$&')) }).click();
        await p.getByRole('button', { name: /크게 보기$/ }).first().waitFor();
      }, { covers: ['console.images.find'] });
      await recorder.step(agent, '권리 침해 신고가 들어온 그림 한 장을 내렸다가, 확인한 뒤 되돌린다', async (p) => {
        for (const [open, send] of [['내리기', '내립니다'], ['되돌리기', '되돌립니다']]) {
          await p.getByRole('button', { name: open, exact: true }).first().click();
          const form = p.getByRole('form', { name: new RegExp(`${open}$`) });
          const basis = form.getByRole('combobox');
          if (await basis.count()) await basis.selectOption({ index: 1 });
          await form.getByRole('textbox').fill('영상 촬영: 신고 내용을 확인함');
          await form.getByRole('button', { name: send }).click();
          await expectText(p, open === '내리기' ? '내렸습니다' : '되돌렸습니다');
        }
      }, { covers: ['console.images.takedown'] });
    },
  },
];
