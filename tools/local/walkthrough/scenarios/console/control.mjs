// 관제의 공연 운영: 대시보드, 운영 명령, 인시던트, 결정 기록
import { waitForOpen } from '../../../flows/lib/event.mjs';
import { createFan } from '../../../flows/lib/fan.mjs';
import { lit, URLS } from '../../../flows/lib/stage.mjs';
import { untilNextCode } from '../../lib/actors.mjs';
import { consoleActor, localTool, ownShow, revertLeftovers, soldShow, tag, WHO } from '../../lib/consoles.mjs';
import { reauthOnScreen } from '../../lib/console-ui.mjs';
import { expectText } from '../../lib/expect.mjs';

const COMMANDS = `${URLS.console}/commands`;
const commandsFor = (show) => `${COMMANDS}?event=${show.eventId}`;
const dashboard = (eventId, tab) => `${URLS.console}/dashboard?event=${eventId}&tab=${tab}`;
const dialog = (p) => p.getByRole('dialog').or(p.getByRole('alertdialog')).last();
const card = (p) => p.getByRole('article', { name: /^명령 / });

/** 목록에서 명령을 고르고 사유를 적는다 */
async function pick(p, name, reason) {
  await p.getByRole('region', { name: '명령 내기' }).getByRole('button', { name }).click();
  await p.getByRole('textbox', { name: /^사유/ }).fill(reason);
}
/** 미리보기를 본 뒤 보낸다. 2인 명령은 승인 요청이라 단추 글이 다르다 */
async function send(p) {
  await p.getByRole('region', { name: '실행 전 모의 결과' }).waitFor();
  await p.locator('form').filter({ has: p.getByRole('textbox', { name: /^사유/ }) }).locator('button[type=submit]').click();
  await card(p).waitFor({ timeout: 30_000 });
}
async function revert(p, reason) {
  await card(p).getByRole('button', { name: /되돌리기|해제|재개|내리기/ }).last().click();
  await dialog(p).getByRole('textbox').first().fill(reason);
  await dialog(p).locator('button[type=submit]').click();
}
const openMine = async (p, ctx, marker) => {
  const [row] = ctx.stage.rows('ops', `select id from ops_command where position(${lit(marker)} in reason) > 0 order by created_at desc limit 1`);
  await p.goto(`${COMMANDS}/${row.id}`);
  await card(p).waitFor();
};

