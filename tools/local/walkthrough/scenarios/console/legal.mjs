// 관제의 법정 조치와 감사, 그리고 처리함의 나머지 건(시드가 만든 건을 쓴다)
import { BoxOffice, saleEndsAtMs, staffDevice } from '../../../flows/lib/box-office.mjs';
import { requestEventChange } from '../../../flows/lib/event-change.mjs';
import { simulatorOf, useSimulator } from '../../../flows/lib/payment.mjs';
import { publishedSeats, waitForOpen } from '../../../flows/lib/event.mjs';
import { createFan } from '../../../flows/lib/fan.mjs';
import { startPurchase, submitPayment, waitForTickets } from '../../../flows/lib/purchase.mjs';
import { lit, URLS } from '../../../flows/lib/stage.mjs';
import { waitFor, waitUntilTime } from '../../../flows/lib/wait.mjs';
import { untilNextCode } from '../../lib/actors.mjs';
import { asAdmin, consoleActor, kstInput, localTool, ownShow, soldShow, tag, WHO } from '../../lib/consoles.mjs';
import { reauthOnScreen } from '../../lib/console-ui.mjs';
import { expectText } from '../../lib/expect.mjs';

const COMPLIANCE = `${URLS.console}/compliance`;
const dialog = (p) => p.getByRole('dialog').or(p.getByRole('alertdialog')).last();
/** 시드가 만든, 아직 끝나지 않은 건을 연다 */
async function openSeeded(ctx, p, kind) {
  const [row] = ctx.stage.rows('ops', `select id from cs_case where kind = ${lit(kind)} and status <> 'RESOLVED' order by created_at desc limit 1`);
  if (row === undefined) throw new Error(`끝나지 않은 ${kind} 건이 없습니다(dev-console-content.mjs로 채웁니다)`);
  await p.goto(`${URLS.console}/cs/inbox/${row.id}`);
  await p.getByRole('region', { name: '건의 배정과 처리' }).or(p.getByText('이 건')).first().waitFor();
}

const MINUTE = 60_000;

/** 결제는 됐는데 발권이 거절된 주문. 구매 서버가 스스로 연 처리함의 건을 돌려준다 */
async function unissuedOrder(ctx, title) {
  const { stage, recorder, cleanup } = ctx;
  const show = await ownShow(ctx, title);
  const simulator = simulatorOf(stage);
  useSimulator(stage, recorder, show.eventId);
  localTool(ctx, 'dev-ticket-issue.mjs', show.eventId, 'refuse');
  cleanup(async () => localTool(ctx, 'dev-ticket-issue.mjs', show.eventId, 'normal'));
  const fan = await createFan(stage, 'video');
  await waitForOpen(fan.client, show);
  const [seat] = await publishedSeats(fan.client, show.eventId);
  const session = await startPurchase(fan, show.eventId);
  const { holdId } = await session.hold([seat.seatId]);
  const { orderId } = await submitPayment({ session, simulator, holdId });
  const opened = await waitFor('처리함의 미발권 건', async () => stage.rows('ops', `select id from cs_case where kind = 'TICKET_NOT_ISSUED' and target_ref = ${lit(orderId)}`)[0], { timeoutMs: 2 * MINUTE });
  return { show, fan, caseId: opened.id };
}

