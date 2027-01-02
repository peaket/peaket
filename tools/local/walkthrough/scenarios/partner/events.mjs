// 파트너의 등록 뒤 일: 고치기, 회차 취소와 연기, 정산과 명단, 공연 결과, 판매자 정보
import { createStatements, relabelPaymentsForSettlement } from '../../../flows/lib/settlement.mjs';
import { solidPng } from '../../../flows/lib/event.mjs';
import { lit, URLS } from '../../../flows/lib/stage.mjs';
import { adminSecrets, freshCode, untilNextCode } from '../../lib/actors.mjs';
import { consoleActor, draftShow, kstInput, ownShow, soldShow, tag, WHO } from '../../lib/consoles.mjs';
import { reauthOnScreen } from '../../lib/console-ui.mjs';
import { expectGone, expectText } from '../../lib/expect.mjs';

const eventUrl = (productionId, tab) => `${URLS.partnerWeb}/events/${productionId}${tab ? `/${tab}` : ''}`;
const confirmIn = (p, name) => p.getByRole('alertdialog').or(p.getByRole('dialog')).last().getByRole('button', { name }).click();

export default [
  {
    id: 'P17-edit',
    app: 'partner',
    title: '등록한 공연의 그림과 회차를 고치고, 승인을 다시 받기 전에 취소한다',
    async run(ctx) {
      const { recorder } = ctx;
      const a = await consoleActor(ctx, '파트너 관리자', WHO.partnerAdmin);
      const show = await ownShow(ctx, '등록 뒤 고치기', { openInMs: 20 * 60_000 });
      await recorder.step(a, '상세 이미지를 한 장 더 올린다', async (p) => {
        await p.goto(eventUrl(show.productionId, 'edit'));
        const slot = p.getByRole('group', { name: /^상세 이미지/ });
        await slot.locator('input[type=file]').first().setInputFiles({ name: 'more.png', mimeType: 'image/png', buffer: solidPng(900, 600, [22, 160, 133]) });
        for (const box of await p.getByRole('textbox', { name: /^대체 텍스트/ }).all()) await box.fill('두 번째 상세 이미지');
        await p.getByRole('button', { name: '이미지 올리기' }).click();
        await expectText(p, /이미지 1장을 올렸습니다/, { timeoutMs: 45_000 });
      }, { covers: ['partner.edit.image-upload'] });
      await recorder.step(a, '차례를 바꾸고 대체 텍스트를 고친 뒤 크게 본다', async (p) => {
        await p.getByRole('button', { name: '상세 2 위로' }).click();
        await expectText(p, /위로 옮겼습니다/);
        await p.getByRole('button', { name: '상세 1 대체 텍스트 고치기' }).click();
        await p.getByRole('textbox', { name: '상세 1 대체 텍스트' }).fill('공연장 안내 그림');
        await p.getByRole('button', { name: '상세 1 대체 텍스트 저장' }).click();
        await expectText(p, /대체 텍스트를 저장했습니다/);
        await p.getByRole('button', { name: '상세 1 크게 보기' }).click();
        await p.keyboard.press('Escape');
      }, { covers: ['partner.edit.image-order', 'partner.edit.image-alt', 'partner.edit.image-view'] });
      await recorder.step(a, '필요 없는 이미지를 지운다', async (p) => {
        await p.getByRole('button', { name: '상세 2 지우기' }).click();
        await confirmIn(p, '이미지 지우기');
        await expectText(p, /이미지를 지웠습니다/);
      }, { covers: ['partner.edit.image-delete'] });
      await recorder.step(a, '회차 시각을 늦추면 판매 승인을 다시 받아야 한다고 묻는다', async (p) => {
        const field = p.getByRole('textbox', { name: /^공연 종료 예정/ }).first();
        await field.fill(kstInput(Date.parse(show.endsAt) + 30 * 60_000));
        await p.getByRole('button', { name: '1회차 저장' }).click();
        await confirmIn(p, '변경을 저장하고 판매 승인 요청');
        await expectText(p, /판매 승인을 받으면 공개됩니다/);
      }, { covers: ['partner.edit.round', 'partner.review.reapproval'] });
      await recorder.step(a, '생각을 바꿔 변경을 취소하면 마지막 승인 내용으로 돌아간다', async (p) => {
        await p.goto(eventUrl(show.productionId, 'sale-review'));
        await p.getByRole('button', { name: '변경 취소' }).first().click();
        await confirmIn(p, '변경 취소');
        await expectText(p, '판매 승인이 끝났습니다.');
      }, { covers: ['partner.review.cancel-change'] });
    },
  },
  {
    id: 'P18-draft-rounds',
    app: 'partner',
    title: '아직 승인받지 않은 공연에 회차를 더하고 빼다가 공연을 지운다',
    async run(ctx) {
      const { recorder } = ctx;
      const title = `[영상] 취소한 기획 ${tag()}`;
      const { productionId } = await draftShow(ctx, title);
      const a = await consoleActor(ctx, '파트너 관리자', WHO.partnerAdmin);
      await recorder.step(a, '회차를 하나 더한다', async (p) => {
        await p.goto(eventUrl(productionId, 'edit'));
        await p.getByRole('button', { name: '회차 더하기' }).click();
        const at = Date.now() + 30 * 86_400_000;
        await p.getByRole('textbox', { name: /^공연 시작/ }).last().fill(kstInput(at));
        await p.getByRole('textbox', { name: /^공연 종료 예정/ }).last().fill(kstInput(at + 2 * 3_600_000));
        await p.getByRole('textbox', { name: /^입장 시작/ }).last().fill(kstInput(at - 3_600_000));
        await p.getByRole('textbox', { name: /^오픈 시각/ }).last().fill(kstInput(at - 12 * 86_400_000 + (Date.now() % 500) * 60_000));
        await p.getByRole('button', { name: '새 회차 저장' }).click();
        await expectText(p, '회차를 더했습니다');
      }, { covers: ['partner.edit.round-add'] });
      await recorder.step(a, '더한 회차를 다시 지운다', async (p) => {
        await p.getByRole('button', { name: '2회차 지우기' }).click();
        await confirmIn(p, '회차 지우기');
        await p.getByRole('button', { name: '2회차 지우기' }).waitFor({ state: 'detached' });
      }, { covers: ['partner.edit.round-delete'] });
      await recorder.step(a, '하지 않기로 한 공연을 지우면 목록에서 사라진다', async (p) => {
        await p.getByRole('button', { name: '공연 지우기' }).click();
        await confirmIn(p, '공연 지우기');
        await p.waitForURL(/\/events$/);
        await expectGone(p, title);
      }, { covers: ['partner.edit.delete'] });
    },
  },
  {
    id: 'P19-cancellation',
    app: 'partner',
    title: '회차를 취소해 달라고 요청하고, 판정과 확정을 거쳐 환불되는 것을 본다',
    async run(ctx) {
      const { recorder, stage } = ctx;
      const { show } = await soldShow(ctx, '회차 취소');
      const a = await consoleActor(ctx, '파트너 관리자', WHO.partnerAdmin);
      const lead = await consoleActor(ctx, '총괄 책임자', WHO.lead);
      const other = await consoleActor(ctx, '다른 총괄 책임자', WHO.otherLead);
      await recorder.step(a, '까닭을 비우고 보내면 적어 달라고 한다', async (p) => {
        await p.goto(eventUrl(show.productionId, 'cancellation'));
        await p.getByRole('radio', { name: '취소' }).check();
        await p.getByRole('button', { name: '요청 보내기' }).click();
        await p.getByRole('alert').first().waitFor();
      }, { covers: ['partner.cancel.validation'] });
      await recorder.step(a, '출연자 부상으로 취소를 요청한다', async (p) => {
        await p.getByLabel(/^사유/).fill('영상 촬영: 출연자가 다쳐 공연을 할 수 없습니다');
        await p.getByLabel(/증빙 참조/).fill('진단서 2027-0001');
        await p.getByLabel(/귀책 의견/).selectOption({ label: '주최 측 귀책' });
        await p.getByRole('button', { name: '요청 보내기' }).click();
        await p.getByRole('button', { name: '취소 요청 보내기' }).click();
        await expectText(p, '요청 접수 · 완료');
      }, { covers: ['partner.cancel.request'] });
      const [{ id: requestId }] = stage.rows('ops', `select id from event_cancellation_request where event_id = ${lit(show.eventId)} order by requested_at desc limit 1`);
      const url = `${URLS.console}/cancellations/${requestId}`;
      const judge = async (p) => {
        await p.getByRole('radio', { name: '주최 측 귀책' }).check();
        await p.getByLabel(/판정 사유/).fill('진단서를 확인함');
        await p.getByLabel(/팬 통지 사유/).fill('출연자의 건강 문제로 공연을 취소합니다');
        await p.getByRole('button', { name: /판정 저장/ }).click();
        await expectText(p, /판정을 저장하고 미리보기를 계산했습니다/);
      };
      await recorder.step(lead, '총괄 책임자가 누구 책임인지 판정하고, 돌려줄 금액과 팬에게 갈 글을 미리 본다', async (p) => {
        await p.goto(url);
        await judge(p);
        await expectText(p, '환급 총액');
        await p.getByRole('group', { name: '받는 분' }).getByRole('button', { name: '양도받은 분' }).click();
      }, { covers: ['console.cancel.judge', 'console.cancel.notice'] });
      await recorder.step(other, '다른 총괄 책임자가 다시 살펴봐 달라고 돌려보낸다', async (p) => {
        await p.goto(url);
        await p.getByRole('button', { name: '반려', exact: true }).last().click();
        const d = p.getByRole('dialog').last();
        await d.getByLabel(/반려 사유/).fill('배상 대상 수를 한 번 더 확인해 주세요');
        await d.getByRole('button', { name: '반려합니다' }).click();
        await expectText(p, '반려했습니다.');
      }, { covers: ['console.cancel.reject'] });
      await recorder.step(lead, '총괄 책임자가 확인하고 다시 판정한다', async (p) => {
        await p.reload();
        await judge(p);
      }, { covers: ['console.cancel.judge'] });
      await untilNextCode(stage, WHO.otherLead);
      await recorder.step(other, '다른 총괄 책임자가 다시 인증하고 확정한다', async (p) => {
        await p.reload();
        await p.getByRole('button', { name: /^확정/ }).click();
        await p.getByRole('button', { name: '다시 인증하고 확정합니다' }).click();
        await reauthOnScreen(p, stage, WHO.otherLead);
        await expectText(p, /확정했습니다/, { timeoutMs: 30_000 });
      }, { covers: ['console.cancel.approve'] });
      await recorder.step(lead, '총괄 책임자가 환불 진행률을 본다', async (p) => {
        await p.reload();
        await p.getByRole('progressbar', { name: '일괄 환불 진행률' }).waitFor({ timeout: 45_000 });
      }, { covers: ['console.cancel.progress'] });
      await recorder.step(a, '파트너 화면에서도 확정과 환불 진행을 본다', async (p) => {
        await p.reload();
        await expectText(p, '확정 · 완료', { timeoutMs: 45_000 });
        await expectText(p, '환불 진행률');
      }, { covers: ['partner.cancel.status'] });
    },
  },
  {
    id: 'P20-postpone-rejected',
    app: 'partner',
    title: '연기를 요청했다가 최종 반려된다',
    async run(ctx) {
      const { recorder, stage } = ctx;
      const show = await ownShow(ctx, '연기 요청');
      const a = await consoleActor(ctx, '파트너 관리자', WHO.partnerAdmin);
      const lead = await consoleActor(ctx, '총괄 책임자', WHO.lead);
      await recorder.step(a, '새 날짜를 적어 연기를 요청한다', async (p) => {
        await p.goto(eventUrl(show.productionId, 'cancellation'));
        await p.getByRole('radio', { name: '연기' }).check();
        await p.getByLabel(/바뀐 일시/).fill(kstInput(Date.parse(show.startsAt) + 14 * 86_400_000));
        await p.getByLabel(/^사유/).fill('영상 촬영: 공연장 공사가 늦어집니다');
        await p.getByRole('button', { name: '요청 보내기' }).click();
        await p.getByRole('button', { name: '연기 요청 보내기' }).click();
        await expectText(p, '요청 접수 · 완료');
      }, { covers: ['partner.cancel.postpone'] });
      const [{ id: requestId }] = stage.rows('ops', `select id from event_cancellation_request where event_id = ${lit(show.eventId)} order by requested_at desc limit 1`);
      await recorder.step(lead, '총괄 책임자가 먼저 판정한다', async (p) => {
        await p.goto(`${URLS.console}/cancellations/${requestId}`);
        await p.getByRole('radio', { name: '공연 내용 변경' }).check();
        await p.getByLabel(/판정 사유/).fill('공사 일정을 확인함');
        await p.getByLabel(/팬 통지 사유/).fill('공연장 사정으로 날짜를 바꿉니다');
        await p.getByRole('button', { name: /판정 저장/ }).click();
        await expectText(p, /판정을 저장하고 미리보기를 계산했습니다/);
      }, { covers: ['console.cancel.judge'] });
      await untilNextCode(stage, WHO.lead);
      await recorder.step(lead, '공사가 제때 끝난다는 연락을 받고 요청을 여기서 끝낸다', async (p) => {
        await p.getByRole('button', { name: /최종 반려/ }).click();
        const d = p.getByRole('dialog').last();
        await d.getByLabel(/반려 사유/).fill('공사가 제때 끝나 예정대로 공연합니다');
        await d.getByRole('button', { name: '다시 인증하고 최종 반려합니다' }).click();
        await reauthOnScreen(p, stage, WHO.lead);
        await expectText(p, /요청을 최종 반려했습니다/);
      }, { covers: ['console.cancel.final-reject'] });
      await recorder.step(a, '파트너가 반려된 까닭을 본다', async (p) => {
        await p.reload();
        await expectText(p, '반려 · 요청 끝남');
        await expectText(p, '공사가 제때 끝나 예정대로 공연합니다');
      }, { covers: ['partner.cancel.rejected'] });
    },
  },
  {
    id: 'P21-settlement',
    app: 'partner',
    title: '판 표의 현황과 명단을 보고, 정산서를 받아 이의를 낸다',
    async run(ctx) {
      const { recorder, stage } = ctx;
      const { show, orders } = await soldShow(ctx, '정산과 명단', { buyers: 2 });
      await relabelPaymentsForSettlement(stage, { adjusted() {} }, show.eventId);
      await createStatements(stage, show);
      const a = await consoleActor(ctx, '파트너 관리자', WHO.partnerAdmin);
      await recorder.step(a, '판매 현황에서 팔린 수와 구역별 잔여석, 날짜별 판매를 본다', async (p) => {
        await p.goto(eventUrl(show.productionId, 'live'));
        await p.getByRole('region', { name: '날짜별 판매' }).first().waitFor();
        await p.getByRole('button', { name: '새로고침' }).click();
        for (const button of await p.getByRole('button', { name: '표로 보기' }).all()) await button.click();
        await p.getByRole('region', { name: '구역별 잔여석 표' }).waitFor({ timeout: 90_000 });
      }, { covers: ['partner.live.tiles', 'partner.live.minutes', 'partner.live.sections', 'partner.live.daily', 'partner.live.refresh'] });
      await recorder.step(a, '정산서의 금액을 보고 파일로 받는다', async (p) => {
        await p.goto(eventUrl(show.productionId, 'settlement'));
        await expectText(p, '토스페이먼츠 일반');
        await p.getByRole('button', { name: /정산서 내려받기$/ }).click();
        const download = p.waitForEvent('download');
        await p.getByRole('button', { name: '파일 받기' }).click();
        await download;
      }, { covers: ['partner.settle.view', 'partner.settle.download'] });
      await recorder.step(a, '수수료가 계약과 달라 보여 이의를 낸다', async (p) => {
        await p.getByRole('button', { name: '이의 제기', exact: true }).first().click();
        const d = p.getByRole('dialog', { name: '정산서 이의 제기' });
        await d.getByRole('radio').first().check();
        await d.getByLabel(/설명/).fill('영상 촬영: 수수료율을 확인해 주세요');
        await d.getByRole('button', { name: '이의 제기하기' }).click();
        await expectText(p, /이의를 접수했습니다/);
      }, { covers: ['partner.settle.dispute'] });
      await recorder.step(a, '예매자 명단을 등급과 예매번호로 찾는다', async (p) => {
        await p.getByRole('tab', { name: '예매자 명단' }).click();
        await expectText(p, /예매 2건/);
        await p.getByLabel('예매번호').fill(orders[0].paid.orderId);
        await p.getByRole('search', { name: '명단 거르기' }).getByRole('button', { name: '찾기' }).click();
        await expectText(p, /예매 1건/);
      }, { covers: ['partner.roster.view'] });
      await untilNextCode(stage, WHO.partnerAdmin);
      await recorder.step(a, '사유를 적고 패스키로 확인한 뒤 명단을 내려받는다', async (p) => {
        await p.getByRole('button', { name: '명단 내려받기' }).click();
        const d = p.getByRole('dialog', { name: '예매자 명단 내려받기' });
        await d.getByLabel(/다운로드 사유/).fill('영상 촬영: 동문 입장 확인용');
        await d.getByLabel(/비밀번호/).fill(adminSecrets(stage, WHO.partnerAdmin).password);
        await d.getByLabel(/인증 앱 코드/).fill(await freshCode(stage, WHO.partnerAdmin));
        const download = p.waitForEvent('download', { timeout: 30_000 });
        await d.getByRole('button', { name: /명단 내려받기|내려받기/ }).last().click();
        await download;
      }, { covers: ['partner.roster.export'] });
      await recorder.step(a, '누가 왜 내려받았는지 이력에 남은 것을 본다', async (p) => {
        await p.getByRole('tab', { name: '다운로드 이력' }).click();
        await expectText(p, '영상 촬영: 동문 입장 확인용');
      }, { covers: ['partner.roster.log'] });
      await recorder.step(a, '공연 결과와 부정 예매 조치는 언제부터 볼 수 있는지 알려 준다', async (p) => {
        await p.getByRole('tab', { name: '공연 결과' }).click();
        await expectText(p, '아직 공연 결과가 없습니다');
        await p.getByRole('tab', { name: '부정 예매 조치' }).click();
        await expectText(p, /부터 볼 수 있습니다|조치/);
      }, { covers: ['partner.result.not-yet', 'partner.fraud.report'] });
    },
  },
  {
    id: 'P22-result',
    app: 'partner',
    title: '끝난 공연의 결과를 보고 PEAKET의 권고에 답한다',
    async run(ctx) {
      const { recorder, stage } = ctx;
      // 권고가 달린 회차는 관제가 결정을 남겨야 생긴다(C33-report)
      const [decision] = stage.rows('ops', `select event_id as "eventId" from decision_record where partner_note is not null and status <> 'WITHDRAWN' order by decided_at desc limit 1`);
      if (decision === undefined) throw new Error('파트너에게 보일 권고가 없습니다. 관제의 C33-report를 먼저 찍어 주세요');
      const [{ productionId }] = stage.rows('core', `select production_id as "productionId" from event where id = ${lit(decision.eventId)}`);
      const a = await consoleActor(ctx, '파트너 관리자', WHO.partnerAdmin);
      await recorder.step(a, '얼마나 원했고 어디에서 떠났고 얼마나 빨리 팔렸는지 본다', async (p) => {
        await p.goto(`${eventUrl(productionId, 'settlement')}?round=${decision.eventId}`);
        await p.getByRole('tab', { name: '공연 결과' }).click();
        await expectText(p, '얼마나 빨리 팔렸나');
      }, { covers: ['partner.result.summary'] });
      await recorder.step(a, '지난 회차의 판매 속도와 겹쳐 본다', async (p) => {
        await p.getByRole('button', { name: '지난 회차와 겹쳐 보기' }).click();
        await p.getByLabel('공연', { exact: true }).selectOption({ index: 1 });
        await p.getByLabel('겹쳐 볼 지난 회차').selectOption({ index: 1 });
        await expectText(p, /누적 판매율: 이 회차와|아직 결과가 없습니다/);
      }, { covers: ['partner.result.compare'] });
      await recorder.step(a, '권고를 받아들인다고 답했다가 바꾼다', async (p) => {
        const change = p.getByRole('button', { name: '답 바꾸기' });
        if (await change.isVisible()) await change.click();
        await p.getByRole('button', { name: '받아들임', exact: true }).click();
        await change.click();
        await p.getByRole('button', { name: '받아들이지 않음', exact: true }).click();
        await change.waitFor();
      }, { covers: ['partner.result.recommendation'] });
    },
  },
  {
    id: 'P23-seller',
    app: 'partner',
    title: '판매자 정보를 바꿔 달라고 요청하고 운영자가 확인한다',
    async run(ctx) {
      const { recorder, stage } = ctx;
      const a = await consoleActor(ctx, '파트너 관리자', WHO.partnerAdmin);
      const op = await consoleActor(ctx, '관제 운영자', WHO.operator);
      const [{ promoterId }] = stage.rows('identity', `select promoter_id as "promoterId" from admin_account where id = ${lit(stage.secrets.accounts[WHO.partnerAdmin].id)}`);
      await recorder.step(a, '주소가 바뀌었다고 변경을 요청한다', async (p) => {
        await p.goto(`${URLS.partnerWeb}/settings/seller`);
        await p.getByRole('button', { name: '변경 요청' }).click();
        const d = p.getByRole('dialog', { name: '판매자 정보 변경 요청' });
        await d.getByRole('checkbox', { name: /주소/ }).check();
        await d.getByLabel(/주소.*새 값|새 값/).last().fill('서울특별시 예시구 새길 7');
        await d.getByLabel(/근거 서류/).fill('임대차계약서 2027-0003');
        await d.getByRole('button', { name: '변경을 요청합니다' }).click();
        await d.waitFor({ state: 'hidden' });
      }, { covers: ['partner.seller.change'] });
      await recorder.step(op, '운영자가 지금 값과 바꿀 값을 견주고, 서류가 달라 반려한다', async (p) => {
        await p.goto(`${URLS.console}/partners/${promoterId}`);
        await p.getByRole('tab', { name: '판매자 정보' }).click();
        await expectText(p, '검토 중인 변경 요청');
        await p.getByRole('button', { name: '반려', exact: true }).click();
        await p.getByLabel(/사유 범주/).selectOption({ index: 1 });
        await p.getByLabel(/내부 사유/).fill('영상 촬영: 주소가 서류와 다름');
        await p.getByRole('button', { name: /반려/ }).last().click();
        await expectText(p, '검토할 판매자 정보 변경 요청이 없습니다.');
      }, { covers: ['console.partner.seller-review'] });
      await recorder.step(a, '파트너가 반려됐다는 것과 까닭을 본다', async (p) => {
        await p.reload();
        await expectText(p, /최근 변경 요청.*반려/);
      }, { covers: ['partner.seller.change'] });
    },
  },
];