export default [
  {
    id: 'C07-event-commands',
    app: 'console',
    title: '한 회차에 들일 사람 수를 정하고, 대기열을 멈췄다가 다시 열고, 대기실 공지를 띄운다',
    async run(ctx) {
      const { recorder } = ctx;
      const marker = `영상 촬영 ${tag()}`;
      const show = await ownShow(ctx, '회차 명령');
      revertLeftovers(ctx, WHO.operator, marker);
      const a = await consoleActor(ctx, '관제 운영자', WHO.operator);
      await recorder.step(a, '회차를 고르고 동시에 예매할 사람 수를 1,500명으로 정한다', async (p) => {
        await p.goto(commandsFor(show));
        await pick(p, /^1 동시 예매 인원/, `${marker}: 결제가 여유 있다`);
        await p.getByLabel(/새 동시 예매 인원/).fill('1500');
        await send(p);
        await expectText(card(p), /1,500/);
      }, { covers: ['console.cmd.target'] });
      await recorder.step(a, '대기열에서 새로 들이는 것을 멈춘다', async (p) => {
        await p.goto(commandsFor(show));
        await pick(p, /^2 대기열 들여보내기 멈춤/, `${marker}: 좌석 배치를 확인한다`);
        await send(p);
      }, { covers: ['console.cmd.pause'] });
      await recorder.step(a, '확인이 길어져 10분 연장한다', async (p) => {
        await card(p).getByRole('button', { name: '10분 연장' }).click();
        await dialog(p).getByRole('textbox').fill('확인이 길어진다');
        await dialog(p).getByRole('button', { name: '10분 더 멈추기' }).click();
        await dialog(p).waitFor({ state: 'hidden' });
      }, { covers: ['console.cmd.pause'] });
      await recorder.step(a, '확인을 마치고 다시 들인다', async (p) => {
        await revert(p, '확인을 마쳤다');
        await expectText(card(p), /되돌림/, { timeoutMs: 30_000 });
      }, { covers: ['console.cmd.pause'] });
      await recorder.step(a, '승인된 문구를 이 회차 대기실에 띄운다', async (p) => {
        await p.goto(commandsFor(show));
        await pick(p, /^7 대기실 공지/, `${marker}: 늦어짐을 알린다`);
        await p.getByLabel(/템플릿|문구/).selectOption({ index: 1 });
        await send(p);
      }, { covers: ['console.cmd.lobby-notice'] });
      await recorder.step(a, '공지를 내린다', async (p) => {
        await revert(p, '더 알릴 것이 없다');
        await expectText(card(p), /되돌림/, { timeoutMs: 30_000 });
      }, { covers: ['console.cmd.lobby-notice'] });
      await recorder.step(a, '오픈 전인 회차의 결제사를 정한다. 오픈이 가까우면 바꿀 수 없다고 알린다', async (p) => {
        await p.goto(commandsFor(show));
        await pick(p, /^12 결제사 지정/, `${marker}: 대체 결제사를 둔다`);
        await p.getByLabel('기본 결제사').selectOption({ index: 0 });
        await p.getByLabel('대체 결제사(선택)').selectOption({ index: 2 });
        await expectText(p, '판매 시작 10분 전부터 60분 뒤까지는 바꿀 수 없습니다.');
      }, { covers: ['console.cmd.pg-config'] });
    },
  },
  {
    // 경보는 회차를 가리지 않아 판매 중인 다른 회차의 인원도 줄인다. 다른 촬영이 없을 때 찍는다
    id: 'C52-target-cut',
    app: 'console',
    title: '소진 경보가 울리면 시스템이 들일 사람 수를 줄이고, 운영자가 다시 정한다',
    waitsFor: '소진 경보를 울리는 도구(dev-slo-burn.mjs)와 `dev-stack.mjs up --auto-admission`으로 켠 서버',
    async run(ctx) {
      const { recorder, stage } = ctx;
      const marker = `영상 촬영 ${tag()}`;
      const show = await ownShow(ctx, '소진 경보');
      revertLeftovers(ctx, WHO.operator, marker);
      // 자동 조절은 판매가 열린 회차만 본다
      await waitForOpen((await createFan(stage, 'video')).client, show);
      const a = await consoleActor(ctx, '관제 운영자', WHO.operator);
      const cut = (p) => p.getByRole('status', { name: '정한 인원이 줄었음' });
      await recorder.step(a, '동시에 예매할 사람 수를 1,500명으로 정한다', async (p) => {
        await p.goto(commandsFor(show));
        await pick(p, /^1 동시 예매 인원/, `${marker}: 결제가 여유 있다`);
        await p.getByLabel(/새 동시 예매 인원/).fill('1500');
        await send(p);
        await expectText(card(p), /1,500/);
      }, { covers: ['console.cmd.target'] });
      ctx.cleanup(async () => localTool(ctx, 'dev-slo-burn.mjs', 'off'));
      localTool(ctx, 'dev-slo-burn.mjs', 'on');
      await recorder.step(a, '좌석 잡기가 실패해 소진 경보가 울리자, 시스템이 인원을 줄였다고 알린다', async (p) => {
        await cut(p).waitFor({ timeout: 90_000 });
        await expectText(cut(p), /1,500명 → 1,000명/);
      }, { covers: ['console.cmd.target-cut'] });
      await recorder.step(a, '그 자리에서 인원을 다시 정하는 판을 연다', async (p) => {
        await cut(p).getByRole('button', { name: '인원 다시 정하기' }).click();
        await p.getByLabel(/새 동시 예매 인원/).waitFor();
      }, { covers: ['console.cmd.target-cut'] });
    },
  },
  {
    id: 'C08-platform-commands',
    app: 'console',
    title: '봇 판정을 엄하게 하고, 장애에 대비해 기능을 줄인다(두 사람이 확인)',
    async run(ctx) {
      const { recorder, stage } = ctx;
      const marker = `영상 촬영 ${tag()}`;
      revertLeftovers(ctx, WHO.lead, marker);
      const op = await consoleActor(ctx, '관제 운영자', WHO.operator);
      const lead = await consoleActor(ctx, '총괄 책임자', WHO.lead);
      await recorder.step(op, '봇 판정 강도를 올리자고 요청한다. 혼자서는 실행되지 않는다', async (p) => {
        await p.goto(COMMANDS);
        await pick(p, /^5 봇 판정 강도/, `${marker}: 자동화가 늘었다`);
        await p.getByLabel('강도', { exact: true }).selectOption({ index: 1 });
        await send(p);
        await expectText(card(p), /승인/);
      }, { covers: ['console.cmd.bot-level'] });
      await recorder.step(lead, '총괄 책임자가 근거가 모자라다고 반려한다', async (p) => {
        await openMine(p, ctx, marker);
        await card(p).getByRole('button', { name: '반려', exact: true }).click();
        await p.getByRole('textbox').last().fill('늘었다는 수치를 적어 주세요');
        await p.getByRole('button', { name: '반려 확정' }).click();
        await expectText(p, /반려/);
      }, { covers: ['console.cmd.reject'] });
      await recorder.step(op, '수치를 적어 다시 요청한다', async (p) => {
        await p.goto(COMMANDS);
        await pick(p, /^5 봇 판정 강도/, `${marker}: 자동화로 보이는 접속이 10분 사이 3배`);
        await p.getByLabel('강도', { exact: true }).selectOption({ index: 1 });
        await send(p);
      }, { covers: ['console.cmd.bot-level'] });
      await untilNextCode(stage, WHO.lead);
      await recorder.step(lead, '총괄 책임자가 승인하면 적용된다', async (p) => {
        await openMine(p, ctx, marker);
        await card(p).getByRole('button', { name: '승인', exact: true }).click();
        await reauthOnScreen(p, stage, WHO.lead);
        await card(p).getByRole('button', { name: /되돌리기|해제/ }).waitFor({ timeout: 45_000 });
      }, { covers: ['console.cmd.approve'] });
      await recorder.step(lead, '잠잠해져 원래 강도로 되돌린다', async (p) => {
        await revert(p, '접속이 줄었다');
        await expectText(card(p), /되돌림/, { timeoutMs: 45_000 });
      }, { covers: ['console.cmd.bot-level'] });
      await recorder.step(op, '접속이 몰릴 때 순번을 나눠 주자고 요청한다', async (p) => {
        await p.goto(COMMANDS);
        await pick(p, /접속이 한꺼번에 몰리면 순번을/, `${marker}: 큰 공연이 곧 열린다`);
        await p.getByRole('button', { name: /^1\s*시간 뒤/ }).click();
        await send(p);
      }, { covers: ['console.cmd.spread', 'console.cmd.degraded'] });
      await untilNextCode(stage, WHO.lead);
      await recorder.step(lead, '총괄 책임자의 화면에 승인 요청이 떠서 바로 열어 승인한다', async (p) => {
        await p.getByRole('alert', { name: '새 승인 요청' }).getByRole('button', { name: '검토하기' }).click();
        await card(p).waitFor();
        await card(p).getByRole('button', { name: '승인', exact: true }).click();
        await reauthOnScreen(p, stage, WHO.lead);
        await card(p).getByRole('button', { name: /되돌리기|해제/ }).waitFor({ timeout: 45_000 });
      }, { covers: ['console.cmd.spread'] });
      await untilNextCode(stage, WHO.lead);
      await recorder.step(lead, '오픈이 끝나 다시 인증하고 푼다', async (p) => {
        await revert(p, '오픈이 끝났다');
        await reauthOnScreen(p, stage, WHO.lead);
        await expectText(card(p), /되돌림/, { timeoutMs: 45_000 });
      }, { covers: ['console.cmd.degraded'] });
      await recorder.step(op, '후기 기능을 잠시 껐다가 다시 켠다', async (p) => {
        await p.goto(COMMANDS);
        await pick(p, /^9 비핵심 기능 끄기/, `${marker}: 읽기 부담을 줄인다`);
        await p.getByLabel('끌 기능').selectOption({ index: 1 });
        await send(p);
        await revert(p, '부담이 줄었다');
        await expectText(card(p), /되돌림/, { timeoutMs: 45_000 });
      }, { covers: ['console.cmd.feature-off'] });
      await recorder.step(op, '멈춘 결제사를 바로 여는 일은 총괄 책임자만 한다', async (p) => {
        await p.goto(COMMANDS);
        await p.getByRole('button', { name: /자동으로 멈춘 새 결제를/ }).and(p.locator('[aria-disabled=true]')).waitFor();
      }, { covers: ['console.cmd.pg-reopen'] });
    },
  },
  {
    id: 'C09-automation-stop',
    app: 'console',
    title: '입장 자동 조절을 긴급히 멈추고, 두 사람이 다시 켜고, 보고서를 쓴다',
    async run(ctx) {
      const { recorder, stage } = ctx;
      const marker = `영상 촬영 ${tag()}`;
      revertLeftovers(ctx, WHO.lead, marker);
      const lead = await consoleActor(ctx, '총괄 책임자', WHO.lead);
      const other = await consoleActor(ctx, '다른 총괄 책임자', WHO.otherLead);
      await recorder.step(lead, '자동화 정지를 누르고 사유를 적는다', async (p) => {
        await p.goto(COMMANDS);
        await pick(p, /^11 자동화 정지/, `${marker}: 목표가 출렁인다`);
        await p.locator('form').filter({ has: p.getByRole('textbox', { name: /^사유/ }) }).locator('button[type=submit]').click();
        await reauthOnScreen(p, stage, WHO.lead);
        await card(p).waitFor({ timeout: 30_000 });
        await expectText(p, '입장 제어 자동화를 1인 긴급 실행으로 멈췄습니다');
      }, { covers: ['console.cmd.automation-stop'] });
      await untilNextCode(stage, WHO.lead);
      await recorder.step(lead, '원인을 고친 뒤 다시 켜기를 요청한다', async (p) => {
        await revert(p, '지표 지연을 고쳤다');
        await reauthOnScreen(p, stage, WHO.lead);
        await expectText(card(p), /승인/);
      }, { covers: ['console.cmd.automation-stop'] });
      await untilNextCode(stage, WHO.otherLead);
      await recorder.step(other, '다른 총괄 책임자가 확인하고 켠다', async (p) => {
        await openMine(p, ctx, marker);
        await card(p).getByRole('button', { name: '재개 승인' }).click();
        await reauthOnScreen(p, stage, WHO.otherLead);
        await expectText(card(p), /되돌림/, { timeoutMs: 30_000 });
      }, { covers: ['console.cmd.automation-stop'] });
      await recorder.step(lead, '무엇을 보고 왜 멈췄는지 보고서를 써 검토를 요청한다', async (p) => {
        await p.reload();
        await p.getByRole('button', { name: '보고서 쓰기' }).first().click();
        const d = dialog(p);
        await d.getByRole('combobox').first().selectOption({ index: 1 });
        for (const box of await d.locator('textarea').all()) await box.fill('영상 촬영: 지표가 늦게 들어와 목표가 출렁여 멈췄다');
        await d.getByRole('button', { name: '보고서를 제출하고 검토를 요청합니다' }).click();
        await d.waitFor({ state: 'hidden' });
      }, { covers: ['console.cmd.review'] });
      await recorder.step(other, '다른 총괄 책임자가 읽고 검토를 마친다', async (p) => {
        await p.reload();
        await p.getByRole('button', { name: '사후 검토 보기' }).or(p.getByRole('button', { name: '보고서 쓰기' })).first().click();
        await dialog(p).getByRole('combobox').last().selectOption({ index: 1 });
        await dialog(p).getByRole('button', { name: '검토를 마칩니다' }).click();
        await dialog(p).waitFor({ state: 'hidden' });
      }, { covers: ['console.cmd.review'] });
      await recorder.step(lead, '감사 기록을 봉하고, 그 뒤 바뀌지 않았는지 확인한다', async (p) => {
        await p.goto(COMMANDS);
        await p.getByRole('tab', { name: '감사 체크포인트' }).click();
        await p.getByRole('textbox').last().fill(`${marker}: 점검`);
        await p.getByRole('button', { name: '체크포인트 만들기' }).click();
        await p.getByRole('button', { name: /검증/ }).first().click();
        await expectText(p, /바뀌지 않았|맞습니다|이상 없/, { timeoutMs: 45_000 });
      }, { covers: ['console.cmd.checkpoint'] });
    },
  },
  {
    id: 'C15-dashboard',
    app: 'console',
    title: '판매 중인 공연을 대시보드에서 지켜본다',
    async run(ctx) {
      const { recorder } = ctx;
      const { show } = await soldShow(ctx, '대시보드', { buyers: 3 });
      const a = await consoleActor(ctx, '총괄 책임자', WHO.lead);
      await recorder.step(a, '핵심 숫자와 대기, 좌석, 결제, 단계별 사람 수를 본다', async (p) => {
        await p.goto(dashboard(show.eventId, 'sale'));
        await p.getByRole('region', { name: '핵심 숫자' }).or(p.getByLabel('핵심 숫자')).first().waitFor();
        for (const name of ['구역별 잔여석', '대기 순서', '결제사']) await p.getByRole('heading', { name }).first().waitFor();
      }, { covers: ['console.dash.sale', 'console.dash.kpi'] });
      await recorder.step(a, '보지 않는 위젯을 접었다가 편다', async (p) => {
        await p.getByRole('button', { name: /접기$/ }).first().click();
        await p.getByRole('button', { name: /펼치기$/ }).first().click();
      }, { covers: ['console.dash.fold'] });
      await recorder.step(a, '울리는 경보와 걸린 자동 조치를 보고, 자세히 볼 곳의 주소를 확인한다', async (p) => {
        await p.getByRole('heading', { name: /경보/ }).first().scrollIntoViewIfNeeded();
        await expectText(p, /자동 조치/);
        const link = p.getByRole('link', { name: /자세히 보기, (Grafana|Sentry)/ }).first();
        if (!/^https?:/.test(await link.getAttribute('href'))) throw new Error('자세히 보기 링크에 주소가 없습니다');
      }, { covers: ['console.dash.alerts', 'console.dash.auto-actions', 'console.dash.links'] });
      await recorder.step(a, '공연장 입장 단계의 현황을 본다', async (p) => {
        await p.goto(dashboard(show.eventId, 'entry'));
        await expectText(p, /입장/);
      }, { covers: ['console.dash.entry'] });
      await recorder.step(a, '이상을 알아채고 인시던트를 선언한다', async (p) => {
        await p.goto(dashboard(show.eventId, 'after'));
        await p.getByRole('button', { name: /인시던트 선언|선언하기/ }).first().click();
        await dialog(p).getByLabel(/무슨 일인가/).fill('영상 촬영: 결제 승인이 5분 동안 늦음');
        await dialog(p).locator('button[type=submit]').click();
        await expectText(p, '영상 촬영: 결제 승인이 5분 동안 늦음');
      }, { covers: ['console.dash.incident'] });
      await recorder.step(a, '사후 분석 초안을 파일로 받는다', async (p) => {
        const download = p.waitForEvent('download');
        await p.getByRole('button', { name: /사후 분석|초안/ }).first().click();
        await download;
      }, { covers: ['console.dash.incident'] });
    },
  },
  {
    id: 'C33-report',
    app: 'console',
    title: '끝난 공연의 리포트를 읽고 다음 공연을 위한 결정을 남긴다',
    async run(ctx) {
      const { recorder, stage } = ctx;
      const [report] = stage.rows('ops', `select event_id as "eventId" from decision_record where trigger_stage is not null order by decided_at desc limit 1`);
      // 결정은 마감이 끝난 리포트를 보고 남긴다. 결정이 있는 회차에는 리포트가 있다
      if (report === undefined) throw new Error('마감이 끝난 리포트가 없습니다(흐름 도구 booking-to-settlement.mjs로 만듭니다)');
      const summary = `영상 촬영: 좌석을 고르다 떠난 사람이 많았다 ${tag()}`;
      const a = await consoleActor(ctx, '관제 운영자', WHO.operator);
      await recorder.step(a, '리포트의 판을 골라 가며 지표와 계산한 때를 본다', async (p) => {
        await p.goto(dashboard(report.eventId, 'after'));
        for (const version of await p.getByLabel(/^리포트 판/).getByRole('button').all()) if (await version.isEnabled()) await version.click();
        await expectText(p, '어디서 얼마나 걸렀나');
      }, { covers: ['console.dash.report'] });
      await recorder.step(a, '리포트를 파일로 받는다', async (p) => {
        const download = p.waitForEvent('download');
        await p.getByRole('button', { name: /내려받기|파일/ }).first().click();
        await download;
      }, { covers: ['console.dash.report-download'] });
      await recorder.step(a, '무엇을 보고 무엇을 하기로 했는지 남긴다. 파트너에게 보일 글도 적는다', async (p) => {
        const form = p.getByRole('form', { name: '결정 기록 작성' });
        await form.getByLabel(/^계기/).fill('좌석 선택 단계 이탈 30% 초과');
        await form.getByLabel(/^분석 요약/).fill(summary);
        await form.getByLabel(/^결정/).first().fill('다음 공연은 구역을 먼저 고르게 한다');
        await form.getByLabel(/^파트너에게 보일 글/).fill('다음 공연은 구역을 나눠 여시면 더 빨리 팔립니다');
        await form.getByLabel(/^기대 효과 지표/).selectOption({ index: 1 });
        await form.getByLabel(/^목표 값/).fill('20');
        await form.getByLabel(/^확인 시점/).fill('1');
        await form.getByLabel(/^되돌릴 조건/).fill('구역 고르기에서 더 많이 떠나면 되돌린다');
        await form.locator('button[type=submit]').click();
        await expectText(p, summary);
      }, { covers: ['console.dash.decision-create'] });
      await recorder.step(a, '결정 기록에서 상태로 걸러 찾고, 파트너의 답을 적는다', async (p) => {
        await p.goto(`${URLS.console}/decisions?event=${report.eventId}`);
        await p.getByLabel('결정 기록 거르기').getByRole('combobox').first().selectOption({ index: 1 });
        const mine = p.getByRole('article').or(p.getByRole('listitem')).filter({ hasText: summary }).first();
        await mine.getByRole('button', { name: /파트너 응답/ }).click();
        await dialog(p).locator('button[type=submit]').click();
        await dialog(p).waitFor({ state: 'hidden' });
      }, { covers: ['console.decision.filter', 'console.decision.response'] });
      await recorder.step(a, '효과가 있었는지는 아직 알 수 없다고 적는다', async (p) => {
        const mine = p.getByRole('article').or(p.getByRole('listitem')).filter({ hasText: summary }).first();
        await mine.getByRole('button', { name: /확인 결과/ }).click();
        await dialog(p).getByRole('radio').last().check();
        await dialog(p).locator('button[type=submit]').click();
        await dialog(p).waitFor({ state: 'hidden' });
      }, { covers: ['console.decision.check'] });
    },
  },
  {
    id: 'C39-decision-withdraw',
    app: 'console',
    title: '잘못 남긴 결정을 까닭을 적고 거둔다',
    async run(ctx) {
      const { recorder, stage } = ctx;
      const a = await consoleActor(ctx, '관제 운영자', WHO.operator);
      // P22-result가 파트너에게 보이는 결정을 쓰므로 C33의 결정이 아니라 파트너 글이 없는 것을 거둔다
      const [row] = stage.rows('ops', `select event_id as "eventId", summary from decision_record where partner_note is null and status not in ('WITHDRAWN', 'CHECKED') order by decided_at desc limit 1`);
      if (row === undefined) throw new Error('거둘 수 있는 결정 기록이 없습니다');
      await recorder.step(a, '결정을 거두면 까닭과 함께 기록에 남는다', async (p) => {
        await p.goto(`${URLS.console}/decisions?event=${row.eventId}`);
        const mine = p.getByRole('article').or(p.getByRole('listitem')).filter({ hasText: row.summary }).first();
        await mine.getByRole('button', { name: /철회/ }).click();
        await dialog(p).getByRole('textbox').fill('영상 촬영: 다른 회차의 숫자를 잘못 봄');
        await dialog(p).locator('button[type=submit]').click();
        await expectText(p, /철회/);
      }, { covers: ['console.decision.withdraw'] });
    },
  },
];
