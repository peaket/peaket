// 관제 콘솔의 사용자 흐름
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { createSellableEvent } from '../../flows/lib/event.mjs';
import { loginAdmin, signOutAdmin } from '../../flows/lib/admin.mjs';
import { URLS } from '../../flows/lib/stage.mjs';
import { adminActor, adminEmail, adminSecrets, untilNextCode } from '../lib/actors.mjs';
import { loginOnScreen, reauthOnScreen } from '../lib/console-ui.mjs';
import { expectText } from '../lib/expect.mjs';
import { keepAccount, newPassword } from '../lib/new-admin.mjs';
import admin from './console/admin.mjs';
import control from './console/control.mjs';
import cs from './console/cs.mjs';
import legal from './console/legal.mjs';
import money from './console/money.mjs';

const LEAD = 'v-commander-a';
const OTHER_LEAD = 'v-commander-b';
const OPERATOR = 'v-operator';
/** 비밀번호를 일부러 틀리는 장면의 계정. 거듭 틀리면 그 계정의 로그인에 사람 확인이 걸려, 다른 흐름이 쓰는 계정으로 하지 않는다 */
const SPARE = 'v-viewer';
/** 부정 거래 조사관으로 지정된 시드 총괄 책임자와, 그가 요청한 조치를 승인할 다른 총괄 책임자 */
const INVESTIGATOR = 'second-commander';

/** 서버 폴더의 로컬 도구. 일부러 상황을 만든다(ADR-0728) */
const localTool = ({ stage }, script, ...args) => execFileSync(process.execPath, [join(stage.serverRoot, 'tools', 'local', script), ...args], { cwd: stage.serverRoot, stdio: 'ignore' });
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
const kstInput = (ms) => new Date(ms + 9 * 3_600_000).toISOString().slice(0, 16);

/** 이 영상만 쓰는 판매 승인된 공연 */
async function ownShow(ctx, title, options = {}) {
  const partner = await loginAdmin(ctx.stage, 'v-partner-admin');
  const ops = await loginAdmin(ctx.stage, OPERATOR);
  try {
    return await createSellableEvent({ stage: ctx.stage, partner, ops, title, ...options });
  } finally {
    await signOutAdmin(partner);
    await signOutAdmin(ops);
  }
}

async function opsActor(ctx, name, key) {
  const actor = await adminActor(ctx, name, key);
  ctx.cleanup(() => signOutAdmin(actor.admin));
  return actor;
}

