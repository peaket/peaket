#!/usr/bin/env node
// 팬 계정의 탈퇴와 병합을 처음부터 끝까지 본다(로컬 서버 전용).
// 탈퇴: 남은 표가 있으면 환급 예상을 먼저 보이고, 확인하면 공제한 뒤 돌려주고 끝낸다. 끝난 계정은 쓸 수 없고 서비스마다 개인정보를 지운다.
// 병합: 본인확인을 마친 계정이 남고, 다른 로그인 수단의 계정이 거기로 들어온다. 새 수단으로 로그인해도 표가 보이고 QR로 입장한다.
// 5분에서 15분 걸린다. 만든 회차와 계정은 지우지 않는다(제목이 '[흐름 시험]'으로 시작한다).
// 쓰는 법: node tools/local/flows/account-withdrawal.mjs [--server-root <서버를 켠 폴더>]
import { accountRow, addLoginMethod, confirmMerge, mergeProposal, refreshStatus, rowsLeft, waitForWithdrawn, withdraw } from './lib/account.mjs';
import { loginAdmin, signOutAdmin } from './lib/admin.mjs';
import { scanFresh, staffDevice } from './lib/box-office.mjs';
import { reportInvariants } from './lib/event-invariants.mjs';
import { createSellableEvent, publishedSeats, waitForOpen } from './lib/event.mjs';
import { createFan, loginFan, newPerson, reauthFan } from './lib/fan.mjs';
import { runFlow } from './lib/flow.mjs';
import { checkRefunds } from './lib/money.mjs';
import { answerOf, buySeats, sumOf, won } from './lib/orders.mjs';
import { simulatorOf, useSimulator } from './lib/payment.mjs';
import { quoteCancellation, waitForTickets } from './lib/purchase.mjs';
import { ScannerShift } from './lib/scanner.mjs';
import { lit } from './lib/stage.mjs';
import { waitFor } from './lib/wait.mjs';
import { newPhone, qrTextOf, registerPhone } from './lib/wallet.mjs';

const GATE = '동문';
/** 탈퇴할 때 바로 지우는 identity-svc의 표(docs/features/identity.md §8) */
const IDENTITY_TABLES = ['account_provider', 'device', 'consent', 'account_contact_ref', 'identity_verification'];
/** 탈퇴 사건을 받아 core-svc가 지우는 표 */
const CORE_TABLES = ['wish', 'push_subscription', 'notification_subscription'];

const wish = (fan, event, expected = [204]) => fan.client.call('찜하기', `PUT /v1/productions/${event.productionId}/wish`, { expected });
const hasRow = (stage, db, table, accountId) => stage.rows(db, `select 1 as found from ${table} where account_id = ${lit(accountId)}`).length > 0;

/** 이 휴대폰을 계정의 입장 기기로 등록한다. 가진 표에 키가 이어진다 */
const registerAdmissionDevice = (fan, phone) => {
  const { kty, crv, x, y } = phone.publicKeyJwk;
  return fan.client.call('입장 기기 등록', 'POST /v1/admission-devices', { body: { publicKeyJwk: { kty, crv, x, y }, name: '흐름 시험 휴대폰', platform: 'mobile' }, expected: [201] });
};

