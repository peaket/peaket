// 팬 웹: 로그인, 가입, 본인확인, 계정 설정, 알림, 문의
import { expectGone, expectText } from '../../lib/expect.mjs';
import { answerAgency, guest, MAIN_EVENT, press, SEED_FANS, seedFan, sharedEvent, web, webFan } from '../../lib/fan-web.mjs';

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
        await press(p, /로그인|예매하기/);
        await p.waitForURL(/\/login/);
      }, { covers: ['web.login.required'] });
      await recorder.step(a, '로그인 화면을 일본어로 바꿨다가 한국어로 돌아온다', async (p) => {
        await p.getByRole('navigation', { name: '언어 선택' }).getByRole('link', { name: '日本語' }).click();
        await p.waitForURL(/\/ja\/login/);
        await p.goBack();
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
];
