// 팬 웹: 알림함, 다른 로그인 수단, 늦은 결제, 입장 기기 한도, 부스 재발급, 예매 제한처럼 드물지만 꼭 있어야 하는 길
import { loginAdmin, signOutAdmin } from '../../../flows/lib/admin.mjs';
import { newPerson } from '../../../flows/lib/fan.mjs';
import { saleEndsAtMs } from '../../../flows/lib/box-office.mjs';
import { lit, URLS } from '../../../flows/lib/stage.mjs';
import { waitFor, waitUntilTime } from '../../../flows/lib/wait.mjs';
import { expectGone, expectText } from '../../lib/expect.mjs';
import { answerAgency, buyFor, choosePay, DESKTOP, enterSeats, goCheckout, guest, holdSeats, MAIN_EVENT, openEvent, openPayWindow, PHONE, press, providerCookie, reloadUntil, seedFan, sharedEvent, web, webFan } from '../../lib/fan-web.mjs';

const MINUTE = 60_000;
const QR = 'canvas, svg[role=img], img[alt*=QR], [aria-label*=QR]';
const NEEDS_LOGIN_PROVIDER = '여러 사람으로 로그인하는 모의 로그인 제공자(apps/web/scripts/mock-oidc.mjs)';

export default [
  {
    id: 'W15-slow-payment',
    app: 'web',
    title: '결제사가 늦게 답해도 두 번 결제되지 않고 예매가 확정된다',
    async run({ recorder, stage }) {
      const event = await sharedEvent(stage, 'main', MAIN_EVENT);
      const a = await webFan({ recorder, stage }, '팬');
      await recorder.step(a, '좌석을 고르고 결제창까지 간다', async (p) => {
        await enterSeats(p, event);
        await holdSeats(p, 1);
        await goCheckout(p);
        await openPayWindow(p);
      });
      await recorder.step(a, '결제사의 답이 오지 않아 결과를 확인하는 중이라고 한다. 중복 청구는 없다고 알려 준다', async (p) => {
        await choosePay(p, '결제사가 늦게 답하게 하고 결제');
        await expectText(p, /결제 확인 중|확인이 지연되고 있습니다/, { timeoutMs: 45_000 });
      }, { covers: ['web.result.unknown'] });
      await a.page.getByText('예매 완료').first().waitFor({ timeout: 4 * MINUTE });
      await recorder.step(a, '결과가 정해지자 화면이 저절로 예매 완료로 바뀐다', async (p) => expectText(p, '예매 완료'));
    },
  },
  {
    id: 'W24-entry-devices',
    app: 'web',
    title: '휴대폰을 여러 번 바꿔 입장 기기가 세 대를 넘으면 하나를 골라 지운다',
    async run({ recorder, stage }) {
      const event = await sharedEvent(stage, 'main', MAIN_EVENT);
      const first = await webFan({ recorder, stage }, '첫 휴대폰', { device: PHONE });
      await buyFor(stage, first.fan, event, 1);
      const others = [];
      for (const name of ['둘째 휴대폰', '셋째 휴대폰', '새 휴대폰']) others.push(await webFan({ recorder, stage }, name, { device: PHONE, fan: first.fan }));
      const open = async (p) => { await p.goto(web('/my/tickets')); await p.locator(QR).or(p.getByRole('button', { name: '이 기기를 입장 기기로 변경' })).filter({ visible: true }).first().waitFor(); };
      await recorder.step(first, '첫 휴대폰에서 입장 QR이 열린다', open);
      await recorder.step(others[0], '둘째 휴대폰에서도 마이 티켓을 연다. 입장에는 한 대만 쓴다고 알려 준다', open, { covers: ['web.devices.entry-second'] });
      await recorder.step(others[0], '이 기기를 입장 기기로 바꾼다', async (p) => {
        const change = p.getByRole('button', { name: '이 기기를 입장 기기로 변경' }).first();
        if (await change.isVisible()) await change.click();
        await p.locator(QR).filter({ visible: true }).first().waitFor();
      }, { covers: ['web.devices.entry-activate'] });
      await open(others[1].page);
      await recorder.step(others[2], '네 번째 휴대폰에서 열면 한도를 넘었다고 하고, 지울 기기를 고르게 한다', async (p) => {
        await p.goto(web('/my/tickets'));
        const dialog = p.getByRole('dialog', { name: '입장 기기 등록 한도를 넘었습니다' });
        await dialog.getByRole('radio').first().check({ force: true });
        await press(dialog, '선택한 기기 삭제하고 등록');
        await p.locator(QR).or(p.getByRole('button', { name: '이 기기를 입장 기기로 변경' })).filter({ visible: true }).first().waitFor();
      }, { covers: ['web.devices.entry-limit'] });
    },
  },
  {
    id: 'W25-booth-reissue',
    app: 'web',
    title: '입장이 시작된 뒤 휴대폰을 바꿔 현장 부스에서 표를 다시 받는다',
    async run({ recorder, stage, cleanup }) {
      const { readyScanner } = await import('../scanner.mjs');
      const { staffPhone, holdUp } = await import('../../lib/scanner-web.mjs');
      const [partner, commander] = [await loginAdmin(stage, 'stella-admin'), await loginAdmin(stage, 'sujin')];
      for (const admin of [partner, commander]) cleanup(() => signOutAdmin(admin));
      const event = await openEvent(stage, { title: '곧 입장하는 공연', schedule: { saleMs: 7 * MINUTE } });
      const jimin = await seedFan(stage, 'jimin');
      await buyFor(stage, jimin, event, 1);
      const old = await webFan({ recorder, stage }, '지민의 헌 휴대폰', { device: PHONE, fan: jimin });
      await recorder.step(old, '입장 전에 헌 휴대폰에 입장 QR을 받아 두었다', async (p) => { await p.goto(web('/my/tickets')); await p.locator(QR).filter({ visible: true }).first().waitFor(); });
      const phone = await staffPhone({ recorder, stage }, '책임자(휴대폰)');
      const { device } = await readyScanner({ recorder, stage, cleanup }, { partner, commander, event, role: 'gate_lead', name: '부스 스캐너', phone });
      await waitUntilTime(saleEndsAtMs(event) + 5_000);
      const a = await webFan({ recorder, stage }, '지민의 새 휴대폰', { device: PHONE, fan: jimin });
      await recorder.step(a, '입장이 시작된 뒤 새 휴대폰으로 열면 현장 부스에서 다시 받으라고 한다', async (p) => {
        await p.goto(web('/my/tickets'));
        const change = p.getByRole('button', { name: '이 기기를 입장 기기로 변경' }).first();
        if (await change.waitFor({ timeout: 10_000 }).then(() => true, () => false)) await change.click();
        await expectText(p, /부스/);
      }, { covers: ['web.wallet.booth-guide'] });
      const agency = await recorder.popup(a, '본인확인 창', () => recorder.step(a, '부스 재발급을 요청하고 대조에 동의하면 본인확인 창이 뜬다', async (p) => {
        await p.getByRole('button', { name: /부스 재발급 요청/ }).or(p.getByRole('link', { name: /부스/ })).first().click();
        const request = p.getByRole('button', { name: /부스 재발급 요청/ }).first();
        if (await request.isVisible()) await request.click();
        const dialog = p.getByRole('dialog', { name: '본인확인 결과 대조 동의' });
        await dialog.getByRole('checkbox').check({ force: true });
        await press(dialog, '동의하고 휴대폰 본인확인');
      }));
      await recorder.step(agency, '표를 가진 사람과 같은 사람임을 확인한다', async (p) => answerAgency(p, { person: 'demo-jimin' }));
      const code = a.page.locator('[aria-label^="부스 재발급 코드 QR"]');
      await recorder.step(a, '직원에게 보여 줄 부스 코드가 나온다', async () => code.waitFor());
      await recorder.step(device, '책임자가 현장 관리의 부스 탭에서 그 코드를 찍어 허용한다', async (p) => {
        await p.getByRole('link', { name: '현장 관리' }).click();
        await p.getByRole('tab', { name: '부스' }).click();
        await holdUp(device, code);
        await expectText(p, /부스 허용 완료/);
      }, { covers: ['scanner.manage-booth-allow'] });
      await recorder.step(a, '다시 로그인하자 새 휴대폰에서 입장 QR이 열린다', async (p) => {
        await press(p, '다시 로그인하고 등록');
        await p.locator(QR).filter({ visible: true }).first().waitFor();
        await expectGone(p, '부스 코드 · 입장 QR이 아닙니다');
      }, { covers: ['web.wallet.booth-reissue'] });
    },
  },
  {
    id: 'W44-notifications',
    app: 'web',
    title: '머리의 종에서 새 알림을 보고 모두 읽음으로 바꾼다',
    async run({ recorder, stage }) {
      const event = await sharedEvent(stage, 'main', MAIN_EVENT);
      const a = await webFan({ recorder, stage }, '팬');
      await buyFor(stage, a.fan, event, 1);
      const bell = a.page.getByRole('banner').getByRole('button', { name: /^알림/ });
      await recorder.step(a, '예매하자 종에 새 알림 수가 붙고, 누르면 무엇인지 보인다', async (p) => {
        await p.goto(web('/'));
        await reloadUntil(p, p.getByRole('banner').getByRole('button', { name: /^알림.*\d/ }));
        await bell.click();
        await p.getByRole('dialog', { name: '알림' }).getByRole('link').first().waitFor();
      }, { covers: ['web.shell.bell'] });
      await recorder.step(a, '알림함으로 가서 모두 읽음을 누르면 새로운 알림이 비고, 전체에는 남아 있다', async (p) => {
        await p.getByRole('dialog', { name: '알림' }).getByRole('link', { name: '알림함 가기' }).click();
        await p.waitForURL(/\/my\/notifications/);
        await press(p, '모두 읽음');
        await expectText(p, '새로운 알림이 없습니다');
        await p.getByRole('tab', { name: '전체' }).click();
        await p.getByRole('tabpanel').getByRole('link').first().waitFor();
      }, { covers: ['web.notifications.read-all'] });
      await recorder.step(a, '공연 상세에서 같은 공연장의 다른 공연을 이어서 본다', async (p) => {
        await p.goto(web(`/events/${event.eventId}`));
        await p.getByRole('link', { name: /공연 전체보기$/ }).click();
        await p.waitForURL(/placeId=/);
      }, { covers: ['web.detail.venue-others'] });
    },
  },
  {
    id: 'W45-other-logins',
    app: 'web',
    title: '네이버와 구글로 로그인한다',
    async run({ recorder }) {
      const a = await guest({ recorder }, '팬', DESKTOP);
      for (const [button, name] of [['네이버 로그인', '네이버'], ['Google 계정으로 로그인', '구글']]) {
        await recorder.step(a, `${name}로 로그인하면 계정 메뉴가 보인다`, async (p) => {
          await p.goto(web('/login'));
          await press(p, button);
          await p.waitForURL((u) => u.origin === URLS.web && !u.pathname.startsWith('/login'));
          await p.getByRole('button', { name: /계정 메뉴/ }).waitFor();
        }, { covers: ['web.login.naver-google'] });
        await recorder.step(a, '로그아웃한다', async (p) => {
          await p.getByRole('button', { name: /계정 메뉴/ }).click();
          await p.getByRole('menuitem', { name: '로그아웃' }).click();
          await p.getByRole('banner').getByRole('link', { name: '로그인' }).waitFor();
        });
      }
    },
  },
  {
    id: 'W46-link-account',
    app: 'web',
    title: '같은 이메일로 처음 로그인한 구글을 원래 카카오 계정에 잇는다',
    waitsFor: NEEDS_LOGIN_PROVIDER,
    async run({ recorder, stage }) {
      const owner = await webFan({ recorder, stage }, '원래 계정');
      const { person } = owner.fan;
      const google = { ...newPerson('same-mail', 'GOOGLE'), email: person.email };
      const a = await guest({ recorder }, '같은 사람의 새 브라우저');
      await a.context.addCookies([providerCookie(person), providerCookie(google)]);
      await recorder.step(a, '구글로 로그인하니 같은 이메일의 카카오 계정이 있다고 알려 준다', async (p) => {
        await p.goto(web('/login'));
        await press(p, 'Google 계정으로 로그인');
        await p.waitForURL(/\/login\/link/);
        await expectText(p, /이 이메일로 가입한 계정이 있습니다/);
      }, { covers: ['web.login.link-proposal'] });
      await recorder.step(a, '카카오로 한 번 확인하면 두 로그인이 이어지고 원래 계정으로 들어간다', async (p) => {
        await p.getByRole('main').getByRole('button', { name: /카카오/ }).click();
        await p.waitForURL((u) => !u.pathname.startsWith('/login'));
        await p.getByRole('button', { name: new RegExp(`${person.nickname} 계정 메뉴`) }).waitFor();
      }, { covers: ['web.login.link-done'] });
    },
  },
  {
    id: 'W47-end-other-logins',
    app: 'web',
    title: '다른 곳에 남은 로그인을 모두 끝낸다',
    waitsFor: NEEDS_LOGIN_PROVIDER,
    async run({ recorder, stage }) {
      const a = await webFan({ recorder, stage }, '팬');
      await recorder.step(a, '계정 설정에서 이 기기의 다른 로그인 끝내기를 누르고 다시 로그인한다', async (p) => {
        await p.goto(web('/my/settings'));
        await press(p, '이 기기의 다른 로그인 끝내기');
        await p.getByRole('dialog', { name: '다시 로그인하고 계속' }).getByRole('button', { name: /다시 로그인하고 계속$/ }).click();
        await p.waitForURL(/\/my\/settings/);
        await expectGone(p, /다른 로그인이 \d+개 남아 있습니다/, { timeoutMs: 40_000 });
      }, { covers: ['web.settings.end-sessions'] });
    },
  },
  {
    id: 'W48-inquiry-answer',
    app: 'web',
    title: '문의에 답변이 오면 알림으로 알고 읽는다',
    async run({ recorder, stage, cleanup }) {
      const agent = await loginAdmin(stage, 'daeun');
      cleanup(() => signOutAdmin(agent));
      const a = await webFan({ recorder, stage }, '팬');
      const title = '굿즈는 어디에서 받나요';
      const { body: created } = await a.fan.client.call('문의 접수', 'POST /v1/inquiries', { headers: { 'idempotency-key': crypto.randomUUID() }, body: { type: 'OTHER', title, body: '현장 수령 부스가 어디에 있는지 알고 싶습니다.' }, expected: [201] });
      const findCase = async () => stage.rows('ops', `select id from cs_case where target_ref = ${lit(created.inquiryId)} or source_id::text = ${lit(created.inquiryId)} limit 1`)[0];
      const { id: caseId } = await waitFor('문의의 처리 건', findCase, { timeoutMs: 90_000, everyMs: 3_000 });
      await agent.client.call('문의 답변', `POST /v1/ops/cases/${caseId}/replies`, { headers: { 'idempotency-key': crypto.randomUUID() }, body: { kind: 'ANSWER', body: '정문 오른쪽 굿즈 부스에서 받으실 수 있습니다.' }, expected: [201] });
      await recorder.step(a, '문의 답변 알림이 왔다', async (p) => {
        await p.goto(web('/my/notifications'));
        const only = () => p.getByRole('button', { name: '문의·보안' }).click();
        await only();
        await reloadUntil(p, p.getByRole('tabpanel').getByRole('link').first(), { prepare: only });
      });
      await recorder.step(a, '알림을 눌러 답변을 읽는다', async (p) => {
        await p.getByRole('tabpanel').getByRole('link').first().click();
        await p.waitForURL(/\/help\/inquiries\//);
        await expectText(p, '정문 오른쪽 굿즈 부스');
      }, { covers: ['web.inquiry.answered'] });
    },
  },
];