async function withdrawWithTickets({ stage, results, simulator, event, leaver, phone, shift }) {
  const { fan, tickets, paid } = leaver;
  const quotes = await Promise.all(tickets.map((t) => quoteCancellation(fan, t.ticketId)));
  results.same('재인증하지 않으면 탈퇴하지 못한다', answerOf(await withdraw(fan, { expected: [403] })), '403/reauth-required');
  const reauthToken = await reauthFan(stage, fan, 'ACCOUNT_WITHDRAW');
  const asked = await withdraw(fan, { reauthToken, expected: [409] });
  results.same('표가 남아 있으면 확인을 먼저 받는다', answerOf(asked), '409/withdrawal-confirmation-required');
  const { count, ticketAmount, deductionAmount, refundAmount } = asked.body.unusedTickets;
  results.same(
    '안내한 장수·금액·공제·환급이 표마다의 취소 견적을 더한 값과 같다',
    [count, ticketAmount, deductionAmount, refundAmount],
    [tickets.length, paid.amount, sumOf(quotes.map((q) => q.deductionAmount)), sumOf(quotes.map((q) => q.refundAmount))],
  );
  results.check('공연이 가까워 공제가 있다', deductionAmount > 0 && refundAmount === ticketAmount - deductionAmount, `${won(ticketAmount)} − ${won(deductionAmount)} = ${won(refundAmount)}`);
  results.same('확인하기 전에는 계정과 표가 그대로다', [accountRow(stage, fan.accountId).status, (await waitForTickets(fan, event.eventId, 2)).map((t) => t.status)], ['ACTIVE', ['ISSUED', 'ISSUED']]);

  const done = await withdraw(fan, { reauthToken, confirm: true, expected: [202, 204] });
  await waitForWithdrawn(stage, fan.accountId);
  results.check('확인하면 같은 재인증으로 탈퇴한다', true, done.status === 204 ? '바로 끝남(204)' : '접수한 뒤 다시 하기가 끝냄(202)');
  await checkRefunds(results, '탈퇴 환급', { stage, simulator, eventId: event.eventId }, [{ orderId: paid.orderId, amount: refundAmount }]);
  const cancellations = stage.rows('purchase', `select reason, status from order_cancellation where order_id = ${lit(paid.orderId)}`);
  results.same('취소 사유가 회원 탈퇴다', cancellations.map((c) => `${c.reason}/${c.status}`), Array(2).fill('ACCOUNT_WITHDRAWAL/REFUNDED'));
  results.same('탈퇴한 사람의 QR을 거절한다', await scanFresh(shift, await qrTextOf(phone, tickets[0].ticketId)), 'REJECT/TICKET_CANCELLED');
}

async function checkErased({ stage, results, event, leaver }) {
  const { fan, paid } = leaver;
  const { accountId } = fan;
  results.same('옛 로그인으로 토큰을 새로 받지 못한다', await refreshStatus(fan), 401);
  const { status, ...profile } = accountRow(stage, accountId);
  results.same('계정 서비스: 계정은 끝나고 프로필이 비었다', [status, Object.values(profile).filter((v) => v !== null)], ['DELETED', []]);
  results.same('계정 서비스: 로그인 수단·기기·동의·본인확인 기록이 없다', rowsLeft(stage, 'identity', IDENTITY_TABLES, accountId), {});
  results.same('구매 서비스: 예매자 정보를 옮길 탈퇴 계정으로 적는다', hasRow(stage, 'purchase', 'retention.withdrawn_account', accountId), true);

  let left;
  // 탈퇴의 환급이 끝났다는 알림은 탈퇴 사건보다 늦게 올 수 있다. 그것은 정비가 다시 지우므로 탈퇴 전의 알림과 나눠 센다
  const inbox = () => stage.rows('core', `select i.created_at > w.withdrawn_at as "isLate" from notification_inbox i join retention.withdrawn_account w on w.account_id = i.account_id where i.account_id = ${lit(accountId)}`);
  const earlier = () => inbox().filter((row) => !row.isLate).length;
  const isErased = async () => hasRow(stage, 'core', 'retention.withdrawn_account', accountId) && Object.keys((left = rowsLeft(stage, 'core', CORE_TABLES, accountId))).length === 0 && earlier() === 0;
  await waitFor('공연 서비스의 파기', isErased, { timeoutMs: 90_000, everyMs: 3_000 }).catch(() => undefined);
  results.same('공연 서비스: 찜과 알림함, 알림 신청을 지운다', [left, earlier()], [{}, 0]);
  const lateCount = inbox().length;
  if (lateCount > 0) results.skip('공연 서비스: 탈퇴 뒤에 온 환급 알림도 지운다', `${lateCount}건. 정비(withdrawal-separate와 같은 바퀴)가 나중에 지움`);

  const [{ hasBuyer }] = stage.rows('purchase', `select buyer_name is not null as "hasBuyer" from purchase_order where id = ${lit(paid.orderId)}`);
  if (hasBuyer) results.skip('구매 서비스: 예매자 이름과 번호를 보존 전용 표로 옮긴다', '하루 한 번 도는 정비(order-buyer-separate)가 옮김');
  else results.check('구매 서비스: 예매자 이름과 번호를 보존 전용 표로 옮긴다', true, '이미 옮김');
  const [{ n: devices }] = stage.rows('ticket', `select count(*)::int as n from account_admission_device where account_id = ${lit(accountId)}`);
  results.same('티켓 서비스: 입장 기기의 이름과 공개키를 지운다', devices, 0);
  results.skip('대기열 서비스: 본인확인 가명으로 묶은 대기열 키를 지운다', '가명(pid)이 계정과 함께 지워져 어느 키였는지 밖에서 알 수 없음');
  results.skip('관제: 예매 제한 기록에 탈퇴한 때를 적는다', '이 팬에게는 제한 기록이 없음');

  const returning = await loginFan(stage, fan.person);
  results.check('같은 소셜 계정으로 다시 로그인하면 옛 계정이 아니라 새 계정이다', returning.accountId !== accountId && accountRow(stage, returning.accountId).status === 'ACTIVE', '계정 번호가 다름');
  const { body: wallet } = await returning.client.call('월렛', 'GET /v1/tickets?limit=100');
  results.same('새 계정에는 옛 표가 보이지 않는다', wallet.items.filter((t) => t.eventId === event.eventId).length, 0);
}