/** 이 흐름의 매표소에서 판 종이 표 두 장. 매표소는 온라인 판매가 끝나야 열려 10분 남짓 걸린다 */
async function paperSale(ctx, title) {
  const { stage, cleanup } = ctx;
  const show = await ownShow(ctx, title, { schedule: { saleMs: 6 * MINUTE, entryAfterSaleMs: 60 * MINUTE } });
  const simulator = simulatorOf(stage);
  useSimulator(stage, ctx.recorder, show.eventId);
  return asAdmin(ctx, WHO.partnerAdmin, (partner) =>
    asAdmin(ctx, WHO.lead, async (commander) => {
      // 기기를 거두는 일은 로그아웃하기 전에 한다
      const devices = [];
      const booth = { stage, partner, commander, event: show, gateZone: '동문', cleanup: (run) => devices.push(run) };
      try {
        const lead = await staffDevice({ ...booth, role: 'gate_lead' });
        const seller = await staffDevice({ ...booth, role: 'box_office' });
        await partner.client.call('매표소 켜기', `PUT /v1/partner/events/${show.eventId}/box-office`, { body: { enabled: true } });
        await waitUntilTime(saleEndsAtMs(show) + 1_000);
        const office = new BoxOffice({ event: show, lead, seller, simulator });
        await office.openWhenReady();
        const seats = (await office.freeSeats()).slice(0, 2).map((s) => s.seatId);
        const { sale, papers } = await office.sell(seats);
        await requestEventChange(partner, show.eventId, { kind: 'POSTPONE', reason: '영상 촬영: 공연장 공사', newStartsAt: new Date(Date.parse(show.startsAt) + 14 * 86_400_000).toISOString() });
        return { show, sale, papers };
      } finally {
        for (const run of devices.reverse()) await run();
      }
    }));
}