export default [
  {
    id: 'C01-login',
    app: 'console',
    title: '관제에 로그인해 자주 쓰는 화면을 둘러본다',
    async run(ctx) {
      const { recorder, stage } = ctx;
      const a = await recorder.actor('관제 열람자');
      await recorder.step(a, '비밀번호가 틀리면 들어갈 수 없다', async (p) => {
        await p.goto(`${URLS.console}/login`);
        await p.getByRole('textbox', { name: /이메일/ }).fill(adminEmail(stage, SPARE));
        await p.locator('input[type=password]').fill('wrong-password-console');
        await p.getByRole('button', { name: /^다음/ }).click();
        await expectText(p, /맞지 않습니다/);
      }, { covers: ['console.login.wrong'] });
      await untilNextCode(stage, SPARE);
      await recorder.step(a, '비밀번호와 인증 앱 코드로 로그인하면 대시보드가 열린다', async (p) => {
        await loginOnScreen(p, stage, SPARE, { email: adminEmail(stage, SPARE), password: adminSecrets(stage, SPARE).password });
        await p.waitForURL(/\/dashboard/);
        await expectText(p, '중앙 관제 대시보드');
      }, { covers: ['console.login', 'console.dash.start'] });
    },
  },
  {
    id: 'C02-log-level',
    app: 'console',
    title: '운영자가 명령을 내고 되돌린다',
    async run(ctx) {
      const { recorder } = ctx;
      const a = await opsActor(ctx, '관제 운영자', OPERATOR);
      const reason = `영상 촬영: 로그인 오류를 살핀다 ${Date.now().toString(36).slice(-4)}`;
      await recorder.step(a, '운영 명령에서 권한이 없는 명령은 눌리지 않고 까닭이 보인다', async (p) => {
        await p.goto(`${URLS.console}/commands`);
        await expectText(p, '판매 일시정지는 총괄 책임자만 실행할 수 있습니다');
      }, { covers: ['console.role.operator'] });
      await recorder.step(a, '로그 레벨 명령을 골라 사유와 서비스를 적고 미리 본다', async (p) => {
        await p.getByRole('button', { name: /^8 로그 레벨/ }).click();
        await p.getByRole('textbox', { name: /^사유/ }).fill(reason);
        await p.getByRole('combobox', { name: '서비스' }).selectOption({ label: '계정·로그인' });
        await p.getByRole('region', { name: '실행 전 모의 결과' }).waitFor();
      }, { covers: ['console.cmd.preview'] });
      await recorder.step(a, '보내면 바로 실행되고 명령의 상세가 열린다', async (p) => {
        await p.getByRole('button', { name: '보내기', exact: true }).click();
        const card = p.getByRole('article', { name: /^명령 / });
        await card.waitFor({ timeout: 30_000 });
        await expectText(card, reason);
      }, { covers: ['console.cmd.log-level'] });
      await recorder.step(a, '명령 기록에서 사유로 찾는다', async (p) => {
        await p.getByRole('button', { name: '목록으로' }).click();
        await p.getByPlaceholder('사유나 명령 이름').fill(reason);
        await expectText(p.getByRole('region', { name: /^명령 기록/ }), reason);
      }, { covers: ['console.cmd.history'] });
      await recorder.step(a, '적용 중 명령에서 방금 낸 것을 다시 연다', async (p) => {
        // 가장 나중에 낸 명령이 맨 위다
        await p.getByRole('region', { name: '적용 중 명령' }).getByRole('button', { name: /^로그 레벨.* 상세 열기$/ }).first().click();
        await expectText(p.getByRole('article', { name: /^명령 / }), reason);
      }, { covers: ['console.cmd.applied'] });
      await recorder.step(a, '되돌리면 이전 상태로 돌아간다', async (p) => {
        await p.getByRole('article', { name: /^명령 / }).getByRole('button', { name: /되돌리기/ }).click();
        const d = p.getByRole('dialog').or(p.getByRole('alertdialog')).last();
        await d.getByRole('textbox').fill('살펴보기를 마쳤다');
        await d.getByRole('button', { name: /되돌리기|되돌립니다/ }).last().click();
        await expectText(p.getByRole('article', { name: /^명령 / }).first(), /되돌림|되돌렸습니다/, { timeoutMs: 30_000 });
      }, { covers: ['console.cmd.revert'] });
    },
  },
  {
    id: 'C05-must-change-password',
    app: 'console',
    title: '비밀번호가 샌 것 같으면 바꾼 뒤에만 쓸 수 있다',
    // 비밀번호만 맞히고 인증 앱 단계를 끝내지 않은 로그인이 있으면 서버가 그 계정에 비밀번호 바꾸기를 건다. 그 상태의 계정이 있어야 찍는다
    async run(ctx) {
      const { recorder, stage } = ctx;
      const key = OPERATOR;
      const email = adminEmail(stage, key);
      const [row] = stage.rows('identity', `select password_change_required as "isRequired" from admin_account where email = '${email}'`);
      if (!row?.isRequired) throw new Error('비밀번호를 바꿔야 하는 상태의 계정이 없습니다. 비밀번호만 넣고 멈춘 로그인을 하나 남긴 뒤 다시 찍어 주세요');
      const a = await recorder.actor('관제 운영자');
      await untilNextCode(stage, key);
      await recorder.step(a, '로그인하면 콘솔 대신 비밀번호를 바꾸라는 카드가 나온다', async (p) => {
        await p.goto(`${URLS.console}/login`);
        await loginOnScreen(p, stage, key, { email, password: adminSecrets(stage, key).password });
        await expectText(p, '비밀번호를 바꿔 주세요');
      }, { covers: ['console.login.must-change-password'] });
      const next = newPassword();
      await recorder.step(a, '새 비밀번호로 바꾸면 콘솔이 열린다', async (p) => {
        await p.getByLabel('지금 비밀번호', { exact: true }).fill(adminSecrets(stage, key).password);
        await p.getByLabel('새 비밀번호', { exact: true }).fill(next);
        await p.getByLabel('새 비밀번호 다시 입력', { exact: true }).fill(next);
        await p.getByRole('button', { name: '비밀번호 바꾸기' }).click();
        await expectText(p, '중앙 관제 대시보드');
        keepAccount(stage, key, { ...stage.secrets.accounts[key], password: next, passkey: stage.secrets.passkeys[key] });
      }, { covers: ['console.login.must-change-password'] });
    },
  },
  {
    id: 'C03-kill-switch',
    app: 'console',
    title: '판매를 급히 멈추고, 다른 총괄 책임자의 승인으로 다시 연다',
    async run(ctx) {
      const { recorder } = ctx;
      // 이 영상이 만든 회차만 멈춘다
      const show = await ownShow(ctx, '긴급 판매 중지');
      const url = `${URLS.console}/commands?event=${show.eventId}`;
      const a = await opsActor(ctx, '총괄 책임자', LEAD);
      const b = await opsActor(ctx, '다른 총괄 책임자', OTHER_LEAD);
      const card = (p) => p.getByRole('article', { name: /^명령 / });
      await recorder.step(a, '이 회차의 판매 일시정지를 고르고 사유를 적는다', async (p) => {
        await p.goto(url);
        await p.getByRole('button', { name: /^3 판매 일시정지/ }).click();
        await p.getByRole('textbox', { name: /^사유/ }).first().fill('영상 촬영: 같은 좌석이 두 번 팔린 것 같다');
        await p.getByRole('button', { name: /판매를 전면 중단합니다/ }).click();
        await p.getByRole('alertdialog', { name: /킬스위치/ }).waitFor();
      }, { covers: ['console.cmd.kill'] });
      await untilNextCode(ctx.stage, LEAD);
      await recorder.step(a, '확인 문구로 공연 이름을 적고 다시 인증하면 바로 멈춘다', async (p) => {
        const d = p.getByRole('alertdialog', { name: /킬스위치/ });
        const reason = d.getByLabel(/^사유/);
        if ((await reason.inputValue()) === '') await reason.fill('영상 촬영: 같은 좌석이 두 번 팔린 것 같다');
        await d.getByRole('textbox').last().fill(show.title);
        await d.getByRole('button', { name: '다시 인증하고 실행' }).click();
        await reauthOnScreen(p, ctx.stage, LEAD);
        await card(p).waitFor({ timeout: 30_000 });
      }, { covers: ['console.cmd.kill', 'console.reauth'] });
      await untilNextCode(ctx.stage, LEAD);
      await recorder.step(a, '확인을 마치고 판매 재개를 요청한다', async (p) => {
        await card(p).getByRole('button', { name: /재개/ }).click();
        const d = p.getByRole('dialog').or(p.getByRole('alertdialog')).last();
        await d.getByRole('textbox').first().fill('두 번 팔린 좌석이 없음을 확인함');
        await d.getByRole('button', { name: /요청|재개/ }).last().click();
        await reauthOnScreen(p, ctx.stage, LEAD);
        await expectText(p, '재개 승인을 기다립니다', { timeoutMs: 30_000 });
      }, { covers: ['console.cmd.revert'] });
      await untilNextCode(ctx.stage, OTHER_LEAD);
      await recorder.step(b, '다른 총괄 책임자가 내용을 보고 재개를 승인한다', async (p) => {
        await p.goto(url);
        await p.getByRole('region', { name: '내 승인 대기' }).getByRole('button', { name: /검토/ }).filter({ hasText: '검토' }).last().click();
        await p.getByRole('button', { name: '재개 승인' }).click();
        await reauthOnScreen(p, ctx.stage, OTHER_LEAD);
        await expectText(p, /되돌림/, { timeoutMs: 30_000 });
      }, { covers: ['console.cmd.approve', 'console.cmd.revert'] });
    },
  },
  {
    id: 'C04-audit',
    app: 'console',
    title: '누가 무엇을 했는지 찾아보고 사고 때를 다시 돌려 본다',
    async run(ctx) {
      const { recorder } = ctx;
      const a = await opsActor(ctx, '총괄 책임자', LEAD);
      await recorder.step(a, '최근 7일의 운영 명령을 거르고 하나를 연다', async (p) => {
        await p.goto(`${URLS.console}/audit`);
        await p.getByLabel('기간').selectOption({ label: '최근 7일' });
        await p.getByRole('table', { name: /^감사 기록/ }).getByRole('button').first().click();
        await expectText(p, '기록 상세');
      }, { covers: ['console.audit.list'] });
      await recorder.step(a, '그때의 경보와 명령을 시간 순서대로 재생한다', async (p) => {
        await p.getByText('인시던트 리플레이').first().scrollIntoViewIfNeeded();
        // 기본 속도는 일주일을 몇 초에 지나가 멈출 틈이 없다
        await p.getByLabel('속도').selectOption({ index: 0 });
        await p.getByRole('button', { name: '재생', exact: true }).click();
        await p.getByRole('button', { name: '일시정지', exact: true }).click();
        await p.getByRole('button', { name: '재생', exact: true }).waitFor();
        await p.getByRole('button', { name: '처음으로' }).click();
      }, { covers: ['console.audit.replay'] });
      await recorder.step(a, '모든 기록에서 계정과 승인까지 포함해 찾는다', async (p) => {
        await p.getByRole('tab', { name: '모든 기록' }).click();
        await p.getByRole('table', { name: /감사 원장의 모든 기록/ }).waitFor();
      }, { covers: ['console.audit.ledger'] });
      const [order] = ctx.stage.rows('purchase', `select id from purchase_order order by created_at desc limit 1`);
      await recorder.step(a, '주문 하나가 겪은 일을 처음부터 본다', async (p) => {
        await p.getByRole('tab', { name: '주문 이력' }).click();
        await p.getByLabel('예매번호나 주문 ID').fill(order.id);
        await p.getByRole('button', { name: '이력 찾기' }).click();
        await expectText(p, '예매한 계정');
      }, { covers: ['console.audit.order'] });
      await recorder.step(a, '누가 명단을 내려받았는지 본다', async (p) => {
        await p.getByRole('tab', { name: '명단 다운로드 기록' }).click();
        await expectText(p, /내려받은 사람|내려받은 기록이 없습니다/);
      }, { covers: ['console.audit.downloads'] });
    },
  },
  {
    id: 'C10-no-go',
    app: 'console',
    title: '오픈 전 점검이 실패해 진행 불가로 판정하고 입장을 멈춘다',
    waitsFor: 'T-30분 점검을 실패로 만드는 도구(dev-nogo.mjs, ADR-0728)',
    async run(ctx) {
      const { recorder } = ctx;
      // 판정은 오픈 30분 전부터 20분 전까지만 받는다
      const show = await ownShow(ctx, '진행 불가 판정', { openInMs: 29 * 60_000 });
      const a = await opsActor(ctx, '총괄 책임자', LEAD);
      ctx.cleanup(async () => localTool(ctx, 'dev-nogo.mjs', 'off'));
      const board = `${URLS.console}/dashboard?event=${show.eventId}&tab=before`;
      await recorder.step(a, '오픈 30분 전 점검 항목이 모두 통과한 것을 본다', async (p) => {
        await p.goto(board);
        await expectText(p, /T-30분 점검 · 필수/);
      }, { covers: ['console.dash.before'] });
      localTool(ctx, 'dev-nogo.mjs', 'redis');
      await new Promise((done) => setTimeout(done, 40_000));
      await recorder.step(a, '대기열 저장소 점검이 실패하자 지금 결과가 No-Go로 바뀐다', async (p) => {
        await p.reload();
        await expectText(p, /저장소 상태/);
        await expectText(p, /실패:/);
      }, { covers: ['console.dash.before'] });
      await recorder.step(a, 'No-Go로 판정을 기록한다', async (p) => {
        await p.getByRole('button', { name: /Go\/No-Go 판정/ }).click();
        const d = p.getByRole('dialog', { name: /Go\/No-Go 판정/ });
        for (const box of await d.getByRole('textbox').all()) await box.fill('영상 촬영: 점검 실패를 확인함');
        await d.getByRole('button', { name: '판정 기록' }).click();
        await expectText(p, /No-Go로 기록했습니다/);
      }, { covers: ['console.dash.judge'] });
      await recorder.step(a, '들여보내기를 멈추고 대기실에 승인된 문구를 띄운다', async (p) => {
        await p.getByRole('button', { name: '들여보내기 멈춤과 공지 보내기' }).click();
        const d = p.getByRole('dialog', { name: /들여보내기를 멈추고/ });
        await d.getByLabel(/사유/).fill('저장소 점검 실패로 오픈을 늦춘다');
        await d.getByLabel('대기실에 띄울 승인된 문구').selectOption({ index: 1 });
        await d.getByRole('button', { name: /보내기/ }).last().click();
        await expectText(d, /보냈습니다/);
      }, { covers: ['console.dash.hold'] });
    },
  },
  {
    id: 'C11-investigation',
    app: 'console',
    title: '조사관이 부정 예매 후보를 보고 사건을 만들어 조사한다',
    waitsFor: "조사 저장소와 시험 자료(회차 '겨울밤 재즈 클럽', ADR-0728)",
    async run(ctx) {
      const { recorder } = ctx;
      const outsider = await opsActor(ctx, '지정이 없는 총괄 책임자', LEAD);
      await recorder.step(outsider, '조사관 지정이 없으면 총괄 책임자도 조사 화면을 열 수 없다', async (p) => {
        await p.goto(`${URLS.console}/investigations`);
        await expectText(p, '이 화면을 볼 권한이 없습니다');
      }, { covers: ['console.inv.denied'] });
      const a = await opsActor(ctx, '부정 거래 조사관', INVESTIGATOR);
      await recorder.step(a, '조사할 회차를 이름으로 찾아 고른다', async (p) => {
        await p.goto(`${URLS.console}/investigations`);
        await p.getByRole('searchbox').first().fill('겨울밤 재즈 클럽');
        await p.getByRole('button', { name: /겨울밤 재즈 클럽/ }).first().click();
        await p.getByRole('heading', { name: '후보 묶음' }).first().waitFor();
      }, { covers: ['console.shell.event-picker'] });
      await recorder.step(a, '후보 묶음을 구매 수가 큰 순서로 보고 사건을 만든다', async (p) => {
        await p.getByLabel('정렬').selectOption({ label: '구매 수 대 한도 큰 순' });
        await p.getByRole('button', { name: '사건 만들기' }).first().click();
        const d = p.getByRole('dialog', { name: '사건 만들기' });
        await d.getByLabel(/사유 범주/).selectOption({ index: 1 });
        await d.getByRole('button', { name: '사건을 만들고 조사를 시작합니다' }).click();
        await p.waitForURL(/\/investigations\/[0-9a-f-]{36}/);
      }, { covers: ['console.inv.clusters', 'console.inv.case-create'] });
      await recorder.step(a, '계정마다 언제 움직였는지 그림과 표로 견준다', async (p) => {
        await p.getByRole('button', { name: '표로 보기' }).first().click();
        await p.getByRole('button', { name: '그림으로 보기' }).first().click();
        await p.getByRole('button', { name: /펼치기$/ }).first().click();
        await p.getByRole('region', { name: /^여정/ }).first().waitFor();
      }, { covers: ['console.case.timeline'] });
      await recorder.step(a, '연결 그래프를 표로 바꿔 IP 점을 고르고, 사유를 남긴 뒤 원문을 연다', async (p) => {
        const graph = p.getByRole('region', { name: /연결/ }).or(p.locator('section', { hasText: '연결 그래프' })).last();
        await graph.getByRole('button', { name: '표로 보기' }).click();
        await graph.getByRole('button', { name: /^\d+\.\d+.*고르기$/ }).first().click();
        await p.getByRole('button', { name: '원문 열기' }).click();
        const d = p.getByRole('dialog', { name: 'IP 원문 열기' });
        await d.getByLabel(/열람 사유/).fill('같은 주소를 쓴 계정이 한 사람인지 확인');
        await d.getByRole('button', { name: '사유를 남기고 원문을 엽니다' }).click();
        await p.getByRole('button', { name: '원문 숨기기' }).waitFor();
      }, { covers: ['console.case.graph', 'console.case.ip'] });
      await recorder.step(a, '본 것을 메모로 남긴다', async (p) => {
        await p.getByLabel('새 메모').fill('같은 주소에서 0.2초 안에 좌석을 잡은 계정이 모여 있다');
        await p.getByRole('button', { name: '메모 더하기' }).click();
        await expectText(p, '메모를 더했습니다');
      }, { covers: ['console.case.note'] });
      await recorder.step(a, '근거가 모자라 사건을 정상 종료한다', async (p) => {
        await p.getByRole('button', { name: '정상 종료' }).click();
        const d = p.getByRole('dialog', { name: '정상 종료' });
        await d.getByRole('radio').nth(1).check();
        await d.getByLabel(/닫는 까닭/).fill('영상 촬영: 조치할 근거가 모자람');
        await d.getByRole('button', { name: '사건을 정상 종료합니다' }).click();
        await expectText(p, '정상 종료했습니다. 양도 잠금을 모두 풀었습니다');
      }, { covers: ['console.case.clear'] });
    },
  },
  {
    id: 'C12-compliance-files',
    app: 'console',
    title: '기관 공문을 올리고, 보안 사고를 등록해 기한 안에 처리한다',
    waitsFor: '법정 원본 저장소와 악성 코드 검사 대역(ADR-0728)',
    async run(ctx) {
      const { recorder } = ctx;
      const a = await opsActor(ctx, '총괄 책임자', LEAD);
      const office = `영상시청 문화과 ${Date.now().toString(36).slice(-4)}`;
      await recorder.step(a, '신고기관의 게시물 통보를 등록한다', async (p) => {
        await p.goto(`${URLS.console}/compliance`);
        await p.getByRole('button', { name: '통보·자료 요청 등록' }).click();
        const d = p.getByRole('dialog', { name: '통보·자료 요청 등록' });
        await d.getByLabel('기관 이름').fill(office);
        await d.getByLabel('공문 접수 시각').fill(kstInput(Date.now() - 60_000));
        await d.getByLabel(/게시물 ID/).fill(ctx.stage.rows('core', 'select id from review limit 1')[0].id);
        await d.getByLabel('통보 요약').fill('영상 촬영용 통보');
        await d.getByRole('button', { name: '등록', exact: true }).click();
        await d.waitFor({ state: 'detached' });
        await p.getByRole('button', { name: new RegExp(office) }).click();
      }, { covers: ['console.comp.notice'] });
      await recorder.step(a, '공문 원본을 올리고 다시 내려받는다', async (p) => {
        await p.locator('input[type=file][accept*=pdf]').setInputFiles({ name: 'notice.pdf', mimeType: 'application/pdf', buffer: PDF });
        const download = p.waitForEvent('download', { timeout: 45_000 });
        await p.getByRole('button', { name: /내려받기$/ }).first().click({ timeout: 45_000 });
        await download;
      }, { covers: ['console.comp.document'] });
      await recorder.step(a, '보안 사고를 등록하면 법정 기한을 세기 시작한다', async (p) => {
        await p.getByRole('tab', { name: '보안 사고' }).click();
        await p.getByRole('button', { name: '보안 사고 등록' }).click();
        const d = p.getByRole('dialog', { name: '보안 사고 등록' });
        await d.getByLabel('인지 시각').fill(kstInput(Date.now() - 60_000));
        await d.getByLabel(/사고 요약/).fill(`영상 촬영용 사고 ${office}`);
        await d.getByRole('button', { name: '등록', exact: true }).click();
        await d.waitFor({ state: 'detached' });
        await p.getByRole('button', { name: new RegExp(office) }).first().click();
        await expectText(p, /가장 가까운 기한|해당 판단/);
      }, { covers: ['console.comp.incident'] });
    },
  },
  {
    id: 'C13-second-cs-lead',
    app: 'console',
    title: 'CS 책임자가 넘긴 예매 제한을 다른 CS 책임자가 확인한다',
    waitsFor: 'CS 책임자 둘째 승인자 bora(dev-accounts.mjs, ADR-0728)',
    async run(ctx) {
      const { recorder } = ctx;
      const a = await opsActor(ctx, '다른 CS 책임자', 'bora');
      await recorder.step(a, '승인 업무에서 예매 제한만 골라 본다', async (p) => {
        await p.goto(`${URLS.console}/cs/approvals`);
        await p.getByLabel('종류').selectOption({ label: '예매 제한' });
        await p.getByRole('link', { name: /예매 제한/ }).first().click();
        await expectText(p, '사유 범주');
      }, { covers: ['console.appr.list'] });
      await recorder.step(a, '사유를 보고 다시 인증한 뒤 확인한다', async (p) => {
        await p.getByLabel(/승인 판단 이유/).fill('기록과 사유가 맞음');
        await p.getByRole('button', { name: '확인', exact: true }).click();
        await reauthOnScreen(p, ctx.stage, 'bora');
        await expectText(p, /확인했습니다|받아들였습니다/);
      }, { covers: ['console.appr.restriction', 'console.cs.restriction'] });
    },
  },
  {
    id: 'C14-block-range',
    app: 'console',
    title: '공격이 오는 대역을 막고 사람이 막히지 않는지 본다',
    waitsFor: '통신망을 바꾸는 도구(dev-network.mjs, ADR-0728)',
    async run(ctx) {
      const { recorder } = ctx;
      const [fan] = ctx.stage.rows('identity', `select id, email from account where kind = 'fan' and status = 'ACTIVE' and email is not null order by created_at desc limit 1`);
      localTool(ctx, 'dev-network.mjs', fan.id, 'hosting');
      ctx.cleanup(async () => localTool(ctx, 'dev-network.mjs', fan.id, 'home'));
      const a = await opsActor(ctx, '관제 운영자', OPERATOR);
      const reason = `영상 촬영: 문서용 대역 차단 ${Date.now().toString(36).slice(-4)}`;
      await recorder.step(a, '문서용 대역 하나를 한 시간만 막는 명령을 적고 미리 본다', async (p) => {
        await p.goto(`${URLS.console}/commands`);
        await p.getByRole('button', { name: /^4 ASN·IP 대역 차단/ }).click();
        await p.getByRole('textbox', { name: /^사유/ }).fill(reason);
        await p.getByLabel('차단할 IP 대역(CIDR)').fill('203.0.113.0/24');
        await p.getByRole('button', { name: '1시간 뒤' }).click();
        await expectText(p, '이 대역에서 오는 요청이 몇 건인지는 셀 수 없습니다');
      }, { covers: ['console.cmd.block', 'console.cmd.preview'] });
      await recorder.step(a, '보낸 뒤 추가 검증 통과율과 이의 제기로 효과를 본다', async (p) => {
        await p.getByRole('button', { name: '보내기', exact: true }).click();
        await p.getByRole('region', { name: '적용 중 명령' }).getByText(reason).waitFor({ timeout: 30_000 });
        await p.getByRole('status', { name: '건 명령의 효과' }).waitFor({ timeout: 30_000 });
      }, { covers: ['console.cmd.block', 'console.cmd.effect'] });
      await recorder.step(a, '살펴본 뒤 차단을 푼다', async (p) => {
        await p.getByPlaceholder('사유나 명령 이름').fill(reason);
        await p.getByRole('button', { name: /대역 차단/ }).last().click();
        await p.getByRole('article', { name: /^명령 / }).getByRole('button', { name: /되돌리기/ }).click();
        const d = p.getByRole('dialog').or(p.getByRole('alertdialog')).last();
        await d.getByRole('textbox').fill('막을 까닭이 사라짐');
        await d.getByRole('button', { name: /되돌리기|되돌립니다/ }).last().click();
        await p.getByRole('region', { name: '적용 중 명령' }).getByText(reason).waitFor({ state: 'detached', timeout: 30_000 });
      }, { covers: ['console.cmd.revert'] });
    },
  },
  ...control,
  ...cs,
  ...admin,
  ...money,
  ...legal,
];