/** 본인확인까지 마친 두 계정은 합치지 않는다. 한 사람에게 계정이 둘일 수 없기 때문이다 */
async function refuseVerifiedPair({ stage, results, owner }) {
  const rival = await createFan(stage, 'rival', { provider: 'GOOGLE' });
  const { result, mergeProposalId } = await addLoginMethod(stage, rival, owner.fan.person);
  results.same('다른 계정의 로그인 수단을 더하면 병합 제안이 온다', result, 'OTHER_ACCOUNT');
  const { status, blockers } = await mergeProposal(rival, mergeProposalId);
  results.same('둘 다 본인확인을 마쳤으면 막는다', [status, blockers], ['BLOCKED', ['BOTH_VERIFIED']]);
  results.same('막힌 제안은 확정되지 않는다', answerOf(await confirmMerge(stage, rival, mergeProposalId, { expected: [409] })), '409/merge-blocked');
}

async function mergeIntoOwner({ stage, results, event, owner }) {
  const ownerId = owner.fan.accountId;
  const newcomer = await loginFan(stage, newPerson('newcomer', 'NAVER'));
  results.check('네이버로 처음 로그인하면 다른 계정이다', newcomer.accountId !== ownerId, '계정 번호가 다름');
  const wished = await wish(newcomer, event, [204, 401, 403]);
  const { result, mergeProposalId } = await addLoginMethod(stage, newcomer, owner.fan.person);
  results.same('그 계정에서 카카오를 더하면 병합 제안이 온다', result, 'OTHER_ACCOUNT');
  const proposal = await mergeProposal(newcomer, mergeProposalId);
  results.same('표를 가진 본인확인 계정이 대표다', [proposal.primaryAccountId, proposal.mergedAccountId, proposal.requesterRole, proposal.status], [ownerId, newcomer.accountId, 'MERGED', 'PROPOSED']);
  await confirmMerge(stage, newcomer, mergeProposalId);
  const absorbed = accountRow(stage, newcomer.accountId);
  results.same('들어온 계정은 끝나고 대표 계정을 가리킨다', [absorbed.status, absorbed.mergedInto], ['MERGED', ownerId]);
  results.same('두 계정의 옛 로그인이 모두 끝난다', [await refreshStatus(newcomer), await refreshStatus(owner.fan)], [401, 401]);
  const again = await loginFan(stage, newcomer.person);
  results.same('네이버로 로그인하면 이제 대표 계정이다', again.accountId, ownerId);

  const linkOf = () => stage.rows('purchase', `select representative_account_id as id from merged_account where absorbed_account_id = ${lit(newcomer.accountId)}`)[0]?.id;
  await waitFor('구매 서비스의 병합 반영', async () => linkOf() !== undefined, { timeoutMs: 60_000, everyMs: 2_000 }).catch(() => undefined);
  results.same('구매 서비스가 두 계정을 한 사람으로 묶는다', linkOf(), ownerId);
  if (wished.status === 204) {
    const wishes = () => stage.rows('core', `select account_id as id from wish where production_id = ${lit(event.productionId)} and account_id in (${lit(ownerId)}, ${lit(newcomer.accountId)})`).map((r) => r.id);
    await waitFor('찜 옮기기', async () => !wishes().includes(newcomer.accountId), { timeoutMs: 60_000, everyMs: 2_000 }).catch(() => undefined);
    results.same('들어온 계정의 찜이 대표 계정으로 옮겨진다', wishes(), [ownerId]);
  } else results.skip('들어온 계정의 찜이 대표 계정으로 옮겨진다', `가입 전 계정이 찜하지 못함(${wished.status})`);
  results.skip('들어온 계정의 표가 대표 계정으로 옮겨진다', '표는 본인확인한 계정만 사므로 들어오는 계정은 표를 가질 수 없음(있으면 병합을 막음). 표는 처음부터 대표 계정에 있음');
  return again;
}

