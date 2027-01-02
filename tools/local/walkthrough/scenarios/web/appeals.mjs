// 팬 웹: 이용이 막히거나 표가 조사를 받을 때 사정을 설명하는 길(예매 제한, 양도 회수, 부정 예매 조사)
import { createHash, randomUUID } from 'node:crypto';
import { loginAdmin, reauthAdmin, signOutAdmin } from '../../../flows/lib/admin.mjs';
import { createFan, reauthFan } from '../../../flows/lib/fan.mjs';
import { lit } from '../../../flows/lib/stage.mjs';
import { waitFor } from '../../../flows/lib/wait.mjs';
import { expectText } from '../../lib/expect.mjs';
import { buyFor, MAIN_EVENT, openEvent, press, reloadUntil, sharedEvent, web, webFan } from '../../lib/fan-web.mjs';

const DAY = 24 * 60 * 60_000;

async function staff(stage, cleanup, key) {
  const admin = await loginAdmin(stage, key);
  cleanup(() => signOutAdmin(admin));
  return admin;
}

/** 구매 서버가 30일에 50번 넘게 취소한 계정을 알리는 것과 같은 알림. 쉰 번 취소하는 대신 이것만 보낸다 */
async function flagAbuse(stage, accountId) {
  const hex = createHash('sha256').update(`walkthrough-abuse:${randomUUID()}`).digest('hex');
  const eventKey = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
  const answer = await fetch(`${stage.serviceUrl('ops')}/internal/v1/cs-cases`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-peaket-internal-token': stage.env('core').PEAKET_INTERNAL_TOKEN },
    body: JSON.stringify({ eventKey, kind: 'ABUSE_FLAG', sourceId: accountId, category: 'CANCEL_COUNT', createdAt: new Date().toISOString() }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!answer.ok) throw new Error(`남용 표시 접수 → ${answer.status}`);
}

/** 그 계정의 예매 제한 승인 업무를 CS 책임자가 승인한다 */
async function approveRestriction(stage, lead, accountId, reasonCode) {
  const find = async () => stage.rows('ops', `select id from approval_request where kind = 'BOOKING_RESTRICTION' and status = 'PENDING_APPROVAL' and reason_code = ${lit(reasonCode)} and target_account_id = ${lit(accountId)} limit 1`)[0];
  const { id } = await waitFor('예매 제한 승인 업무', find, { timeoutMs: 90_000, everyMs: 3_000 });
  const reauthToken = await reauthAdmin(stage, lead, 'APPROVAL');
  await lead.client.call('예매 제한 승인', `POST /v1/ops/approval-requests/${id}/approvals`, { headers: { 'x-reauth-token': reauthToken }, body: { reason: '기록을 확인함' }, expected: [200, 202] });
}

/** 회원 코드로 찾아 양도하고 받는다 */
async function handOver(stage, ticketId, from, to) {
  const { body: profile } = await to.client.call('받는 사람의 회원 코드', 'GET /v1/identity/profile');
  const { body: recipient } = await from.client.call('받는 사람 찾기', 'POST /v1/transfer-recipient-lookups', { body: { memberCode: profile.memberCode } });
  const reauthToken = await reauthFan(stage, from, 'TRANSFER_REQUEST');
  const { body: offer } = await from.client.call('양도 요청', `POST /v1/tickets/${ticketId}/transfers`, { headers: { 'x-reauth-token': reauthToken, 'idempotency-key': randomUUID() }, body: { recipientRef: recipient.recipientRef }, expected: [201] });
  await to.client.call('양도 수락', `POST /v1/transfers/${offer.offerId}/acceptance`, { headers: { 'idempotency-key': randomUUID() } });
}

export default [
  {
    id: 'W60-restricted',
    app: 'web',
    title: '취소를 너무 많이 해 예매가 제한된 팬이 사정을 설명하고 풀린다',
    async run({ recorder, stage, cleanup }) {
      const event = await sharedEvent(stage, 'main', MAIN_EVENT);
      const lead = await staff(stage, cleanup, 'hana');
      const a = await webFan({ recorder, stage }, '제한된 팬');
      const { accountId } = a.fan;
      await flagAbuse(stage, accountId);
      await approveRestriction(stage, lead, accountId, 'ABUSE_FLAG');
      await recorder.step(a, '공연 상세에서 예매하기 대신 예매가 제한되었다고 나온다', async (p) => {
        await p.goto(web(`/events/${event.eventId}`));
        await reloadUntil(p, p.getByRole('link', { name: /소명하기/ }).first());
      }, { covers: ['web.detail.restricted'] });
      await recorder.step(a, '계정 설정에도 제한 중이라는 것과 소명 기한이 있다', async (p) => {
        await p.goto(web('/my/settings'));
        const limit = p.getByRole('region', { name: '예매 제한' });
        await limit.scrollIntoViewIfNeeded();
        await expectText(limit, /소명 기한/);
      }, { covers: ['web.settings.restricted'] });
      await recorder.step(a, '소명 화면에서 까닭과 기한을 읽고 사정을 적어 낸다', async (p) => {
        await p.getByRole('region', { name: '예매 제한' }).getByRole('link').click();
        await p.waitForURL(/\/my\/appeals\//);
        await p.getByRole('main').getByRole('textbox').fill('가족이 아파 일정이 여러 번 바뀌었습니다. 되팔려고 산 것이 아닙니다.');
        await press(p, '제출');
        await expectText(p, /제출/);
      }, { covers: ['web.appeal.restriction'] });
      await approveRestriction(stage, lead, accountId, 'APPEAL');
      await recorder.step(a, '소명이 받아들여져 제한이 풀렸다', async (p) => reloadUntil(p, p.getByText(/제한을 풀었|제한이 풀렸|받아들/).first(), { times: 20 }), { covers: ['web.appeal.result'] });
      await recorder.step(a, '공연 상세에서 다시 예매할 수 있다', async (p) => {
        await p.goto(web(`/events/${event.eventId}`));
        await p.getByRole('complementary', { name: '회차와 예매' }).getByText('예매하기').first().waitFor();
      });
    },
  },
  {
    id: 'W61-reclaim',
    app: 'web',
    title: '양도받은 표가 도용 신고로 회수될 수 있다는 안내를 받고 받은 사정을 설명한다',
    async run({ recorder, stage, cleanup }) {
      const agent = await staff(stage, cleanup, 'daeun');
      const event = await openEvent(stage, { title: '양도 신고가 들어온 공연', schedule: { saleMs: 5 * DAY } });
      const payer = await createFan(stage, 'payer');
      const a = await webFan({ recorder, stage }, '표를 받은 팬');
      const { tickets: [ticket] } = await buyFor(stage, payer, event, 1);
      await handOver(stage, ticket.ticketId, payer, a.fan);
      await recorder.step(a, '친구에게 받은 표가 마이 티켓에 있다', async (p) => { await p.goto(web('/my/tickets')); await expectText(p, '양도 신고가 들어온 공연', { timeoutMs: 40_000 }); });
      const { body: approval } = await agent.client.call('양도 회수 요청', 'POST /v1/ops/approval-requests', { headers: { 'idempotency-key': randomUUID() }, body: { kind: 'TRANSFER_RECLAIM', targetRef: ticket.ticketId, reasonCode: 'ACCOUNT_TAKEOVER', reasonText: '결제한 분이 계정을 도용당했다고 신고함', evidenceChecked: '신고 접수증' }, expected: [201] });
      await recorder.step(a, '허락 없이 넘어온 표라는 신고가 있어 알림이 왔다. 누르면 소명 화면이 열린다', async (p) => {
        await p.goto(web('/my/notifications'));
        const link = p.locator(`a[href*="/my/appeals/"]`).first();
        await reloadUntil(p, link, { times: 20 });
        await link.click();
        await p.waitForURL(/\/my\/appeals\//);
      }, { covers: ['web.notifications.appeal'] });
      await recorder.step(a, '언제 누구에게서 받았는지 적어 낸다', async (p) => {
        await p.getByRole('main').getByRole('textbox').fill('1월 2일에 친구에게서 받았습니다. 친구가 못 가게 되어 저에게 보냈습니다.');
        await press(p, '제출');
        await expectText(p, /제출/);
      }, { covers: ['web.appeal.reclaim'] });
      await agent.client.call('양도 회수 요청 철회', `POST /v1/ops/approval-requests/${approval.approvalId}/withdrawal`, { body: { reason: '소명이 합리적임' } });
      await recorder.step(a, '확인이 끝나 표를 회수하지 않기로 했다', async (p) => reloadUntil(p, p.getByText(/회수하지 않/).first(), { times: 20 }), { covers: ['web.appeal.result'] });
    },
  },
  {
    id: 'W62-fraud-appeal',
    app: 'web',
    title: '부정 예매 조사에 이름이 오른 팬이 직접 산 것임을 설명한다',
    async run({ recorder, stage, cleanup }) {
      const investigator = await staff(stage, cleanup, 'second-commander');
      const [found] = stage.rows('ops', "select id from fraud_case where status = 'INVESTIGATING' order by id limit 1");
      if (found === undefined) throw new Error('조사 중인 시험 사건이 없습니다(tools/local/dev-console-content.mjs)');
      const a = await webFan({ recorder, stage }, '조사받는 팬');
      const path = `/v1/ops/fraud-cases/${found.id}`;
      const read = await investigator.client.call('사건', `GET ${path}`);
      await investigator.client.call('사건에 계정 더하기', `PATCH ${path}`, { headers: { 'if-match': read.headers.get('etag') }, body: { addMembers: [{ accountId: a.fan.accountId, reason: '같은 시각에 산 계정' }] } });
      await investigator.client.call('소명 요청', `POST ${path}/appeal-requests`, { headers: { 'idempotency-key': randomUUID() }, body: { accountIds: [a.fan.accountId], reasonCategories: ['LIMIT_EVASION'], dueAt: new Date(Date.now() + 3 * DAY).toISOString() }, expected: [201] });
      await recorder.step(a, '예매를 확인하고 있다는 알림이 왔다', async (p) => {
        await p.goto(web('/my/notifications'));
        const link = p.locator(`a[href*="/my/appeals/"]`).first();
        await reloadUntil(p, link, { times: 20 });
        await link.click();
        await p.waitForURL(/\/my\/appeals\//);
        await expectText(p, '확인하려는 내용');
      }, { covers: ['web.notifications.appeal'] });
      await recorder.step(a, '직접 샀다는 것을 적어 낸다', async (p) => {
        await p.getByRole('textbox', { name: '소명 내용' }).fill('제 휴대폰으로 직접 예매했습니다. 함께 가는 사람은 가족입니다.');
        await press(p, '소명 제출');
        await expectText(p, /제출|접수/);
      }, { covers: ['web.appeal.fraud'] });
    },
  },
];