export default [
  {
    id: 'C49-paper-refund',
    app: 'console',
    title: '매표소에서 종이 표를 산 손님에게 공연이 미뤄져 산 카드로 돌려준다',
    async run(ctx) {
      const { recorder, stage } = ctx;
      const { show, sale, papers } = await paperSale(ctx, '종이 표 환급');
      const judge = await consoleActor(ctx, '총괄 책임자', WHO.lead);
      const approver = await consoleActor(ctx, '다른 총괄 책임자', WHO.otherLead);
      const agent = await consoleActor(ctx, 'CS 담당자', WHO.csAgent);
      const [{ id: requestId }] = stage.rows('ops', `select id from event_cancellation_request where event_id = ${lit(show.eventId)} order by requested_at desc limit 1`);
      const url = `${URLS.console}/cancellations/${requestId}`;
      await recorder.step(judge, '총괄 책임자가 공연이 미뤄진 책임을 판정한다', async (p) => {
        await p.goto(url);
        await p.getByRole('radio', { name: '주최 측 귀책' }).check();
        await p.getByLabel(/판정 사유/).fill('공사 일정을 확인함');
        await p.getByLabel(/팬 통지 사유/).fill('공연장 사정으로 날짜를 바꿉니다');
        await p.getByRole('button', { name: /판정 저장/ }).click();
        await expectText(p, /판정을 저장하고 미리보기를 계산했습니다/);
      }, { covers: ['console.cancel.judge'] });
      await untilNextCode(stage, WHO.otherLead);
      await recorder.step(approver, '다른 총괄 책임자가 다시 인증하고 연기를 확정한다', async (p) => {
        await p.goto(url);
        await p.getByRole('button', { name: /^확정/ }).click();
        await p.getByRole('button', { name: '다시 인증하고 확정합니다' }).click();
        await reauthOnScreen(p, stage, WHO.otherLead);
        await expectText(p, /확정했습니다/, { timeoutMs: 30_000 });
      }, { covers: ['console.cancel.approve'] });
      await recorder.step(agent, '손님이 가져온 종이 표의 번호로 표를 찾는다', async (p) => {
        await p.goto(`${URLS.console}/cs/inbox`);
        const panel = p.getByRole('region', { name: '종이 표 접수' });
        await panel.getByLabel('표 번호').fill(papers[0].ticketId);
        await panel.getByRole('button', { name: '표 찾기' }).click();
        await expectText(panel, '2장');
      }, { covers: ['console.cs.paper'] });
      await recorder.step(agent, '카드 영수증의 금액과 시각을 맞춰 보고 산 카드로 전액 돌려준다', async (p) => {
        const panel = p.getByRole('region', { name: '종이 표 접수' });
        await panel.getByLabel('영수증의 결제 금액').fill(String(sale.amount));
        await panel.getByLabel('영수증의 결제 시각').fill(kstInput(Date.parse(sale.soldAt)));
        await panel.getByRole('button', { name: '산 카드로 전액 환불' }).click();
        await panel.getByRole('button', { name: '산 카드로 전액 환불' }).waitFor({ state: 'detached', timeout: 30_000 });
      }, { covers: ['console.cs.paper'] });
    },
  },
  {
    id: 'C25-more-cases',
    app: 'console',
    title: '봇으로 막혔다는 이의, 입장 이상, 정산서 이의와 회차 취소 판정을 처리한다',
    async run(ctx) {
      const { recorder, stage } = ctx;
      const agent = await consoleActor(ctx, 'CS 담당자', WHO.csAgent);
      const lead = await consoleActor(ctx, 'CS 책임자', WHO.csLead);
      await recorder.step(lead, '추가 검증에 막혔다는 팬의 이의를 읽고 근거와 함께 본다', async (p) => {
        await openSeeded(ctx, p, 'VERIFICATION_APPEAL');
        await expectText(p, /이의|소명/);
      }, { covers: ['console.cs.appeal'] });
      await recorder.step(agent, '입장할 때 이상으로 표시된 표의 스캔과 양도 기록을 보고 남용 표시로 넘긴다', async (p) => {
        await openSeeded(ctx, p, 'FLAGGED');
        await p.getByRole('button', { name: '남용 표시로 넘기기' }).click();
        await p.locator('textarea').last().fill('영상 촬영: 같은 표가 두 게이트에서 읽힘');
        await p.getByRole('button', { name: '넘기기', exact: true }).click();
        await p.getByRole('link', { name: '남용 표시 건 열기' }).waitFor();
      }, { covers: ['console.cs.entry-review'] });
      await recorder.step(lead, '파트너의 정산서 이의를 보고, 계약대로라 기각한다', async (p) => {
        await openSeeded(ctx, p, 'STATEMENT_DISPUTE');
        await p.getByRole('button', { name: '이의 기각' }).click();
        await dialog(p).locator('textarea').fill('영상 촬영: 계약서의 수수료율과 같습니다');
        await dialog(p).locator('button[type=submit]').click();
        await dialog(p).waitFor({ state: 'hidden' });
      }, { covers: ['console.cs.statement-dispute'] });
      await recorder.step(agent, '회차 취소 판정은 그 화면으로 가서 한다', async (p) => {
        await openSeeded(ctx, p, 'JUDGEMENT_PENDING');
        await p.getByRole('link', { name: /판정/ }).first().click();
        await p.waitForURL(/\/cancellations/);
      }, { covers: ['console.cs.cancel-judge'] });
    },
  },
  {
    id: 'C26-system-refund',
    app: 'console',
    title: '돈은 냈는데 표가 나오지 않은 팬에게 다시 발권하거나 환불한다',
    async run(ctx) {
      const { recorder } = ctx;
      const lead = await consoleActor(ctx, 'CS 책임자', WHO.csLead);
      await recorder.step(lead, '같은 건을 연다', async (p) => {
        await openSeeded(ctx, p, 'TICKET_NOT_ISSUED');
      });
      await recorder.step(lead, '표가 나오지 않은 건에서 시스템 잘못 환불을 요청한다', async (p) => {
        await p.getByRole('button', { name: '시스템 잘못 환불' }).click();
        await p.locator('textarea').last().fill('영상 촬영: 다시 발권해도 표가 나오지 않음');
        await p.getByRole('button', { name: /환불 요/ }).click();
        await expectText(p, /승인|요청했습니다/);
      }, { covers: ['console.cs.system-refund'] });
    },
  },
  {
    id: 'C51-case-payer',
    app: 'console',
    title: '처리함의 건을 떠나지 않고 결제자에게 연락하고 환불을 요청한다',
    waitsFor: '발권을 거절하게 하는 도구(dev-ticket-issue.mjs)',
    async run(ctx) {
      const { recorder } = ctx;
      const { show, fan, caseId } = await unissuedOrder(ctx, '표가 나오지 않은 공연');
      const agent = await consoleActor(ctx, 'CS 담당자', WHO.csAgent);
      await recorder.step(agent, '건을 떠나지 않고 결제자의 연락처를 사유를 남기고 연다', async (p) => {
        await p.goto(`${URLS.console}/cs/inbox/${caseId}`);
        const payer = p.getByRole('region', { name: '결제자' });
        await payer.getByRole('button', { name: '이름·전화 열람' }).click();
        const d = p.getByRole('dialog', { name: '가린 값 열람' });
        await d.getByLabel(/열람 사유/).fill('영상 촬영: 표가 늦는다고 알림');
        await d.getByRole('button', { name: '사유를 남기고 열기' }).click();
        await expectText(payer, '사유를 남기고 열었습니다');
      }, { covers: ['console.cs.payer'] });
      await recorder.step(agent, '그 자리에서 승인 업무를 열어 남은 환급액을 본 뒤 닫는다', async (p) => {
        await p.getByRole('region', { name: '결제자' }).getByRole('button', { name: '승인 업무 만들기' }).click();
        const d = p.getByRole('dialog', { name: '승인 업무 만들기' });
        await expectText(d, /남은|환급/);
        await d.getByRole('button', { name: '취소' }).click();
      }, { covers: ['console.cs.payer-request'] });
      localTool(ctx, 'dev-ticket-issue.mjs', show.eventId, 'normal');
      await recorder.step(agent, '발권이 막힌 원인이 풀려 다시 발권을 요청한다', async (p) => {
        await p.getByRole('button', { name: '다시 발권' }).click();
        await expectText(p, '다시 발권을 요청했습니다');
      }, { covers: ['console.cs.reissue'] });
      await waitForTickets(fan, show.eventId, 1);
    },
  },
  {
    id: 'C27-order-hold',
    app: 'console',
    title: '분쟁 중인 주문의 기록을 지우지 않게 하고, 주문이 지나온 길을 본다',
    async run(ctx) {
      const { recorder } = ctx;
      const { orders } = await soldShow(ctx, '보전할 주문');
      const { orderId, bookingNumber } = orders[0].paid;
      const agent = await consoleActor(ctx, 'CS 책임자', WHO.csLead);
      const lead = await consoleActor(ctx, '총괄 책임자', WHO.lead);
      await recorder.step(agent, '예매번호로 팬을 찾아 그 주문에 보전 표시를 한다', async (p) => {
        await p.goto(`${URLS.console}/customers`);
        await p.getByLabel('찾는 값').fill(bookingNumber);
        await p.getByRole('button', { name: '찾기', exact: true }).click();
        await p.getByRole('tab', { name: /주문/ }).click();
        await p.getByRole('button', { name: '보전', exact: true }).first().click();
        await p.getByRole('combobox').last().selectOption({ index: 1 });
        await p.getByRole('button', { name: /보전 표시|저장/ }).last().click();
        await expectText(p, /보전 표시/);
      }, { covers: ['console.fan.hold'] });
      await recorder.step(lead, '감사에서 그 주문이 지나온 길을 본다', async (p) => {
        await p.goto(`${URLS.console}/audit?order=${orderId}`);
        await p.getByRole('tab', { name: /주문/ }).click();
        await p.getByRole('textbox').first().fill(orderId);
        await p.keyboard.press('Enter');
        await expectText(p, /결제|예매/);
      }, { covers: ['console.audit.order'] });
      await recorder.step(lead, '모든 기록을 찾아 파일과 검증 묶음으로 받는다', async (p) => {
        await p.getByRole('tab', { name: /모든 기록|원장/ }).click();
        const ledger = p.waitForEvent('download', { timeout: 60_000 });
        await p.getByRole('button', { name: /내보내기/ }).first().click();
        if (await dialog(p).isVisible()) await dialog(p).locator('button[type=submit]').click();
        await ledger;
      }, { covers: ['console.audit.ledger', 'console.audit.ledger-export'] });
      await recorder.step(lead, '운영 명령 한 건의 기록을 나중에 확인할 수 있는 묶음으로 받는다', async (p) => {
        const bundle = p.waitForEvent('download', { timeout: 60_000 });
        await p.getByRole('button', { name: /검증 묶음/ }).first().click();
        await bundle;
      }, { covers: ['console.audit.bundle'] });
    },
  },
  {
    id: 'C28-data-request',
    app: 'console',
    title: '수사기관의 자료 요청을 받아 범위를 정하고, 다른 사람이 승인한다',
    waitsFor: '법정 원본 저장소와 악성 코드 검사 대역(ADR-0728)',
    async run(ctx) {
      const { recorder, stage } = ctx;
      const agency = `영상경찰서 ${tag()}`;
      const a = await consoleActor(ctx, '총괄 책임자', WHO.lead);
      const other = await consoleActor(ctx, '다른 총괄 책임자', WHO.otherLead);
      const open = (p) => p.getByRole('button', { name: new RegExp(agency) }).first().click();
      await recorder.step(a, '목록을 상태와 정렬로 본 뒤 자료 요청을 등록한다', async (p) => {
        await p.goto(`${COMPLIANCE}?tab=requests`);
        await p.getByLabel('상태').first().selectOption({ index: 0 });
        await p.getByLabel('정렬').first().selectOption({ index: 1 });
        await p.getByRole('button', { name: '통보·자료 요청 등록' }).click();
        const d = dialog(p);
        await d.getByLabel('등록 종류').selectOption({ label: '자료 요청' });
        await d.getByLabel('기관 이름').fill(agency);
        await d.getByLabel(/접수 시각/).fill(kstInput(Date.now() - 60_000));
        await d.getByLabel('법적 근거').selectOption({ index: 1 });
        await d.getByLabel('요청 목적').fill('영상 촬영용 요청');
        await d.getByRole('button', { name: '등록', exact: true }).click();
        await d.waitFor({ state: 'detached' });
      }, { covers: ['console.comp.request', 'console.comp.filter'] });
      await untilNextCode(stage, WHO.lead);
      const ask = async (p) => {
        await p.getByLabel('뽑을 기간의 시작(KST)').fill(kstInput(Date.now() - 7 * 86_400_000));
        await p.getByLabel('뽑을 기간의 끝(KST)').fill(kstInput(Date.now() - 60_000));
        await p.getByLabel(/^대상자 /).fill('00000000-0000-4000-8000-000000000001');
        for (const box of await p.getByRole('group', { name: '뽑을 자료 항목' }).getByRole('checkbox').all()) if (await box.isEnabled()) { await box.check(); break; }
        await p.getByLabel(/이 범위가 꼭 필요한 이유/).fill('영상 촬영: 허가서에 적힌 범위');
        await p.getByRole('button', { name: /추출.*요청/ }).click();
        await reauthOnScreen(p, stage, WHO.lead);
        await expectText(p, /승인을 기다|승인 대기/);
      };
      await recorder.step(a, '허가서에 적힌 만큼만 뽑자고 요청한다', async (p) => {
        await open(p);
        await ask(p);
      }, { covers: ['console.comp.request'] });
      await recorder.step(other, '다른 총괄 책임자가 범위가 넓다고 돌려보낸다', async (p) => {
        await p.goto(`${COMPLIANCE}?tab=requests`);
        await open(p);
        await p.getByRole('button', { name: '반려', exact: true }).click();
        await dialog(p).locator('textarea').fill('기간을 허가서에 맞춰 주세요');
        await dialog(p).locator('button[type=submit]').click();
        await expectText(p, /반려/);
      }, { covers: ['console.comp.request'] });
      await untilNextCode(stage, WHO.lead);
      await recorder.step(a, '범위를 고쳐 다시 요청한다', async (p) => {
        await p.reload();
        await open(p);
        await ask(p);
      }, { covers: ['console.comp.request-revise'] });
    },
  },
  {
    id: 'C29-access-review',
    app: 'console',
    title: '한 달치 접속기록을 점검하고, 보전 표시를 두 사람이 풀고, 반기 현황을 받는다',
    async run(ctx) {
      const { recorder, stage } = ctx;
      const a = await consoleActor(ctx, '총괄 책임자', WHO.lead);
      const other = await consoleActor(ctx, '다른 총괄 책임자', WHO.otherLead);
      const reason = `영상 촬영: 소송 제기 ${tag()}`;
      await recorder.step(a, '접속기록 점검에서 이상한 건을 까닭을 적고 끝낸다', async (p) => {
        await p.goto(COMPLIANCE);
        await p.getByRole('tab', { name: /접속기록/ }).click();
        await p.getByRole('button', { name: /이상 건|확인/ }).first().click();
        await p.locator('textarea').last().fill('영상 촬영: 담당자의 정상 업무');
        await p.getByRole('button', { name: /종결|완료/ }).last().click();
        await expectText(p, /종결|완료/);
      }, { covers: ['console.comp.access-review'] });
      await recorder.step(a, '소송에 쓸 기록에 보전 표시를 건다', async (p) => {
        await p.getByRole('tab', { name: /보전/ }).click();
        await p.getByRole('button', { name: /보전 표시/ }).first().click();
        await dialog(p).locator('textarea').last().fill(reason);
        await dialog(p).locator('button[type=submit]').click();
        await expectText(p, reason);
      }, { covers: ['console.comp.hold'] });
      await untilNextCode(stage, WHO.lead);
      await recorder.step(a, '소송이 끝나 풀기를 요청한다', async (p) => {
        await p.getByRole('row').filter({ hasText: reason }).getByRole('button', { name: /풀기|해제/ }).click();
        await dialog(p).locator('textarea').fill('영상 촬영: 소송이 끝남');
        await dialog(p).locator('button[type=submit]').click();
        await expectText(p, /승인/);
      }, { covers: ['console.comp.hold'] });
      await untilNextCode(stage, WHO.otherLead);
      await recorder.step(other, '다른 총괄 책임자가 확인하고 푼다', async (p) => {
        await p.goto(COMPLIANCE);
        await p.getByRole('tab', { name: /보전/ }).click();
        await p.getByRole('row').filter({ hasText: reason }).getByRole('button', { name: /승인/ }).click();
        await reauthOnScreen(p, stage, WHO.otherLead);
        await expectText(p, /풀었습니다|해제/);
      }, { covers: ['console.comp.hold'] });
      await recorder.step(a, '반기 동안 자료를 얼마나 냈는지 파일로 받는다', async (p) => {
        await p.goto(`${COMPLIANCE}?tab=requests`);
        await p.getByRole('button', { name: '현황 보기' }).click();
        const download = p.waitForEvent('download');
        await p.getByRole('button', { name: '내려받기', exact: true }).first().click();
        await download;
      }, { covers: ['console.comp.stats'] });
    },
  },
  {
    id: 'C47-role-approval',
    app: 'console',
    title: '총괄 책임자 권한은 다른 총괄 책임자가 승인해야 바뀐다',
    async run(ctx) {
      const { recorder, stage } = ctx;
      const [row] = stage.rows('ops', `select id from approval_request where kind = 'COMMANDER_ROLE_CHANGE' and status = 'PENDING_APPROVAL' order by created_at desc limit 1`);
      if (row === undefined) throw new Error('승인을 기다리는 총괄 책임자 역할 변경이 없습니다');
      const lead = await consoleActor(ctx, '총괄 책임자', WHO.lead);
      await recorder.step(lead, '누구에게 어떤 권한이 가는지 보고, 시드 계정의 권한은 그대로 두려고 반려한다', async (p) => {
        await p.goto(`${URLS.console}/cs/approvals/${row.id}`);
        await p.getByLabel(/판단 이유/).fill('영상 촬영: 지금은 총괄 책임자가 충분합니다');
        await p.getByRole('button', { name: '반려', exact: true }).click();
        await expectText(p, '반려했습니다');
      }, { covers: ['console.appr.role'] });
    },
  },
];
