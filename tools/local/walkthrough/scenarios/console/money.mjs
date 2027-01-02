// 관제의 판매 승인과 정산, 부정 거래 조사, 분석 도우미
import { submitEvent } from '../../../flows/lib/event.mjs';
import { lit, URLS } from '../../../flows/lib/stage.mjs';
import { untilNextCode } from '../../lib/actors.mjs';
import { asAdmin, consoleActor, kstInput, ownShow, tag, WHO } from '../../lib/consoles.mjs';
import { reauthOnScreen } from '../../lib/console-ui.mjs';
import { expectText } from '../../lib/expect.mjs';

/** 부정 거래 조사관으로 지정된 시드 총괄 책임자 */
const INVESTIGATOR = 'second-commander';
const at = (path) => `${URLS.console}${path}`;
const dialog = (p) => p.getByRole('dialog').or(p.getByRole('alertdialog')).last();
const PNG_1PX = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

export default [
  {
    id: 'C50-new-artist',
    app: 'console',
    title: '파트너가 적은 새 아티스트를 찾아보고, 없으면 새로 만들어 잇고 승인한다',
    async run(ctx) {
      const { recorder } = ctx;
      const artist = `영상밴드 ${tag()}`;
      const show = await asAdmin(ctx, WHO.partnerAdmin, (partner) => submitEvent({ stage: ctx.stage, partner, title: '새 아티스트의 첫 공연', artists: [{ name: artist }] }));
      const a = await consoleActor(ctx, '관제 운영자', WHO.operator);
      await recorder.step(a, '연결되지 않은 아티스트가 있으면 승인할 수 없다', async (p) => {
        await p.goto(at(`/sale-reviews/${show.productionId}`));
        await expectText(p, artist);
        await p.getByRole('button', { name: '판매 승인', exact: true }).and(p.locator(':disabled')).waitFor();
      }, { covers: ['console.sale.artist'] });
      await recorder.step(a, '이름으로 찾아도 없어 새로 만들어 잇는다', async (p) => {
        const search = p.locator('form').filter({ has: p.getByRole('textbox', { name: `${artist} 아티스트 찾기` }) });
        await search.getByRole('textbox').fill(artist);
        await search.getByRole('button', { name: '찾기' }).click();
        await p.getByRole('button', { name: '새로 만들기' }).click();
        const d = dialog(p);
        await d.getByRole('button', { name: '만들고 연결' }).click();
        await d.waitFor({ state: 'hidden' });
        await p.getByRole('textbox', { name: `${artist} 아티스트 찾기` }).waitFor({ state: 'detached' });
      }, { covers: ['console.sale.artist'] });
    },
  },
  {
    id: 'C40-sale-operations',
    app: 'console',
    title: '승인한 공연의 오픈을 늦추고 규모를 올리고, 판매를 중지했다가 다시 연다',
    async run(ctx) {
      const { recorder, stage } = ctx;
      const show = await ownShow(ctx, '승인 뒤 운영', { openInMs: 3 * 3_600_000 });
      const url = at(`/sale-reviews/${show.productionId}`);
      const lead = await consoleActor(ctx, '총괄 책임자', WHO.lead);
      const other = await consoleActor(ctx, '다른 총괄 책임자', WHO.otherLead);
      await recorder.step(lead, '파트너와 통화하고 오픈을 30분 늦춘다', async (p) => {
        await p.goto(url);
        await p.getByRole('button', { name: '오픈 미루기' }).click();
        const d = dialog(p);
        await d.locator('input[type=datetime-local]').fill(kstInput(Date.now() + 3.5 * 3_600_000));
        await d.locator('textarea').fill('영상 촬영: 공연장 확인이 늦어짐');
        await d.getByPlaceholder(/담당자와 통화/).fill('19:40 담당자와 통화해 동의받음');
        await d.getByRole('button', { name: '다시 인증하고 미루기' }).click();
        await reauthOnScreen(p, stage, WHO.lead);
        await expectText(p, /미뤘습니다/);
      }, { covers: ['console.sale.delay-open'] });
      await recorder.step(lead, '찜이 많아 규모를 중형으로 올린다', async (p) => {
        await p.getByRole('button', { name: '규모 올리기' }).first().click();
        const d = dialog(p);
        await d.getByLabel(/올릴 규모/).selectOption({ label: '중형' });
        await d.locator('textarea').fill('영상 촬영: 찜이 예상보다 많음');
        await d.locator('button[type=submit]').click();
        await expectText(p, /올렸습니다/);
      }, { covers: ['console.sale.scale'] });
      const suspend = async (actor, key, open, covers, title) => {
        await recorder.step(actor, title, async (p) => {
          await p.goto(url);
          await p.getByRole('button', { name: open }).click();
          await dialog(p).locator('textarea').fill('영상 촬영: 판매 조건을 다시 확인함');
          await dialog(p).locator('button[type=submit]').click();
          await reauthOnScreen(p, stage, key);
          await expectText(p, /승인을 기다|요청했습니다/);
        }, { covers });
      };
      const approve = (actor, key, title) =>
        recorder.step(actor, title, async (p) => {
          const [{ id }] = stage.rows('ops', `select id from ops_command where state = 'PENDING_APPROVAL' and type in ('SALE_STOP', 'SALE_RESUME') and params::text like ${lit(`%${show.productionId}%`)} order by created_at desc limit 1`);
          await p.goto(at(`/commands/${id}`));
          await p.getByRole('button', { name: '승인', exact: true }).click();
          await reauthOnScreen(p, stage, key);
          await p.getByRole('button', { name: '승인', exact: true }).waitFor({ state: 'detached', timeout: 30_000 });
        }, { covers: ['console.sale.suspend'] });
      await untilNextCode(stage, WHO.lead);
      await suspend(lead, WHO.lead, /판매 중지/, ['console.sale.suspend'], '판매 조건이 잘못된 것을 알고 판매 중지를 요청한다');
      await approve(other, WHO.otherLead, '다른 총괄 책임자가 중지를 승인한다');
      await untilNextCode(stage, WHO.lead);
      await suspend(lead, WHO.lead, /판매 재개/, ['console.sale.suspend'], '고친 것을 확인하고 재개를 요청한다');
      await untilNextCode(stage, WHO.otherLead);
      await approve(other, WHO.otherLead, '다른 총괄 책임자가 재개를 승인한다');
      await untilNextCode(stage, WHO.lead);
      await recorder.step(lead, '공연장이 문을 닫아 플랫폼이 먼저 회차 취소를 시작한다', async (p) => {
        await p.goto(url);
        await p.getByRole('button', { name: /회차 취소/ }).first().click();
        const d = dialog(p);
        await d.getByRole('radio').first().check();
        await d.locator('textarea').fill('영상 촬영: 공연장 안전 점검');
        await d.getByRole('button', { name: '회차 취소를 요청합니다' }).click();
        await reauthOnScreen(p, stage, WHO.lead);
        await p.waitForURL(/\/cancellations\//);
      }, { covers: ['console.sale.cancel-event'] });
    },
  },
  {
    id: 'C41-sale-links',
    app: 'console',
    title: '처음 보는 공연장을 새로 만들어 잇고, 추가 오픈을 취소한다',
    async run(ctx) {
      const { recorder, stage } = ctx;
      // 시드에 하나 있다. 한 번 이으면 다시 쓸 수 없다
      const [pending] = stage.rows('core', `select id from production where sale_review = 'SUBMITTED' and requested_place is not null and place_id is null order by created_at desc limit 1`);
      if (pending === undefined) throw new Error('새 공연장을 적은 승인 대기 공연이 없습니다');
      const a = await consoleActor(ctx, '관제 운영자', WHO.operator);
      await recorder.step(a, '기존 공연장에 없어 새로 만들어 잇는다', async (p) => {
        await p.goto(at(`/sale-reviews/${pending.id}`));
        await p.getByRole('textbox', { name: '공연장 찾기' }).fill('영상');
        await p.getByRole('button', { name: '찾기' }).first().click();
        await p.getByRole('button', { name: '새로 만들기' }).first().click();
        for (const box of await dialog(p).locator('input').all()) if ((await box.inputValue()) === '') await box.fill('서울');
        await dialog(p).getByRole('button', { name: '만들고 연결' }).click();
        await dialog(p).waitFor({ state: 'hidden' });
      }, { covers: ['console.sale.place'] });
      const [extra] = stage.rows('core', `select e.production_id as "productionId" from event_extra_open x join event e on e.id = x.event_id where x.status = 'SCHEDULED' and x.opens_at > now() order by x.created_at desc limit 1`);
      if (extra === undefined) throw new Error('예정된 추가 오픈이 없습니다. P26-extra-open을 먼저 찍어 주세요');
      const lead = await consoleActor(ctx, '총괄 책임자', WHO.lead);
      await recorder.step(lead, '파트너의 부탁으로 추가 오픈을 취소한다', async (p) => {
        await p.goto(at(`/sale-reviews/${extra.productionId}`));
        await p.getByRole('button', { name: '추가 오픈 취소' }).first().click();
        await dialog(p).locator('textarea').fill('영상 촬영: 파트너 요청');
        await dialog(p).getByRole('button', { name: '다시 인증하고 취소하기' }).click();
        await reauthOnScreen(p, stage, WHO.lead);
        await expectText(p, /취소했습니다/);
      }, { covers: ['console.sale.extra-open'] });
    },
  },
  {
    id: 'C42-payout',
    app: 'console',
    title: '오늘 줄 정산서를 묶어 지급을 요청하고 승인하고, 미수금을 정리한다',
    async run(ctx) {
      const { recorder, stage } = ctx;
      const op = await consoleActor(ctx, '관제 운영자', WHO.operator);
      const lead = await consoleActor(ctx, '총괄 책임자', WHO.lead);
      await recorder.step(op, '지급일마다 정산서와 결제사 잔액을 보고, 한 장을 자세히 연다', async (p) => {
        await p.goto(at('/settlements'));
        await expectText(p, '결제사 지급 가능 잔액');
        await p.getByRole('checkbox', { name: '모든 지급일 보기' }).check();
        await p.getByRole('region', { name: /^정산서/ }).getByRole('row').nth(1).getByRole('button').click();
        await dialog(p).getByRole('button', { name: '닫기' }).click();
      }, { covers: ['console.pay.list', 'console.pay.balance'] });
      await untilNextCode(stage, WHO.lead);
      const waiting = (p) => p.getByRole('tab', { name: /승인 대기/ });
      await recorder.step(lead, '승인을 기다리는 묶음의 금액과 빠진 정산서를 보고 승인한다(이 PC의 흉내 지급 서버)', async (p) => {
        await p.goto(at('/settlements'));
        await waiting(p).first().click();
        await p.getByRole('button', { name: '지급 묶음 승인하기' }).click();
        await reauthOnScreen(p, stage, WHO.lead);
        await expectText(p, /승인했습니다/, { timeoutMs: 45_000 });
      }, { covers: ['console.pay.batch'] });
      await recorder.step(lead, '다음 묶음은 금액을 다시 확인해야 해 반려한다', async (p) => {
        await p.reload();
        await waiting(p).first().click();
        await p.getByRole('button', { name: '반려하기' }).click();
        await dialog(p).getByRole('textbox').fill('영상 촬영: 보류할 정산서가 들어 있음');
        await dialog(p).getByRole('button', { name: '반려' }).click();
        await expectText(p, /반려했습니다/);
      }, { covers: ['console.pay.batch-reject'] });
      await recorder.step(op, '포트원에서 낸 일괄 지급의 번호를 적어 둔다', async (p) => {
        const [batch] = stage.rows('ops', `select to_char(due_at at time zone 'Asia/Seoul', 'YYYY-MM-DD') as day from approval_request where kind = 'PAYOUT_BATCH' and status = 'DONE' order by updated_at desc limit 1`);
        if (batch === undefined) throw new Error('실행된 지급 묶음이 없습니다');
        await p.goto(at('/settlements'));
        await p.getByLabel('지급일').first().fill(batch.day);
        await p.getByRole('textbox', { name: '포트원 일괄 지급 ID' }).fill(`bulk-video-${tag()}`);
        await p.getByRole('button', { name: '실행 기록 저장하기' }).click();
        await dialog(p).locator('button[type=submit]').click();
        await expectText(p, /저장했습니다/);
      }, { covers: ['console.pay.portone'] });
      await untilNextCode(stage, WHO.operator);
      await recorder.step(op, '파트너에게 받을 미수금 일부가 들어와 회수로 적는다', async (p) => {
        await p.goto(at('/settlements'));
        await p.getByLabel('미수금 필터').selectOption({ label: '처리할 미수금' });
        await p.getByRole('button', { name: '회수 기록' }).and(p.locator(':enabled')).first().click();
        await dialog(p).getByLabel(/회수 금액/).fill('1000');
        await dialog(p).getByLabel(/사유/).fill('영상 촬영: 파트너가 일부 입금');
        await dialog(p).getByRole('button', { name: '재인증하고 실행' }).click();
        await reauthOnScreen(p, stage, WHO.operator);
        await expectText(p, /회수/);
      }, { covers: ['console.pay.receivable'] });
    },
  },
  {
    id: 'C43-adjust-and-lookup',
    app: 'console',
    title: '정산서 금액을 고치고, 결제 하나의 상태를 결제사에 묻는다',
    async run(ctx) {
      const { recorder, stage } = ctx;
      const [statement] = stage.rows('payment', `select id from settlement_statement where status in ('NOTIFIED', 'DISPUTED') order by created_at desc limit 1`);
      const [payment] = stage.rows('payment', `select id from payment where status = 'APPROVED' order by created_at desc limit 1`);
      if (statement === undefined || payment === undefined) throw new Error('고칠 정산서나 승인된 결제가 없습니다');
      const cs = await consoleActor(ctx, 'CS 책임자', WHO.csLead);
      const op = await consoleActor(ctx, '관제 운영자', WHO.operator);
      const lead = await consoleActor(ctx, '총괄 책임자', WHO.lead);
      await recorder.step(cs, '정산서에서 잘못 뺀 금액을 더하자고 요청한다', async (p) => {
        await p.goto(at('/cs/approvals'));
        await p.getByRole('link', { name: '결제 조회·정정 요청하기' }).click();
        const form = p.locator('form').filter({ has: p.getByLabel('정산서 ID') });
        await form.getByLabel('정산서 ID').fill(statement.id);
        await form.getByLabel('금액(±)').fill('1000');
        await form.getByLabel('사유', { exact: true }).selectOption({ index: 1 });
        await form.getByLabel('근거 메모').fill('영상 촬영: 수수료를 두 번 뺐음');
        await form.locator('button[type=submit]').click();
        await expectText(p, /요청했습니다|승인 업무/);
      }, { covers: ['console.appr.adjust', 'console.cs.statement-dispute'] });
      await untilNextCode(stage, WHO.lead);
      await recorder.step(lead, '다른 사람이 근거를 보고 승인한다', async (p) => {
        const [{ id }] = stage.rows('ops', `select id from approval_request where kind = 'SETTLEMENT_ADJUSTMENT' order by created_at desc limit 1`);
        await p.goto(at(`/cs/approvals/${id}`));
        await p.getByRole('button', { name: /승인/ }).last().click();
        await reauthOnScreen(p, stage, WHO.lead);
        await expectText(p, /실행했습니다|완료|승인했습니다/, { timeoutMs: 30_000 });
      }, { covers: ['console.appr.adjust'] });
      await recorder.step(op, '결제 번호로 결제사에 지금 상태를 묻는다', async (p) => {
        await p.goto(at('/cs/approvals'));
        await p.getByRole('link', { name: '결제 조회·정정 요청하기' }).click();
        await p.getByLabel('결제 ID').fill(payment.id);
        await p.getByRole('button', { name: /조회/ }).first().click();
        await expectText(p, /결제사/);
      }, { covers: ['console.appr.payment'] });
    },
  },
  {
    id: 'C44-fraud-case',
    app: 'console',
    title: '걸린 묶음으로 사건을 만들어 소명을 듣고, 판단해 조치한다',
    async run(ctx) {
      const { recorder, stage } = ctx;
      const a = await consoleActor(ctx, '부정 거래 조사관', INVESTIGATOR);
      const [cluster] = stage.rows('ops', `select c.event_id as "eventId" from fraud_cluster c where not exists (select 1 from fraud_case f where f.cluster_id = c.id) limit 1`);
      if (cluster === undefined) throw new Error('사건으로 만들지 않은 후보 묶음이 없습니다');
      await recorder.step(a, '후보 묶음을 다시 계산하고 하나를 골라 사건을 만든다', async (p) => {
        await p.goto(at(`/investigations?event=${cluster.eventId}`));
        await p.getByRole('button', { name: '다시 돌리기' }).click();
        await expectText(p, /다시 계산|계산하고 있습니다|마쳤습니다/);
        await p.getByRole('button', { name: /사건 만들기/ }).first().click();
        await dialog(p).getByRole('combobox').selectOption({ index: 1 });
        await dialog(p).getByRole('button', { name: '사건 만들기' }).click();
        await p.waitForURL(/\/investigations\/[^?]/);
      }, { covers: ['console.inv.rerun', 'console.inv.case-create'] });
      await recorder.step(a, '가족이 대신 산 계정은 까닭을 적고 묶음에서 뺀다', async (p) => {
        await p.getByRole('button', { name: /빼기$/ }).first().click();
        await dialog(p).getByRole('textbox').fill('영상 촬영: 가족 대리 예매로 확인');
        await dialog(p).locator('button[type=submit], .btn-danger').last().click();
        await expectText(p, '계정을 묶음에서 뺐습니다');
      }, { covers: ['console.case.member'] });
      await recorder.step(a, '남은 계정에 사정을 설명해 달라고 기한을 정해 요청한다', async (p) => {
        await p.getByRole('button', { name: '소명 요청 보내기' }).click();
        await dialog(p).getByRole('checkbox').first().check();
        await dialog(p).getByRole('button', { name: '소명 요청 보내기' }).click();
        await expectText(p, /소명 기한|보냈습니다/);
      }, { covers: ['console.case.appeal'] });
      // 소명 기한은 하루보다 짧을 수 없어, 기한이 지난 시드 사건으로 이어 간다
      const [due] = stage.rows('ops', `select id from fraud_case where status in ('APPEAL_PENDING', 'INVESTIGATING') and appeal_due_at < now() and cancel_deadline_at > now() order by created_at desc limit 1`);
      if (due === undefined) throw new Error('소명 기한이 지난 사건이 없습니다');
      await recorder.step(a, '기한이 지난 다른 사건에서 낸 소명을 읽고 받아들이지 않는다', async (p) => {
        await p.goto(at(`/investigations/${due.id}`));
        await p.getByRole('button', { name: / 소명 불인정$/ }).first().click();
        for (const box of await dialog(p).getByRole('textbox').all()) await box.fill('영상 촬영: 같은 카드로 이어 산 기록이 남아 있음');
        await dialog(p).locator('button[type=submit]').click();
        await dialog(p).waitFor({ state: 'hidden' });
      }, { covers: ['console.case.judge'] });
      await recorder.step(a, '표 취소를 요청한다. 다른 승인자가 확인해야 실행된다', async (p) => {
        const form = p.getByRole('form', { name: '조치 요청' });
        await form.getByLabel('근거(필수)').fill('영상 촬영: 소명이 기록과 다름');
        await form.getByRole('button', { name: '조치 승인을 요청합니다' }).click();
        await expectText(p, '승인 업무에서 다른 승인자가 확인하고 있습니다');
      }, { covers: ['console.case.action'] });
      await untilNextCode(stage, WHO.lead);
      const lead = await consoleActor(ctx, '총괄 책임자', WHO.lead);
      await recorder.step(lead, '총괄 책임자가 사건 요약을 읽고 승인한다', async (p) => {
        const [{ id }] = stage.rows('ops', `select approval_id as id from fraud_case where id = ${lit(due.id)}`);
        await p.goto(at(`/cs/approvals/${id}`));
        await p.getByRole('button', { name: /승인/ }).last().click();
        await reauthOnScreen(p, stage, WHO.lead);
        await expectText(p, /실행했습니다|완료|승인했습니다/, { timeoutMs: 30_000 });
      }, { covers: ['console.appr.fraud'] });
      await untilNextCode(stage, INVESTIGATOR);
      await recorder.step(a, '조치한 사건의 증거 묶음을 만든다', async (p) => {
        await p.reload();
        await p.getByRole('form', { name: '증거 묶음 만들기' }).getByRole('textbox').fill('영상 촬영: 이의에 대비');
        await p.getByRole('button', { name: '증거 묶음 만들기' }).click();
        await reauthOnScreen(p, stage, INVESTIGATOR);
        await p.getByRole('article', { name: /^증거 묶음/ }).or(p.getByRole('region', { name: /^증거 묶음/ })).first().waitFor({ timeout: 30_000 });
      }, { covers: ['console.case.bundle'] });
    },
  },
  {
    id: 'C45-posts-trials',
    app: 'console',
    title: '되파는 글을 캡처와 함께 등록하고, 판정 규칙을 지난 기록에 돌려 본다',
    async run(ctx) {
      const { recorder, stage } = ctx;
      const a = await consoleActor(ctx, '부정 거래 조사관', INVESTIGATOR);
      const [cluster] = stage.rows('ops', 'select event_id as "eventId" from fraud_cluster limit 1');
      await recorder.step(a, '글의 주소와 좌석을 적고, 얼굴을 가린 캡처를 올린다', async (p) => {
        await p.goto(at(`/investigations?event=${cluster.eventId}`));
        const form = p.getByRole('form', { name: '외부 게시물 등록' });
        await form.getByLabel(/게시물 주소/).fill(`https://example.com/posts/${tag()}`);
        await form.getByLabel(/게시물이 말하는 좌석/).fill('A구역 3열 16번');
        await form.getByRole('button', { name: '지금' }).first().click();
        await form.locator('input[type=file]').setInputFiles({ name: 'capture.png', mimeType: 'image/png', buffer: PNG_1PX });
        for (const box of await form.getByRole('checkbox').all()) await box.check();
        await form.getByRole('button', { name: '게시물 등록' }).click();
        await p.getByRole('button', { name: '가린 사본 보기' }).first().click();
        await p.getByRole('button', { name: '사본 닫기' }).click();
      }, { covers: ['console.inv.post'] });
      await recorder.step(a, '규칙을 바꾸면 누가 더 걸리는지 지난 기록에 돌려 본다', async (p) => {
        await p.getByLabel(/돌리는 까닭/).fill('영상 촬영: 놓친 묶음을 찾는다');
        await p.getByRole('button', { name: '지난 기록에 돌려 보기' }).click();
        await p.getByRole('button', { name: '결정 남기기' }).waitFor({ timeout: 90_000 });
      }, { covers: ['console.inv.trial'] });
      await recorder.step(a, '결과를 보고 규칙을 바꾸지 않기로 하고 까닭을 남긴다', async (p) => {
        await p.getByRole('button', { name: '결정 남기기' }).click();
        for (const box of await dialog(p).locator('textarea').all()) await box.fill('영상 촬영: 가족 예매가 함께 걸려 그대로 둔다');
        await dialog(p).getByRole('button', { name: '결정을 남깁니다' }).click();
        await dialog(p).waitFor({ state: 'hidden' });
      }, { covers: ['console.inv.trial'] });
    },
  },
  {
    id: 'C46-assistant',
    app: 'console',
    title: '분석 도우미에게 공연 기록을 글로 묻고, 차트를 고정하고, 답을 검토한다',
    async run(ctx) {
      const { recorder, stage } = ctx;
      // 밖의 AI를 부르면 돈이 든다. 이 PC의 연습용 답이 켜져 있을 때만 찍는다
      if (stage.env('ops').PEAKET_ANALYSIS_ASSISTANT !== 'rehearsal') throw new Error('분석 도우미가 연습용(rehearsal)이 아니라 찍지 않습니다');
      const [row] = stage.rows('ops', 'select event_id as "eventId" from decision_record where trigger_stage is not null order by decided_at desc limit 1');
      const a = await consoleActor(ctx, '관제 운영자', WHO.operator);
      await recorder.step(a, '리포트 옆에서 도우미를 열고 글로 묻는다', async (p) => {
        await p.goto(at(`/dashboard?event=${row.eventId}&tab=after`));
        await p.getByRole('button', { name: '분석 도우미 열기' }).click();
        await p.getByPlaceholder('이 공연에 대해 물어보세요').fill('등급마다 얼마나 팔렸어?');
        await p.getByRole('button', { name: '보내기', exact: true }).click();
        await p.getByRole('button', { name: '맞아요' }).first().waitFor({ timeout: 60_000 });
      }, { covers: ['console.assistant.ask'] });
      await recorder.step(a, '마음에 드는 차트를 리포트 아래에 고정했다가 푼다', async (p) => {
        await p.getByRole('button', { name: '고정', exact: true }).first().click();
        await expectText(p, '리포트 아래에 고정했습니다');
        await p.getByRole('button', { name: '고정 풀기' }).first().click();
      }, { covers: ['console.assistant.pin'] });
      await recorder.step(a, '답이 틀렸다고 알리고, 확인할 답에서 그 질문을 본다', async (p) => {
        await p.getByRole('button', { name: '틀려요' }).first().click();
        await p.getByRole('button', { name: '확인할 답' }).click();
        await p.getByRole('button').filter({ hasText: '등급마다' }).first().click();
      }, { covers: ['console.assistant.review'] });
      await recorder.step(a, '지난 대화를 다시 열고 설정을 본다', async (p) => {
        await p.getByRole('button', { name: '지난 대화' }).click();
        await p.getByRole('button').filter({ hasText: '등급마다' }).first().click();
        await p.getByRole('button', { name: '설정' }).click();
        await p.getByRole('button', { name: '접기' }).click();
      }, { covers: ['console.assistant.history', 'console.assistant.settings'] });
    },
  },
];
