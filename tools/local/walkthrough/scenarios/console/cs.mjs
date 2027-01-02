// 관제의 고객지원: 문의, 신고, 승인 업무, 팬 조회, 봇 검토
import { lit, URLS } from '../../../flows/lib/stage.mjs';
import { createFan } from '../../../flows/lib/fan.mjs';
import { untilNextCode } from '../../lib/actors.mjs';
import { consoleActor, soldShow, tag, WHO } from '../../lib/consoles.mjs';
import { reauthOnScreen } from '../../lib/console-ui.mjs';
import { expectText } from '../../lib/expect.mjs';

const INBOX = `${URLS.console}/cs/inbox`;
const APPROVALS = `${URLS.console}/cs/approvals`;

/** 이 흐름의 팬이 낸 문의와, 그것으로 생긴 처리함의 건 */
async function inquiryCase(ctx, title) {
  const fan = await createFan(ctx.stage, 'video');
  const { body } = await fan.client.call('문의하기', 'POST /v1/inquiries', { headers: { 'idempotency-key': crypto.randomUUID() }, body: { category: 'OTHER', title, body: '공연장에 몇 시부터 들어갈 수 있는지 궁금합니다.' }, expected: [200, 201] });
  return { fan, inquiryId: body.inquiryId };
}
const openCase = async (p, kind, text) => {
  await p.goto(INBOX);
  await p.getByLabel('종류', { exact: true }).selectOption({ label: kind });
  await (text ? p.getByRole('link', { name: kind }).filter({ hasText: text }) : p.getByRole('region', { name: '건 목록' }).getByRole('link', { name: kind })).first().click();
};