/** 병합 뒤의 로그인으로 표를 보고, 휴대폰을 바꿔 들어간다 */
async function enterAfterMerge({ stage, results, event, owner, merged, phone, shift }) {
  const [ticket] = await waitForTickets(merged, event.eventId, 1);
  results.same('새 로그인 수단으로도 산 표가 보인다', [ticket.ticketId, ticket.status, ticket.bookingNumber], [owner.tickets[0].ticketId, 'ISSUED', owner.paid.bookingNumber]);
  const nextPhone = await newPhone();
  await registerPhone(merged, ticket.ticketId, nextPhone, { reason: 'REISSUE', reauthToken: await reauthFan(stage, merged, 'DEVICE_KEY_ISSUE') });
  results.same('휴대폰을 바꾸면 옛 휴대폰의 QR을 거절한다', await scanFresh(shift, await qrTextOf(phone, ticket.ticketId)), 'REJECT/KEY_REVOKED');
  results.same('병합한 계정의 QR로 들어간다', await scanFresh(shift, await qrTextOf(nextPhone, ticket.ticketId)), 'PASS');
  const uploaded = await shift.upload();
  results.same('입장 기록이 서버에 남는다', uploaded.acceptedIds.length, uploaded.sentIds.length);
}

const INVARIANTS = { S1: '오버셀 0(좌석마다 판매 하나)', S3: '좌석마다 유효한 표 하나', S4: '1인 한도', P1: '이중 결제 0(원장)', P7: '취소와 결제 원장', P8: '결제사 취소와 결제 원장' };

async function flow({ stage, results, step, cleanup }) {
  const simulator = simulatorOf(stage);
  const admins = await step('관리 계정 로그인', () => Promise.all(['stella-admin', 'minho', 'sujin'].map((key) => loginAdmin(stage, key))));
  // 뒷정리는 거꾸로 돈다. 로그아웃이 맨 마지막이다
  for (const admin of admins) cleanup(() => signOutAdmin(admin));
  const [partner, operator, commander] = admins;
  const [leaverFan, ownerFan] = await step('새 팬 둘', () => Promise.all([createFan(stage, 'leaver'), createFan(stage, 'owner')]));
  const event = await step('판매 승인된 새 회차', () => createSellableEvent({ stage, partner, ops: operator, title: `탈퇴와 병합 ${new Date().toISOString().slice(0, 16)}` }));
  console.log(`  회차 ${event.eventId}, 오픈 ${event.openAt}`);
  useSimulator(stage, results, event.eventId);
  const gate = await step('스캐너와 스태프', () => staffDevice({ stage, partner, commander, event, gateZone: GATE, role: 'gate_staff', cleanup }));
  const context = { stage, results, simulator, event, shift: new ScannerShift(gate, event.eventId) };

  await step('판매 시작까지 기다리기', () => waitForOpen(leaverFan.client, event));
  const [leaver, owner] = await step('탈퇴할 팬 두 장, 병합할 팬 한 장', async () => {
    const seats = (await publishedSeats(leaverFan.client, event.eventId)).filter((s) => s.tierId === 'R');
    return Promise.all([buySeats({ simulator, event, fan: leaverFan, seats: seats.slice(0, 2) }), buySeats({ simulator, event, fan: ownerFan, seats: seats.slice(2, 3) })]);
  });
  const [leaverPhone, ownerPhone] = [await newPhone(), await newPhone()];
  await step('탈퇴 전에 남긴 것', async () => {
    await registerAdmissionDevice(leaverFan, leaverPhone);
    await wish(leaverFan, event);
    await registerPhone(ownerFan, owner.tickets[0].ticketId, ownerPhone);
  });

  await step('탈퇴', () => withdrawWithTickets({ ...context, leaver, phone: leaverPhone }));
  await step('탈퇴 뒤에 남은 것', () => checkErased({ ...context, leaver }));
  await step('합칠 수 없는 두 계정', () => refuseVerifiedPair({ ...context, owner }));
  const merged = await step('계정 병합', () => mergeIntoOwner({ ...context, owner }));
  await step('병합한 계정으로 입장', () => enterAfterMerge({ ...context, owner, merged, phone: ownerPhone }));
  await step('불변식', () => reportInvariants(context, INVARIANTS));
}

await runFlow(import.meta.url, { flow });
