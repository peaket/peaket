// 팬 웹: 로그인, 가입, 본인확인, 계정 설정, 알림, 문의
import { expectGone, expectText } from '../../lib/expect.mjs';
import { createFan, newPerson } from '../../../flows/lib/fan.mjs';
import { answerAgency, buyFor, clickText, guest, MAIN_EVENT, PHONE, press, providerCookie, reloadUntil, sharedEvent, web, webFan } from '../../lib/fan-web.mjs';

const NEEDS_LOGIN_PROVIDER = '여러 사람으로 로그인하는 모의 로그인 제공자(apps/web/scripts/mock-oidc.mjs)';

export default [
  {
    id: 'W01-login',
    app: 'web',
    title: '지민이 카카오로 로그인하고, 본인확인을 다시 마쳐 예매할 수 있게 된다',
    async run({ recorder, stage }) {
      const event = await sharedEvent(stage, 'main', MAIN_EVENT);
      const a = await guest({ recorder }, '지민');
      await recorder.step(a, '로그인하지 않고 예매하기를 누르면 로그인 화면으로 간다', async (p) => {
        await p.goto(web(`/events/${event.eventId}`));
        await p.getByRole('complementary', { name: '회차와 예매' }).getByRole('link', { name: /로그인/ }).or(p.getByRole('complementary', { name: '회차와 예매' }).getByRole('button', { name: /로그인|예매하기/ })).first().click();
        await p.waitForURL(/\/login\?next=/);
      }, { covers: ['web.login.required'] });
      await recorder.step(a, '로그인 화면을 일본어로 바꿨다가 한국어로 돌아온다', async (p) => {
        await p.getByRole('navigation', { name: '언어 선택' }).getByRole('link', { name: '日本語' }).click();
        await p.waitForURL(/\/ja\/login/);
        await p.getByRole('main').locator('a[hreflang=ko]').click();
        await p.getByRole('button', { name: '카카오 로그인' }).waitFor();
      }, { covers: ['web.login.language'] });
      await recorder.step(a, '카카오 로그인을 누르면 보던 공연으로 돌아온다', async (p) => {
        await p.getByRole('button', { name: '카카오 로그인' }).click();
        await p.waitForURL(new RegExp(event.eventId), { timeout: 30_000 });
        await p.getByRole('button', { name: /지민 계정 메뉴/ }).waitFor();
      }, { covers: ['web.login.kakao', 'web.login.return'] });
      const verify = a.page.getByRole('complementary', { name: '회차와 예매' }).getByRole('button', { name: '휴대폰 본인확인' });
      if (await verify.waitFor({ timeout: 6_000 }).then(() => true, () => false)) {
        const agency = await recorder.popup(a, '본인확인 창', () => recorder.step(a, '본인확인 기간이 지나 예매하기 대신 휴대폰 본인확인이 보인다. 누르면 기관 창이 뜬다', async () => verify.click(), { covers: ['web.verify.expired'] }));
        await recorder.step(agency, '기관 창에서 본인확인을 마친다', async (p) => answerAgency(p, { person: 'demo-jimin' }), { covers: ['web.verify.agency'] });
      }
      await recorder.step(a, '이제 예매하기 단추가 보인다', async (p) => {
        await p.getByRole('complementary', { name: '회차와 예매' }).getByRole('button', { name: '예매하기' }).waitFor({ timeout: 20_000 });
      }, { covers: ['web.verify.done'] });
      await recorder.step(a, '계정 메뉴에서 로그아웃하면 로그인 전 화면이 된다', async (p) => {
        await p.getByRole('button', { name: /계정 메뉴/ }).click();
        await p.getByRole('menuitem', { name: '로그아웃' }).click();
        await p.getByRole('banner').getByRole('link', { name: '로그인' }).waitFor();
      }, { covers: ['web.shell.account-menu', 'web.logout'] });
      await recorder.step(a, '로그아웃한 뒤 마이 티켓을 열면 다시 로그인하라고 한다', async (p) => {
        await p.goto(web('/my/tickets'));
        await p.waitForURL(/\/login\?next=/);
      });
    },
  },
  {
    id: 'W02-signup',
    app: 'web',
    title: '처음 온 사람이 휴대폰에서 카카오로 가입한다',
    waitsFor: NEEDS_LOGIN_PROVIDER,
    async run({ recorder }) {
      const person = newPerson('signup');
      const a = await guest({ recorder }, '처음 온 사람(휴대폰)', PHONE);
      await a.context.addCookies([providerCookie(person)]);
      await recorder.step(a, '카카오로 로그인하면 가입을 마무리하는 화면이 나온다', async (p) => {
        await p.goto(web('/login'));
        await press(p, '카카오 로그인');
        await expectText(p, '피켓 가입을 마무리합니다');
      }, { covers: ['web.signup.start'] });
      await recorder.step(a, '아무것도 하지 않고 가입 완료를 누르면 빠진 것을 모아 알려 준다', async (p) => {
        await press(p, '가입 완료');
        await p.getByRole('alert').first().waitFor();
      }, { covers: ['web.signup.errors'] });
      await recorder.step(a, '만 14세 미만이라고 누르면 가입할 수 없다고 알리고, 잘못 눌렀으면 돌아올 수 있다', async (p) => {
        await p.getByRole('button', { name: '만 14세 미만입니다' }).click();
        await p.getByRole('dialog', { name: '만 14세 미만이면 가입할 수 없습니다' }).getByRole('button', { name: '돌아가기' }).click();
      }, { covers: ['web.signup.under14'] });
      const openAgency = () => recorder.popup(a, '본인확인 창', () => recorder.step(a, '휴대폰 본인확인을 누르고 연계정보 처리에 동의하면 기관 창이 뜬다', async (p) => {
        await p.locator('#signup-form').getByRole('button', { name: '휴대폰 본인확인' }).click();
        const consent = p.getByRole('dialog').filter({ has: p.getByRole('checkbox') });
        if (await consent.waitFor({ timeout: 4_000 }).then(() => true, () => false)) { await consent.getByRole('checkbox').check({ force: true }); await consent.getByRole('button').first().click(); }
      }));
      const failed = await openAgency();
      await recorder.step(failed, '기관 창에서 인증에 실패한다', async (p) => answerAgency(p, { person: person.key, phone: person.phone }, '실패'), { covers: ['web.verify.failed'] });
      await recorder.step(a, '실패했다는 안내를 닫고 다시 할 수 있다', async (p) => { const d = p.getByRole('dialog'); await d.getByRole('button', { name: /닫기|확인/ }).last().click(); });
      const again = await openAgency();
      await recorder.step(again, '이번에는 본인확인을 마친다', async (p) => answerAgency(p, { person: person.key, phone: person.phone }), { covers: ['web.signup.verify'] });
      await recorder.step(a, '약관에 동의하고 닉네임을 정해 가입한다. 이미 쓰는 닉네임이면 바로 알려 준다', async (p) => {
        await expectText(p, '휴대폰 본인확인을 마쳤습니다');
        await p.locator('#c-age').check({ force: true });
        await p.locator('#c-terms').check({ force: true });
        await p.locator('#f-nick').fill('지민');
        await expectText(p, '이미 사용 중');
        await p.locator('#f-nick').fill(person.nickname);
        await expectText(p, '사용 가능');
        await press(p, '가입 완료');
        await p.waitForURL((u) => !/signup|login/.test(u.pathname));
      }, { covers: ['web.signup.nickname', 'web.signup.done'] });
      await recorder.step(a, '가입한 이름으로 로그인돼 있다', async (p) => {
        await p.goto(web('/my/settings'));
        await expectText(p, person.nickname);
      });
    },
  },
  {
    id: 'W40-settings',
    app: 'web',
    title: '계정 설정에서 내 정보와 동의, 로그인한 기기를 정리한다',
    async run({ recorder, stage }) {
      const a = await webFan({ recorder, stage }, '팬');
      const profile = a.page.getByRole('region', { name: '프로필' });
      await recorder.step(a, '계정 메뉴에서 계정 설정을 열어 닉네임을 바꾼다', async (p) => {
        await p.goto(web('/'));
        await p.getByRole('button', { name: /계정 메뉴/ }).click();
        await p.getByRole('menuitem', { name: '계정 설정' }).click();
        await p.getByRole('button', { name: '닉네임 바꾸기' }).click();
        await profile.getByRole('textbox').first().fill(`새이름${a.fan.person.nickname.slice(-4)}`);
        await press(profile, '저장');
        await p.getByRole('button', { name: '닉네임 바꾸기' }).waitFor();
        await expectText(profile, /새이름/);
      }, { covers: ['web.settings.nickname'] });
      await recorder.step(a, '예매할 때 저절로 채울 예매자 이름과 연락처를 저장한다', async (p) => {
        await p.getByRole('button', { name: '저장된 예매자 정보 관리' }).click();
        const fields = profile.getByRole('textbox');
        await fields.nth(0).fill('김피켓');
        if (await fields.count() > 1) await fields.nth(1).fill('010-0000-1234');
        await press(profile, '저장');
        await expectText(profile, '김피켓');
      }, { covers: ['web.settings.booker'] });
      const agency = await recorder.popup(a, '본인확인 창', () => recorder.step(a, '휴대폰을 바꿔서 번호 변경을 누른다. 새 번호로 본인확인을 한다', async (p) => p.getByRole('button', { name: '연락처 번호 변경' }).click(), { covers: ['web.settings.phone'] }));
      const newPhone = `0100000${String(Math.floor(Math.random() * 10_000)).padStart(4, '0')}`;
      await recorder.step(agency, '기관 창에서 새 번호로 본인확인을 마친다', async (p) => answerAgency(p, { person: a.fan.person.key, phone: newPhone }));
      await recorder.step(a, '연락처 끝자리가 새 번호로 바뀌었다', async (p) => {
        const d = p.getByRole('dialog').getByRole('button', { name: /닫기|확인/ }).last();
        if (await d.waitFor({ timeout: 4_000 }).then(() => true, () => false)) await d.click();
        await expectText(profile, new RegExp(newPhone.slice(-4)));
      });
      await recorder.step(a, '소식 받기 동의 둘을 켰다가 하나를 끈다', async (p) => {
        for (const name of ['광고성 정보 수신 동의 (선택)', '개인정보의 홍보 이용 동의 (선택)']) {
          await p.getByRole('switch', { name }).check({ force: true });
          await p.getByRole('switch', { name, checked: true, disabled: false }).waitFor();
        }
        await p.getByRole('switch', { name: '개인정보의 홍보 이용 동의 (선택)' }).uncheck({ force: true });
      }, { covers: ['web.settings.marketing'] });
      await recorder.step(a, '로그인한 기기와 로그인 수단, 예매 제한이 없는 것을 확인한다', async (p) => {
        for (const name of ['로그인한 기기', '로그인 수단', '예매 제한']) await p.getByRole('region', { name, exact: true }).scrollIntoViewIfNeeded();
        await expectText(p.getByRole('region', { name: '예매 제한' }), '없음');
      }, { covers: ['web.settings.sessions', 'web.settings.restriction'] });
      await recorder.step(a, '알림 설정에서 받을 방법을 고른다. 모두 끄려 하면 하나는 남기라고 한다', async (p) => {
        await p.getByRole('link', { name: '알림 설정' }).first().click();
        await p.waitForURL(/settings\/notifications/);
        await p.getByRole('checkbox', { name: /브라우저 알림/ }).uncheck({ force: true });
        await p.getByRole('checkbox', { name: /계정 알림/ }).click({ force: true });
        await expectText(p, '알림을 받을 방법을 하나 이상 골라 주세요');
      }, { covers: ['web.settings.alert-channel'] });
    },
  },
  {
    id: 'W41-inquiry',
    app: 'web',
    title: '예매한 표에 대해 문의하고, 덧붙여 묻는다',
    async run({ recorder, stage }) {
      const event = await sharedEvent(stage, 'main', MAIN_EVENT);
      const a = await webFan({ recorder, stage }, '팬');
      await buyFor(stage, a.fan, event, 1);
      await recorder.step(a, '고객센터에서 문의하기를 눌러 유형과 관련 주문을 고른다', async (p) => {
        await p.goto(web('/help'));
        await p.getByRole('main').getByRole('link', { name: '문의하기' }).first().click();
        await p.waitForURL(/inquiries\/new/);
        await p.getByRole('combobox', { name: /문의 유형/ }).click();
        await p.getByRole('option').nth(1).click();
        await p.getByRole('combobox', { name: /관련 주문/ }).click();
        await p.getByRole('option', { name: /겨울밤/ }).first().click();
      }, { covers: ['web.inquiry.type', 'web.inquiry.order'] });
      await recorder.step(a, '내용에 계좌번호를 적으면 지우고 보낼지 물어본다', async (p) => {
        await p.getByRole('textbox', { name: /제목/ }).fill('입장 시간을 알고 싶습니다');
        await p.getByRole('textbox', { name: /내용/ }).fill('몇 시부터 들어갈 수 있나요? 환불이 필요하면 신한은행 110-123-456789로 보내 주세요.');
        await press(p, '문의를 접수합니다');
        await p.getByRole('dialog').getByRole('button', { name: '지우고 보내기' }).click();
        await p.waitForURL(/inquiries\/(?!new)/);
      }, { covers: ['web.inquiry.mask-account', 'web.inquiry.submit'] });
      await recorder.step(a, '접수된 문의에 한 가지를 더 묻는다', async (p) => {
        await p.getByRole('textbox', { name: /추가로 문의할 내용/ }).fill('휠체어로 들어갈 수 있는 문도 알려 주세요.');
        await press(p, '추가 문의 보내기');
        await expectText(p, '휠체어로 들어갈 수 있는 문도 알려 주세요.');
      }, { covers: ['web.inquiry.detail', 'web.inquiry.add'] });
      await recorder.step(a, '내 문의 내역에서 답변을 기다리는 것만 본다', async (p) => {
        await p.goto(web('/help/inquiries'));
        await press(p, '답변 완료');
        await press(p, '답변 기다리는 중');
        await expectText(p, '입장 시간을 알고 싶습니다');
      }, { covers: ['web.inquiry.list', 'web.inquiry.filter'] });
    },
  },
  {
    id: 'W42-providers-merge',
    app: 'web',
    title: '네이버 로그인을 더하고, 구글로 만든 다른 계정을 합친다',
    waitsFor: NEEDS_LOGIN_PROVIDER,
    async run({ recorder, stage }) {
      const a = await webFan({ recorder, stage }, '팬');
      const naver = { ...newPerson('naver', 'NAVER') };
      const other = (await createFan(stage, 'merge', { provider: 'GOOGLE' })).person;
      await a.context.addCookies([providerCookie(naver), providerCookie(other)]);
      const methods = a.page.getByRole('main');
      const add = async (p, name) => {
        await press(methods, '로그인 수단 추가');
        await p.getByRole('group', { name: '추가할 로그인 수단' }).getByRole('button', { name: `${name} 추가` }).click();
        await p.getByRole('dialog', { name: '다시 로그인하고 계속' }).getByRole('button', { name: /다시 로그인하고 계속$/ }).first().click();
      };
      await recorder.step(a, '로그인 수단 화면에서 네이버를 더한다. 먼저 카카오로 다시 로그인한다', async (p) => {
        await p.goto(web('/my/settings/providers'));
        await expectText(p, '마지막 로그인 수단은 해제할 수 없습니다');
        await add(p, '네이버');
        await p.getByRole('button', { name: '네이버 연결 해제' }).waitFor();
      }, { covers: ['web.providers.last-one', 'web.providers.add'] });
      await recorder.step(a, '네이버 연결을 다시 해제한다', async (p) => {
        await p.getByRole('button', { name: '네이버 연결 해제' }).click();
        await p.getByRole('dialog', { name: '다시 로그인하고 계속' }).getByRole('button', { name: /카카오로 다시 로그인하고 계속/ }).click();
        await p.getByRole('button', { name: '카카오 연결 해제' }).waitFor();
        await p.getByRole('button', { name: '네이버 연결 해제' }).waitFor({ state: 'hidden' });
      }, { covers: ['web.providers.unlink'] });
      await recorder.step(a, '구글을 더하려 하니 이미 다른 계정이 쓰고 있어, 두 계정을 합칠지 물어본다', async (p) => {
        await add(p, '구글');
        await expectText(p, /합치/);
      }, { covers: ['web.merge.proposal'] });
      await recorder.step(a, '다시 로그인하고, 무엇이 옮겨지는지 확인한 뒤 두 계정을 합친다', async (p) => {
        await p.getByRole('main').getByRole('button', { name: /다시 로그인하고 계속$/ }).last().click();
        const dialog = p.getByRole('alertdialog', { name: '두 계정을 합칩니다' });
        await dialog.getByRole('button', { name: /두 계정을 합칩니다/ }).click();
        await p.getByRole('button', { name: '구글 연결 해제' }).waitFor({ timeout: 50_000 });
      }, { covers: ['web.merge.done'] });
    },
  },
  {
    id: 'W43-withdraw',
    app: 'web',
    title: '표가 남아 있는 사람이 탈퇴한다',
    waitsFor: NEEDS_LOGIN_PROVIDER,
    async run({ recorder, stage }) {
      const event = await sharedEvent(stage, 'main', MAIN_EVENT);
      const a = await webFan({ recorder, stage }, '팬');
      await buyFor(stage, a.fan, event, 1);
      const start = async (p) => {
        await p.getByRole('region', { name: '회원 탈퇴' }).getByRole('button', { name: '회원 탈퇴' }).click();
        await p.getByRole('dialog', { name: '다시 로그인하고 계속' }).getByRole('button', { name: /다시 로그인하고 계속$/ }).click();
        await p.waitForURL(/\/my\/settings/);
        await p.getByRole('dialog', { name: '회원 탈퇴' }).waitFor();
      };
      await recorder.step(a, '계정 설정 맨 아래의 회원 탈퇴를 누르면 먼저 다시 로그인한다. 탈퇴하지 않고 닫을 수 있다', async (p) => {
        await p.goto(web('/my/settings'));
        await start(p);
        await press(p.getByRole('dialog', { name: '회원 탈퇴' }), '탈퇴하지 않고 닫기');
      }, { covers: ['web.withdraw.reauth', 'web.withdraw.close'] });
      await recorder.step(a, '다시 눌러 탈퇴하려 하면 남은 표와 돌려받을 금액을 먼저 알려 준다', async (p) => {
        await start(p);
        await p.getByRole('dialog', { name: '회원 탈퇴' }).getByRole('button', { name: /탈퇴합니다/ }).click();
        await expectText(p, /미사용 티켓 1장/);
      }, { covers: ['web.withdraw.quote'] });
      await recorder.step(a, '환급 내용을 확인하고 탈퇴한다', async (p) => {
        await p.getByRole('dialog', { name: '회원 탈퇴' }).getByRole('button', { name: /환급 내용을 확인하고 탈퇴합니다/ }).click();
        await expectText(p, /탈퇴했습니다|탈퇴를 접수했습니다/);
      }, { covers: ['web.withdraw.done'] });
      await recorder.step(a, '홈으로 가면 로그인 전 화면이다', async (p) => {
        await press(p, '홈으로 가기');
        await p.getByRole('banner').getByRole('link', { name: '로그인' }).waitFor();
      });
    },
  },
];
