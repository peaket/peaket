// 파트너의 나머지 기능: 좌석맵 편집 도구, 공연장 직접 입력, 추가 오픈, 판매 정책, 기기 배치, 계정
import { loginAdmin, signOutAdmin } from '../../../flows/lib/admin.mjs';
import { solidPng } from '../../../flows/lib/event.mjs';
import { lit, URLS } from '../../../flows/lib/stage.mjs';
import { adminEmail, adminSecrets, freshCode, untilNextCode } from '../../lib/actors.mjs';
import { loginOnScreen } from '../../lib/console-ui.mjs';
import { consoleActor, draftShow, kstInput, ownShow, tag, WHO } from '../../lib/consoles.mjs';
import { expectGone, expectText } from '../../lib/expect.mjs';
import { SCREEN } from '../../lib/recorder.mjs';

const eventUrl = (productionId, tab) => `${URLS.partnerWeb}/events/${productionId}/${tab}`;
const dialog = (p) => p.getByRole('dialog').or(p.getByRole('alertdialog')).last();
const section = (p) => p.getByRole('treeitem', { name: /구역/ }).first();
/** 화면의 그림판 위에서 끈다. 비율(0~1)로 적는다 */
async function dragOnCanvas(p, [x1, y1], [x2, y2]) {
  const box = await p.locator('canvas, svg[role=application], [role=application]').first().boundingBox();
  await p.mouse.move(box.x + box.width * x1, box.y + box.height * y1);
  await p.mouse.down();
  await p.mouse.move(box.x + box.width * x2, box.y + box.height * y2, { steps: 12 });
  await p.mouse.up();
}