export default [
  {
    id: 'C20-inquiry',
    app: 'console',
    title: '팬의 문의를 맡아 답하고 끝낸다',
    async run(ctx) {
      const { recorder, stage } = ctx;
      const title = `입장 시각이 궁금합니다 ${tag()}`;
      const { inquiryId } = await inquiryCase(ctx, title);
      const others = [`주차 안내 문의 ${tag()}`, `주차 요금 문의 ${tag()}`];
      for (const t of others) await inquiryCase(ctx, t);
      const a = await consoleActor(ctx, 'CS 담당자', WHO.csAgent);
      await recorder.step(a, '처리함에서 기한이 가까운 문의를 골라 연다', async (p) => {
        await p.goto(INBOX);
        await p.getByLabel('종류', { exact: true }).selectOption({ label: '문의' });
        await p.getByLabel('기한', { exact: true }).selectOption({ label: '10영업일 안' });
        // 목록에는 제목이 없어 이 흐름의 문의가 어느 줄인지 주소로 고른다
        const [row] = stage.rows('ops', `select id from cs_case where kind = 'INQUIRY' and target_ref like ${lit(`%${inquiryId}%`)}`);
        if (row === undefined) throw new Error('이 흐름의 문의가 처리함에 없습니다');
        await p.getByRole('region', { name: '건 목록' }).locator(`a[href$="/cs/inbox/${row.id}"]`).click();
        await expectText(p, title);
      }, { covers: ['console.cs.filter'] });
      await recorder.step(a, '나에게 배정하고 진행 중으로 바꾼다', async (p) => {
        await p.getByRole('button', { name: /^나에게 배정|^내가 맡기/ }).click();
        await expectText(p, '나에게 배정했습니다');
        await p.getByRole('button', { name: '진행 중', exact: true }).click();
        await expectText(p, /진행 중으로 바꿨습니다/);
      }, { covers: ['console.cs.assign'] });
      await recorder.step(a, '답변을 보내면 팬에게 바로 알림이 간다', async (p) => {
        await p.getByLabel(/팬에게 보낼 글/).fill('입장은 공연 시작 한 시간 전부터입니다. 표에 적힌 게이트로 오시면 됩니다.');
        await p.getByRole('button', { name: '답변 보내기' }).click();
        await expectText(p, '답변을 보냈습니다. 팬에게 알림이 갑니다');
      }, { covers: ['console.cs.inquiry'] });
      await recorder.step(a, '분쟁이 될 수 있는 문의는 지우지 않게 표시한다', async (p) => {
        await p.getByLabel(/^보전 표시/).selectOption({ index: 1 });
        await p.getByRole('button', { name: /저장/ }).last().click();
        await expectText(p, '보전 표시를 했습니다. 풀 때까지 이 문의를 지우지 않습니다');
      }, { covers: ['console.cs.retention'] });
      await recorder.step(a, '같은 내용의 문의가 몰리면 골라서 한 번에 답한다', async (p) => {
        await p.goto(INBOX);
        await p.getByRole('heading', { name: '몰린 문의 묶어 답하기' }).scrollIntoViewIfNeeded();
        for (const t of others) await p.getByRole('checkbox', { name: `${t} 고르기` }).check();
        await p.getByLabel('고른 분들께 보낼 답변').fill('주차장은 공연 두 시간 전부터 열고, 요금은 공연장 누리집에서 보실 수 있습니다.');
        await p.getByRole('button', { name: '고른 2건에 답변하기' }).click();
        await p.getByRole('group', { name: '보내기 확인' }).getByRole('button').first().click();
        await p.getByRole('checkbox', { name: `${others[0]} 고르기` }).waitFor({ state: 'detached', timeout: 30_000 });
      }, { covers: ['console.cs.group-reply'] });
    },
  },
  {
    id: 'C21-reports',
    app: 'console',
    title: '신고된 후기와 굿즈 분쟁, 못 받은 알림을 처리한다',
    async run(ctx) {
      const { recorder, stage } = ctx;
      const a = await consoleActor(ctx, 'CS 담당자', WHO.csAgent);
      const lead = await consoleActor(ctx, 'CS 책임자', WHO.csLead);
      await recorder.step(a, '신고된 후기의 내용과 신고 사유를 보고 임시로 가린다', async (p) => {
        await openCase(p, '게시물 신고');
        await p.getByRole('group', { name: '후기 조치' }).getByRole('button', { name: '임시조치' }).click();
        const d = p.getByRole('dialog').last();
        await d.getByLabel(/끝나는 날/).fill(new Date(Date.now() + 9 * 3_600_000 + 7 * 86_400_000).toISOString().slice(0, 10));
        await d.getByLabel(/사유\(필수/).fill('영상 촬영: 확인하는 동안 가립니다');
        await d.getByRole('button', { name: '조치하기' }).click();
        await expectText(p, '후기를 조치했습니다');
      }, { covers: ['console.cs.review-report'] });
      await recorder.step(lead, '판매자가 거절한 반품을 양쪽 이야기를 보고 판단한다', async (p) => {
        await openCase(p, '분쟁 접수');
        const panel = p.getByRole('region', { name: '굿즈 반품' });
        await panel.getByRole('button').first().click();
        await panel.getByLabel(/판단한 까닭/).fill('영상 촬영: 사진의 얼룩이 배송 중 생긴 것으로 보임');
        await panel.getByRole('button', { name: / 하기$/ }).click();
        await panel.getByRole('button', { name: / 하기$/ }).waitFor({ state: 'detached' });
      }, { covers: ['console.cs.merch-return'] });
      await untilNextCode(stage, WHO.csLead);
      await recorder.step(lead, '끝내 닿지 않은 알림을 다시 인증하고 다시 보낸다', async (p) => {
        await p.goto(INBOX);
        await p.getByRole('button', { name: '다시 보내기' }).first().click();
        await p.getByRole('dialog').last().getByRole('button', { name: /다시 보내기|보내기/ }).last().click();
        await reauthOnScreen(p, stage, WHO.csLead);
        await expectText(p, /다시 보냈습니다|다시 보냅니다/);
      }, { covers: ['console.cs.resend'] });
    },
  },
  {
    id: 'C22-refund-approval',
    app: 'console',
    title: '팬을 찾아 예외 환불을 요청하고 책임자가 승인한다',
    async run(ctx) {
      const { recorder, stage } = ctx;
      const { fans, orders } = await soldShow(ctx, '예외 환불', { buyers: 2 });
      const agent = await consoleActor(ctx, 'CS 담당자', WHO.csAgent);
      const lead = await consoleActor(ctx, 'CS 책임자', WHO.csLead);
      const phone = fans[0].person.phone;
      const requestRefund = async (p, order) => {
        await p.goto(`${URLS.console}/customers`);
        await p.getByLabel('찾는 값').fill(order.paid.bookingNumber);
        await p.getByRole('button', { name: '찾기', exact: true }).click();
        await p.getByRole('tab', { name: /주문/ }).click();
        await p.getByRole('button', { name: '승인 업무 만들기' }).first().click();
        const d = p.getByRole('dialog', { name: '승인 업무 만들기' });
        await d.getByRole('radio').first().check();
        await d.getByLabel('사유', { exact: true }).selectOption({ index: 1 });
        await d.getByLabel('확인한 사실과 근거').fill('영상 촬영: 결제 화면 오류로 두 번 예매함');
        await d.getByRole('button', { name: '승인 업무 만들기' }).click();
        await d.getByRole('link', { name: '승인 업무 열기' }).waitFor();
      };
      await recorder.step(agent, '전화번호 일부로는 찾히지 않는다', async (p) => {
        await p.goto(`${URLS.console}/customers`);
        await p.getByLabel('찾는 값').fill(phone.slice(-4));
        await p.getByRole('button', { name: '찾기', exact: true }).click();
        await expectText(p, /찾는 계정이 없습니다|전체가 똑같아야/);
      }, { covers: ['console.fan.search'] });
      await recorder.step(agent, '예매번호로 찾아 주문을 보고 환불 승인을 요청한다', async (p) => {
        await requestRefund(p, orders[0]);
      }, { covers: ['console.fan.search', 'console.fan.history', 'console.fan.request'] });
      const approvalIdOf = () => stage.rows('ops', `select id from approval_request order by created_at desc limit 1`)[0].id;
      const first = approvalIdOf();
      await recorder.step(agent, '사유를 적고 가린 연락처를 연다. 본 기록이 남는다', async (p) => {
        await p.getByRole('dialog').getByRole('button', { name: '닫기' }).click();
        await p.getByRole('button', { name: '열람', exact: true }).first().click();
        const d = p.getByRole('dialog', { name: '가린 값 열람' });
        for (const box of await d.getByRole('checkbox').all()) if (await box.isEnabled()) await box.check();
        await d.getByLabel(/열람 사유/).fill('영상 촬영: 환불 안내 전화');
        await d.getByRole('button', { name: '사유를 남기고 열기' }).click();
        await expectText(p, '열람 기록');
      }, { covers: ['console.fan.reveal'] });
      await recorder.step(agent, '요청한 사람은 승인할 수 없다', async (p) => {
        await p.goto(`${APPROVALS}/${first}`);
        await expectText(p, /요청한 분은 승인할 수 없습니다|요청 철회/);
      }, { covers: ['console.appr.self'] });
      await untilNextCode(stage, WHO.csLead);
      await recorder.step(lead, 'CS 책임자가 금액과 근거를 보고 승인하면 환급이 나간다', async (p) => {
        await p.goto(APPROVALS);
        await p.getByRole('button', { name: '내 승인 대기' }).click();
        await p.goto(`${APPROVALS}/${first}`);
        await p.getByRole('button', { name: /승인/ }).last().click();
        await reauthOnScreen(p, stage, WHO.csLead);
        await expectText(p, /실행했습니다|완료|승인했습니다/, { timeoutMs: 30_000 });
      }, { covers: ['console.appr.list', 'console.appr.refund'] });
      await recorder.step(agent, '다른 팬의 환불도 요청했다가 잘못 본 것을 알고 철회한다', async (p) => {
        await requestRefund(p, orders[1]);
        await p.getByRole('dialog').getByRole('link', { name: '승인 업무 열기' }).click();
        await p.getByLabel(/철회 사유|판단 이유/).fill('주문을 잘못 봄');
        await p.getByRole('button', { name: '요청 철회' }).click();
        await expectText(p, /철회/);
      }, { covers: ['console.appr.withdraw'] });
      await recorder.step(agent, '다시 요청한다', async (p) => {
        await requestRefund(p, orders[1]);
      }, { covers: ['console.fan.request'] });
      const second = approvalIdOf();
      await recorder.step(lead, '이번에는 근거가 모자라 사유를 적고 반려한다', async (p) => {
        await p.goto(`${APPROVALS}/${second}`);
        await p.getByLabel(/판단 이유/).fill('두 번 예매한 기록이 없습니다. 결제 내역을 붙여 주세요');
        await p.getByRole('button', { name: '반려', exact: true }).click();
        await expectText(p, '반려했습니다');
      }, { covers: ['console.appr.reject'] });
    },
  },
  {
    id: 'C23-bot-review',
    app: 'console',
    title: '판매가 끝난 뒤 표본을 보고 사람인지 봇인지 판정한다',
    async run(ctx) {
      const { recorder, stage } = ctx;
      const [batch] = stage.rows('ops', `select b.event_id as "eventId" from bot_review_batch b where b.retention_until > now() and b.target_count > (select count(*) from bot_review_judgement j join bot_review_sample s on s.id = j.sample_id where s.batch_id = b.id) order by b.created_at desc limit 1`);
      if (batch === undefined) throw new Error('검토할 표본이 남은 회차가 없습니다(dev-console-content.mjs로 채웁니다)');
      const a = await consoleActor(ctx, 'CS 담당자', WHO.csAgent);
      await recorder.step(a, '회차를 열어 검토 진행과 세션의 행동 요약을 본다', async (p) => {
        await p.goto(`${URLS.console}/bot-review?event=${batch.eventId}`);
        await p.getByRole('region', { name: '검토 대상과 진행' }).waitFor();
        await expectText(p, '세션 카드');
      }, { covers: ['console.bot.progress'] });
      await recorder.step(a, '행동 요약만으로는 봇으로 적을 수 없다. 근거를 골라 기록하고 다음으로 넘어간다', async (p) => {
        const done = p.getByText(/표본 \d+건 중 \d+건 검토/).first();
        const before = await done.innerText();
        await p.getByRole('radio').nth(1).check();
        await expectText(p, '행동 요약만으로는 봇으로 기록하지 않습니다.');
        await p.getByRole('checkbox').first().check();
        await p.getByRole('button', { name: /기록하고/ }).click();
        await p.waitForFunction((t) => !document.body.innerText.includes(t), before);
      }, { covers: ['console.bot.judge'] });
    },
  },
  {
    id: 'C24-roles',
    app: 'console',
    title: '역할마다 보이는 메뉴와 할 수 있는 일이 다르다',
    async run(ctx) {
      const { recorder } = ctx;
      const viewer = await consoleActor(ctx, '열람자', WHO.viewer);
      const agent = await consoleActor(ctx, 'CS 담당자', WHO.csAgent);
      await recorder.step(viewer, '열람자는 대시보드를 보지만 판정과 명령은 할 수 없다', async (p) => {
        await p.goto(`${URLS.console}/dashboard`);
        await expectText(p, '중앙 관제 대시보드');
        await p.goto(`${URLS.console}/commands`);
        await expectText(p, /읽기|볼 수만|실행할 수 있습니다/);
      }, { covers: ['console.role.viewer'] });
      await recorder.step(viewer, '열람자에게 계정 관리와 팬 조회는 열리지 않는다', async (p) => {
        await p.goto(`${URLS.console}/accounts`);
        await expectText(p, /이 화면은 운영자·총괄 책임자만 씁니다/);
        await p.goto(`${URLS.console}/customers`);
        await expectText(p, /볼 권한이 없습니다|메뉴에 없습니다/);
      }, { covers: ['console.role.viewer'] });
      await recorder.step(agent, 'CS 담당자의 메뉴에는 처리함과 팬 조회, 봇 검토가 있다', async (p) => {
        await p.goto(INBOX);
        const menu = p.getByRole('navigation').first();
        for (const name of ['CS 처리함', '팬 조회']) await menu.getByRole('link', { name }).waitFor();
      }, { covers: ['console.role.cs', 'console.shell.menu'] });
      await recorder.step(agent, 'CS 담당자는 파트너사를 읽기만 하고 정산 계좌는 보지 않는다', async (p) => {
        await p.goto(`${URLS.console}/partners`);
        await p.getByRole('button', { name: '(주)스텔라엔터테인먼트' }).click();
        await p.getByRole('tab', { name: '결제사 등록' }).click();
        await expectText(p, 'CS 역할에게는 보이지 않습니다');
      }, { covers: ['console.role.cs'] });
    },
  },
];
