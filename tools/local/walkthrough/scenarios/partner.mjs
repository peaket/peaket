// 파트너 콘솔의 사용자 흐름
import { addPasskey, adminEmail, adminSecrets, freshCode } from '../lib/actors.mjs';
import { URLS } from '../../flows/lib/stage.mjs';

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
];