export default [
  {
    id: 'P24-seatmap',
    app: 'partner',
    title: '좌석맵을 배치도를 보며 그리고, 좌석마다 표시하고, 파일로 주고받는다',
    async run(ctx) {
      const { recorder } = ctx;
      const { productionId } = await draftShow(ctx, `[영상] 좌석맵 그리기 ${tag()}`);
      const a = await consoleActor(ctx, '파트너 관리자', WHO.partnerAdmin);
      await recorder.step(a, '빈 캔버스에서 무대와 구역을 그린다', async (p) => {
        await p.goto(eventUrl(productionId, 'seatmap'));
        await p.getByRole('button', { name: /^빈 캔버스에서 그리기/ }).click();
        const tools = p.getByRole('group', { name: '그리기 도구' }).or(p.getByRole('toolbar', { name: '그리기 도구' })).first();
        await tools.getByRole('button', { name: /무대/ }).click();
        await dragOnCanvas(p, [0.35, 0.08], [0.65, 0.18]);
        await tools.getByRole('button', { name: /구역|사각/ }).first().click();
        await dragOnCanvas(p, [0.3, 0.3], [0.7, 0.7]);
        await section(p).waitFor();
      }, { covers: ['partner.seatmap.empty'] });
      await recorder.step(a, '공연장 배치도를 밑그림으로 깔고 진하기를 맞춘 뒤 뺀다', async (p) => {
        await p.getByLabel('배치도 이미지').setInputFiles({ name: 'plan.png', mimeType: 'image/png', buffer: solidPng(1200, 900, [220, 220, 228]) });
        await p.getByRole('slider').first().press('ArrowLeft');
        await p.getByRole('button', { name: '밑그림 빼기' }).click();
      }, { covers: ['partner.seatmap.trace'] });
      await recorder.step(a, '가격 등급을 더하고 차례를 바꾸고 하나를 지운다', async (p) => {
        await p.getByRole('button', { name: '등급 더하기' }).click();
        await p.getByLabel(/번째 등급 이름$/).last().fill('시야석');
        await p.getByRole('button', { name: '시야석 위로' }).click();
        await p.getByRole('button', { name: '시야석 지우기' }).click();
        await p.getByRole('button', { name: '시야석 지우기' }).waitFor({ state: 'detached' });
      }, { covers: ['partner.seatmap.tiers'] });
      await recorder.step(a, '구역에 좌석을 채우고, 구역을 복제했다가 지운다', async (p) => {
        await p.getByRole('tab', { name: /좌석 채우기/ }).click();
        await p.getByRole('button', { name: '빈 구역 모두 채우기' }).click();
        await section(p).click();
        const count = await p.getByRole('treeitem', { level: 1 }).count();
        await p.getByRole('button', { name: '복제', exact: true }).click();
        await p.getByRole('treeitem', { level: 1 }).nth(count).waitFor();
        await p.getByRole('button', { name: '지우기', exact: true }).click();
        await p.getByRole('treeitem', { level: 1 }).nth(count).waitFor({ state: 'detached' });
      }, { covers: ['partner.seatmap.section-copy'] });
      await recorder.step(a, '좌석을 골라 휠체어석과 시야 제한, 판매 제외를 표시한다', async (p) => {
        await p.getByRole('tab', { name: /좌석 다듬기|다듬기/ }).click();
        await p.getByRole('button', { name: '상자로 고르기' }).click();
        await dragOnCanvas(p, [0.32, 0.32], [0.45, 0.42]);
        await p.getByText('휠체어석 기준 보기').click();
        for (const name of ['휠체어석', '시야 제한', '판매 제외']) await p.getByRole('button', { name, exact: true }).or(p.getByRole('checkbox', { name })).first().click();
        await expectText(p.getByRole('region', { name: '좌석 요약' }).or(p.getByLabel('좌석 요약')).first(), /휠체어/);
      }, { covers: ['partner.seatmap.seats'] });
      await recorder.step(a, '행의 번호를 다시 매기고 뒤쪽에 행을 더한다', async (p) => {
        await p.getByRole('button', { name: '번호 다시 매기기' }).click();
        await p.getByRole('button', { name: '뒤쪽에 행 더하기' }).click();
        await p.getByRole('button', { name: '실행 취소' }).click();
      }, { covers: ['partner.seatmap.row'] });
      await recorder.step(a, '자동 배정에서 어느 좌석이 먼저 나가는지 본다', async (p) => {
        await p.getByRole('button', { name: '먼저 나가는 좌석 보기' }).or(p.getByRole('checkbox', { name: '먼저 나가는 좌석 보기' })).first().click();
        await expectText(p, '먼저');
      }, { covers: ['partner.seatmap.auto-order'] });
      await recorder.step(a, '임시저장하고 나갔다가 이어서 한다', async (p) => {
        await p.getByRole('button', { name: '임시저장', exact: true }).click();
        await expectText(p, /임시저장/);
        await p.reload();
        await p.getByRole('button', { name: /이어서/ }).click();
        await section(p).waitFor();
      }, { covers: ['partner.seatmap.draft'] });
      let exported;
      await recorder.step(a, '좌석맵을 JSON과 CSV, SVG 파일로 받는다', async (p) => {
        for (const format of ['CSV', 'SVG', 'JSON']) {
          await p.getByRole('button', { name: '내보내기' }).click();
          const download = p.waitForEvent('download');
          await p.getByRole('menuitem', { name: new RegExp(format) }).or(p.getByRole('button', { name: new RegExp(format) })).first().click();
          exported = await (await download).path();
        }
      }, { covers: ['partner.seatmap.export'] });
      await recorder.step(a, '고장 난 파일을 가져오면 어느 줄을 고쳐야 하는지 알려 준다', async (p) => {
        await p.getByRole('button', { name: '가져오기' }).click();
        await dialog(p).getByRole('radio', { name: /CSV/ }).check();
        await dialog(p).locator('input[type=file]').setInputFiles({ name: 'seats.csv', mimeType: 'text/csv', buffer: Buffer.from('section,row,seat,x,y\nA,1,1,0,문자\n') });
        await dialog(p).getByRole('button', { name: /가져오/ }).last().click();
        await expectText(p, /고칠 곳이 .*개 있어 반영하지 않았습니다/);
        await dialog(p).getByRole('button', { name: '닫기' }).click();
      }, { covers: ['partner.seatmap.import'] });
      await recorder.step(a, '받아 둔 파일은 그대로 다시 가져올 수 있다', async (p) => {
        await p.getByRole('button', { name: '가져오기' }).click();
        await dialog(p).getByRole('radio', { name: /JSON/ }).check();
        await dialog(p).locator('input[type=file]').setInputFiles(exported);
        await dialog(p).getByRole('button', { name: /가져오/ }).last().click();
        await dialog(p).getByRole('button', { name: /바꾸기|에디터에 올리기/ }).click();
        await section(p).waitFor();
      }, { covers: ['partner.seatmap.import'] });
      await recorder.step(a, '저장하지 않은 편집을 버리고 저장된 것을 다시 불러온다', async (p) => {
        await p.getByRole('button', { name: '다시 불러오기' }).click();
        const discard = p.getByRole('button', { name: /버리고/ });
        await discard.click();
        await discard.waitFor({ state: 'detached' });
      }, { covers: ['partner.seatmap.reload'] });
    },
  },
  {
    id: 'P25-new-place',
    app: 'partner',
    title: '피켓에 없는 공연장을 직접 적고, 그만둔 임시저장을 지운다',
    async run(ctx) {
      const { recorder } = ctx;
      const a = await consoleActor(ctx, '파트너 관리자', WHO.partnerAdmin);
      const title = `[영상] 처음 가는 공연장 ${tag()}`;
      const open = async (p) => {
        await p.goto(`${URLS.partnerWeb}/events/new`);
        const fresh = p.getByRole('button', { name: '새 공연 등록' });
        await p.getByLabel(/공연명/).or(fresh).first().waitFor();
        if (await fresh.isVisible()) await fresh.click();
      };
      await recorder.step(a, '찾아도 나오지 않는 공연장은 이름과 주소를 직접 적는다', async (p) => {
        await open(p);
        await p.getByLabel(/공연명/).fill(title);
        await p.getByRole('combobox', { name: /공연장/ }).fill('세상에 없는 공연장');
        await p.getByRole('button', { name: /직접/ }).or(p.getByRole('option', { name: /직접/ })).first().click();
        await p.getByLabel(/공연장 이름/).fill(`영상 소극장 ${tag()}`);
        await p.getByLabel(/^(공연장 )?주소/).fill('서울특별시 예시구 무대로 3');
      }, { covers: ['partner.wizard.place-new'] });
      await recorder.step(a, '임시저장해 두었다가 하지 않기로 하고 목록에서 지운다', async (p) => {
        await p.getByRole('button', { name: '임시저장', exact: true }).click();
        await expectText(p, /임시저장/);
        await p.goto(`${URLS.partnerWeb}/events`);
        await p.getByRole('button', { name: new RegExp(`${title.replace(/[[\]]/g, '\\$&')}.*지우기`) }).click();
        await dialog(p).getByRole('button', { name: /지우기/ }).click();
        await expectGone(p, title);
      }, { covers: ['partner.home.draft-delete'] });
    },
  },
  {
    id: 'P26-extra-open',
    app: 'partner',
    title: '유보석이 풀릴 시각을 정하고, 남은 좌석으로 추가 오픈을 연다',
    async run(ctx) {
      const { recorder } = ctx;
      const show = await ownShow(ctx, '추가 오픈', { openInMs: 20 * 60_000 });
      const a = await consoleActor(ctx, '파트너 관리자', WHO.partnerAdmin);
      const table = (p) => p.getByRole('region', { name: '유보석 표' });
      const when = Date.parse(show.openAt ?? show.startsAt) + 26 * 3_600_000;
      await recorder.step(a, '판매 현황은 오픈 전이라 아직 볼 것이 없다고 알려 준다', async (p) => {
        await p.goto(eventUrl(show.productionId, 'live'));
        await expectText(p, /오픈 전|판매를 시작하면|오픈하면/);
      }, { covers: ['partner.live.before'] });
      await recorder.step(a, '좌석 여섯 석을 빼 두고 사유로 걸러 본다', async (p) => {
        await p.goto(eventUrl(show.productionId, 'reserved-seats'));
        await p.getByRole('button', { name: '좌석 유보하기' }).click();
        const seats = dialog(p).getByRole('list', { name: '구역의 좌석' }).getByRole('checkbox');
        for (let i = 0; i < 6; i += 1) await seats.nth(i).check();
        await dialog(p).getByRole('button', { name: '6석 유보하기' }).click();
        await p.getByLabel('사유로 보기').selectOption({ index: 1 });
        await p.getByLabel('사유로 보기').selectOption({ index: 0 });
      }, { covers: ['partner.reserved.filter'] });
      await recorder.step(a, '두 석은 정한 시각에 저절로 풀리게 한다', async (p) => {
        await table(p).getByRole('checkbox').nth(1).check();
        await table(p).getByRole('checkbox').nth(2).check();
        await p.getByRole('button', { name: /풀 시각/ }).first().click();
        await dialog(p).getByLabel('자동으로 풀 시각(KST)').fill(kstInput(when));
        await dialog(p).locator('button').last().click();
        await expectText(table(p), /풀/);
      }, { covers: ['partner.reserved.schedule'] });
      await recorder.step(a, '남은 좌석을 모아 추가 오픈 시각을 정한다', async (p) => {
        await table(p).getByRole('checkbox', { name: '보이는 유보석 모두 고르기' }).or(p.getByRole('checkbox', { name: '보이는 유보석 모두 고르기' })).first().check();
        await p.getByRole('button', { name: '추가 오픈으로 열기' }).click();
        await dialog(p).getByLabel('여는 시각(KST)').fill(kstInput(when + 3_600_000));
        await dialog(p).locator('button').last().click();
        await p.getByRole('button', { name: '추가 오픈 취소' }).waitFor();
      }, { covers: ['partner.reserved.extra-open'] });
      await recorder.step(a, '추가 오픈을 취소하고 좌석이 풀릴 시각도 지운다', async (p) => {
        await p.getByRole('button', { name: '추가 오픈 취소' }).click();
        const clear = dialog(p).getByRole('checkbox', { name: /풀 시각 지우기/ });
        if (await clear.count()) await clear.check();
        await dialog(p).getByRole('button', { name: /취소/ }).last().click();
        await p.getByRole('button', { name: '추가 오픈 취소' }).waitFor({ state: 'detached' });
      }, { covers: ['partner.reserved.extra-open-cancel'] });
      await recorder.step(a, '다시 정해 둔다. 이 추가 오픈은 관제에서 취소한다', async (p) => {
        await p.getByRole('checkbox', { name: '보이는 유보석 모두 고르기' }).check();
        await p.getByRole('button', { name: '추가 오픈으로 열기' }).click();
        await dialog(p).getByLabel('여는 시각(KST)').fill(kstInput(when + 2 * 3_600_000));
        await dialog(p).locator('button').last().click();
        await p.getByRole('button', { name: '추가 오픈 취소' }).waitFor();
      }, { covers: ['partner.reserved.extra-open'] });
    },
  },
  {
    id: 'P27-tier-rule',
    app: 'partner',
    title: '한 등급을 팔지 않는 규칙을 더해 저장한다',
    async run(ctx) {
      const { recorder } = ctx;
      const { productionId } = await draftShow(ctx, `[영상] 등급 규칙 ${tag()}`);
      const a = await consoleActor(ctx, '파트너 관리자', WHO.partnerAdmin);
      await recorder.step(a, '좌석맵을 템플릿으로 만들어 등급을 둔다', async (p) => {
        await p.goto(eventUrl(productionId, 'seatmap'));
        await p.getByRole('button', { name: /^템플릿으로 시작/ }).click();
        await dialog(p).getByRole('button', { name: /소극장 · 블랙박스/ }).click();
        await dialog(p).getByRole('button', { name: '이 템플릿으로 만들기' }).click();
        await expectText(p, /템플릿 '.+'로 시작했습니다/);
        await p.getByRole('tab', { name: /좌석 채우기/ }).click();
        await p.getByRole('button', { name: '빈 구역 모두 채우기' }).click();
        await p.getByRole('button', { name: '좌석맵 저장' }).click();
        await expectText(p, /\d{2}:\d{2}에 저장함/);
      }, { covers: ['partner.seatmap.save'] });
      await recorder.step(a, '그 등급을 당분간 팔지 않는 규칙을 더하고 저장한다', async (p) => {
        await p.goto(eventUrl(productionId, 'sale-policy'));
        await p.getByRole('button', { name: '새 규칙' }).click();
        await p.getByRole('radio', { name: /등급/ }).check();
        await p.getByLabel('규칙 이름').fill('시야석은 나중에 판매');
        await p.getByLabel('판매하지 않을 등급').selectOption({ index: 1 });
        await p.getByRole('button', { name: '폼 값을 규칙에 넣기' }).click();
        await p.getByRole('button', { name: '판매 정책 저장' }).click();
        await expectText(p, '저장했습니다');
      }, { covers: ['partner.policy.rule-tier', 'partner.policy.save'] });
    },
  },
  {
    id: 'P28-devices',
    app: 'partner',
    title: '공연 날 쓸 기기를 배치하고, 스태프에게 초대를 다시 보내고, 매표소 기록을 받는다',
    async run(ctx) {
      const { recorder } = ctx;
      const show = await ownShow(ctx, '기기 배치');
      const a = await consoleActor(ctx, '파트너 관리자', WHO.partnerAdmin);
      await recorder.step(a, '스태프를 초대하고, 못 받았다고 해 다시 보낸다', async (p) => {
        const email = `v-again-${tag()}@peaket.test`;
        await p.goto(eventUrl(show.productionId, 'staff'));
        await p.getByRole('tab', { name: '스태프' }).click();
        await p.getByLabel(/초대할 이메일/).fill(email);
        await p.getByRole('button', { name: '초대 보내기' }).click();
        await p.getByRole('button', { name: `${email} 재발송` }).click();
        await expectText(p, /다시 보냈습니다/);
      }, { covers: ['partner.staff.resend'] });
      await recorder.step(a, '기기 한 대를 구역과 모드를 정해 배치했다가 바꾸고 뺀다', async (p) => {
        await p.getByRole('tab', { name: /기기|현장/ }).first().click();
        await p.getByRole('button', { name: '기기 배치', exact: true }).first().click();
        await dialog(p).getByRole('combobox').first().selectOption({ index: 1 });
        await dialog(p).locator('button').last().click();
        await p.getByRole('button', { name: / 배치 바꾸기$/ }).first().click();
        await dialog(p).getByRole('combobox').last().selectOption({ index: 1 });
        await dialog(p).locator('button').last().click();
        await p.getByRole('button', { name: /배치 빼기/ }).first().click();
        await dialog(p).getByRole('button', { name: '배치 빼기' }).click();
        await p.getByRole('button', { name: / 배치 바꾸기$/ }).first().waitFor({ state: 'detached' });
      }, { covers: ['partner.ops.placement'] });
      await recorder.step(a, '매표소에서 판 기록을 파일로 받는다', async (p) => {
        await p.getByRole('tab', { name: '매표소 판매' }).click();
        const on = p.getByRole('button', { name: /매표소 판매 켜기/ });
        if (await on.isVisible()) {
          await on.click();
          await dialog(p).getByRole('button', { name: '매표소 판매 켜기' }).click();
        }
        const download = p.waitForEvent('download');
        await p.getByRole('button', { name: /내려받기/ }).click();
        await download;
      }, { covers: ['partner.boxoffice.download'] });
    },
  },
  {
    id: 'P29-account',
    app: 'partner',
    title: '보던 화면으로 로그인해 돌아가고, 다른 기기를 끊고, 휴대폰으로 본다',
    async run(ctx) {
      const { recorder, stage } = ctx;
      const key = WHO.partnerMember;
      const visitor = await recorder.actor('파트너 담당자');
      await untilNextCode(stage, key);
      await recorder.step(visitor, '로그인하지 않고 연 화면으로, 로그인한 뒤 돌아온다', async (p) => {
        await p.goto(`${URLS.partnerWeb}/products`);
        await loginOnScreen(p, stage, key, { email: adminEmail(stage, key), password: adminSecrets(stage, key).password });
        await p.waitForURL(/\/products/);
      }, { covers: ['partner.login.redirect'] });
      await untilNextCode(stage, key);
      const elsewhere = await loginAdmin(stage, key);
      ctx.cleanup(() => signOutAdmin(elsewhere).catch(() => undefined));
      await recorder.step(visitor, '다른 곳에 남은 로그인을 끝낸다', async (p) => {
        await p.goto(`${URLS.partnerWeb}/settings/account`);
        const end = p.getByRole('button', { name: /끝내기|로그아웃시키기|끊기/ });
        await end.first().click();
        await end.first().waitFor({ state: 'detached' });
      }, { covers: ['partner.account.sessions'] });
      const show = await ownShow(ctx, '휴대폰으로 보기');
      const phone = await consoleActor(ctx, '이동 중인 파트너 관리자', WHO.partnerAdmin, { size: SCREEN.phone });
      await recorder.step(phone, '휴대폰에서 메뉴를 열어 공연을 보고, 명단은 큰 화면에서 보라고 안내한다', async (p) => {
        await p.goto(URLS.partnerWeb);
        await p.getByRole('button', { name: /메뉴/ }).first().click();
        await p.keyboard.press('Escape');
        await p.goto(eventUrl(show.productionId, 'settlement'));
        await p.getByRole('tab', { name: '예매자 명단' }).click();
        await expectText(p, '예매자 명단 보기와 내려받기는 태블릿이나 데스크톱에서 합니다');
      }, { covers: ['partner.shell.phone'] });
    },
  },
  {
    id: 'P30-must-change-password',
    app: 'partner',
    title: '비밀번호가 샌 것 같으면 바꾼 뒤에만 쓸 수 있다',
    async run({ recorder, stage }) {
      const key = WHO.partnerMember;
      const email = adminEmail(stage, key);
      const [row] = stage.rows('identity', `select password_change_required as "isRequired" from admin_account where email = ${lit(email)}`);
      if (!row?.isRequired) throw new Error('비밀번호를 바꿔야 하는 상태의 파트너 계정이 없습니다. C05-must-change-password의 설명처럼 상태를 만든 뒤 찍어 주세요');
      const a = await recorder.actor('파트너 담당자');
      await untilNextCode(stage, key);
      await recorder.step(a, '로그인하면 콘솔 대신 비밀번호를 바꾸라는 카드가 나온다', async (p) => {
        await p.goto(`${URLS.partnerWeb}/login`);
        await loginOnScreen(p, stage, key, { email, password: adminSecrets(stage, key).password });
        await expectText(p, '비밀번호를 바꿔 주세요');
      }, { covers: ['partner.login.must-change-password'] });
    },
  },
  {
    id: 'P31-payout-change',
    app: 'partner',
    title: '정산 계좌를 바꾼다(이 PC의 흉내 지급 서버)',
    async run(ctx) {
      const { recorder, stage } = ctx;
      const key = WHO.partnerAdmin;
      const a = await consoleActor(ctx, '파트너 관리자', key);
      await recorder.step(a, '예금주가 다른 계좌는 받지 않는다', async (p) => {
        await p.goto(`${URLS.partnerWeb}/settings/payout`);
        await p.getByRole('button', { name: '계좌 바꾸기' }).click();
        await p.getByLabel('은행').selectOption({ index: 1 });
        await p.getByLabel('계좌번호').fill('00000000000');
        await p.getByLabel('예금주').fill('다른 사람');
        await dialog(p).locator('button').last().click();
        await p.getByLabel('비밀번호').last().fill(adminSecrets(stage, key).password);
        await p.getByLabel('인증 앱의 6자리 코드').fill(await freshCode(stage, key));
        await dialog(p).locator('button').last().click();
        await p.getByRole('alert').first().waitFor();
      }, { covers: ['partner.payout.change'] });
    },
  },
];
