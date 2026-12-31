#!/usr/bin/env node
// '몰릴 때 순번 나눠 주기'를 켜고 팬 여럿이 한꺼번에 줄을 선다(로컬 서버 전용, ADR-0659).
// 모두 한 번 돌아갔다 오고, 번호가 겹치지 않고, 새로고침하거나 끊겼다 와도 번호가 그대로이고, 모두 차례가 와서 들어가는지 본다.
// 이 명령은 서버 전체에 걸린다. 켜 둔 동안 다른 회차에 줄을 서는 사람도 0~15초 기다렸다 들어간다. 끝나면 끄고, 못 꺼도 10분 뒤 꺼진다.
// 쓰는 법: node tools/local/flows/queue-spread.mjs [--server-root <서버를 켠 폴더>] [--fans <2~20>]
import { loginAdmin, signOutAdmin } from './lib/admin.mjs';
import { createSellableEvent, waitForOpen } from './lib/event.mjs';
import { createFan } from './lib/fan.mjs';
import { runFlow } from './lib/flow.mjs';
import { PurchaseSession, waitForAdmission } from './lib/purchase.mjs';
import { fanCountOf, repeatedNumbers, turnOnSpread, Waiter } from './lib/queue-spread.mjs';

/** 엣지는 0.1초마다 다른 칸을 준다. 사람들이 조금씩 다른 때에 오게 벌린다 */
const ARRIVAL_GAP_MS = 150;
/** 한꺼번에 가입시키면 로컬 서버의 요청 한도에 걸릴 수 있어 나눠 만든다 */
const SIGNUP_BATCH = 4;

async function createFans(stage, count) {
  const fans = [];
  while (fans.length < count) {
    const labels = Array.from({ length: Math.min(SIGNUP_BATCH, count - fans.length) }, (_, i) => `queue${fans.length + i}`);
    fans.push(...(await Promise.all(labels.map((label) => createFan(stage, label)))));
  }
  return fans;
}

async function lineUp({ stage, results, fans, event }) {
  const waiters = fans.map((fan) => new Waiter(fan, event.eventId));
  await Promise.all(
    waiters.map(async (waiter, i) => {
      await new Promise((resolve) => setTimeout(resolve, i * ARRIVAL_GAP_MS));
      await waiter.enter();
    }),
  );
  const numbers = waiters.map((w) => w.entry.seq);
  results.check('모두 한 번씩 돌아갔다가 0~15초 뒤에 다시 온다', waiters.every((w) => w.waits.length === 1 && w.waits[0] >= 0 && w.waits[0] <= 15), `기다린 초 ${waiters.map((w) => w.waits.join('+') || '없음').join(', ')}`);
  results.check('번호가 겹치지 않는다', repeatedNumbers(numbers).length === 0, `번호 ${numbers.join(', ')}`);
  const issued = Number(stage.valkey('GET', `q:{event:${event.eventId}}:seq`));
  results.check('모든 번호가 대기열이 내준 범위 안이다', Math.min(...numbers) >= 1 && Math.max(...numbers) <= issued, `가장 큰 번호 ${Math.max(...numbers)}, 내준 끝 번호 ${issued}`);
  return waiters;
}

/** 번호를 지키는 네 길: 새로고침, 끊겼다 옴, 여러 번 누름, 다른 탭 */
async function keepNumbers({ results, waiters }) {
  const numbers = waiters.map((w) => w.entry.seq);
  results.same('새로고침해도 번호가 그대로다', (await Promise.all(waiters.map((w) => w.refresh()))).map((t) => t.seq), numbers);
  results.same('로그인을 이어 다시 와도 번호가 그대로다', (await Promise.all(waiters.map((w) => w.reconnect()))).map((t) => t.seq), numbers);
  const [first] = waiters;
  results.same('같은 요청을 한꺼번에 여러 번 보내도 번호는 하나다', (await Promise.all([first.refresh(), first.refresh(), first.refresh()])).map((t) => t.seq), Array(3).fill(first.entry.seq));
  const otherTab = await first.otherTab();
  results.same('다른 탭에서 새로 줄을 서지 못한다', [otherTab.status, otherTab.body.type?.split('/').pop()], [409, 'already-waiting']);
}

/** 추가 검증으로 간 사람은 번호가 불려도 들어가지 못하므로 따로 센다 */
async function admitAll({ results, waiters, event }) {
  const verifying = waiters.filter((w) => w.entry.verification === 'REQUIRED');
  const waiting = waiters.filter((w) => !verifying.includes(w));
  if (verifying.length > 0) results.skip(`추가 검증으로 간 ${verifying.length}명의 차례`, '봇 의심 점수로 추가 검증 화면에 보내져 사람 확인을 마쳐야 함');
  const outcomes = await Promise.allSettled(
    waiting.map(async (waiter) => {
      await waiter.waitForTurn();
      const admission = await waitForAdmission(waiter.fan, event.eventId, waiter.entry.queueTicket);
      const session = new PurchaseSession(waiter.fan, event.eventId, admission);
      await session.open();
      await session.leave();
    }),
  );
  const problems = outcomes.filter((o) => o.status === 'rejected').map((o) => o.reason.message);
  results.check('모두 차례가 와서 좌석 화면까지 들어간다', waiting.length > 0 && problems.length === 0, problems.length === 0 ? `${waiting.length}명` : problems.join(' / '));
}

/** 끈 뒤에 온 사람은 바로 번호를 받는다 */
async function enterAfterOff({ stage, results, event, spread, waiters }) {
  const command = await spread.turnOff();
  results.same('끄기가 적용된다', command.state, 'REVERTED');
  const late = new Waiter(await createFan(stage, 'late'), event.eventId);
  await late.enter();
  results.same('끈 뒤에 온 사람은 돌아가지 않고 바로 번호를 받는다', late.waits, []);
  results.check('늦게 온 사람의 번호는 앞사람들 뒤다', late.entry.seq > Math.max(...waiters.map((w) => w.entry.seq)), `번호 ${late.entry.seq}`);
  await late.fan.client.call('대기 취소', `DELETE /v1/queues/${event.eventId}/entries/me`, { expected: [204] });
}

async function flow({ stage, results, step, values, cleanup }) {
  const count = fanCountOf(values.fans);
  const [partner, operator, requester, approver] = await step('관리 계정 로그인', () => Promise.all(['stella-admin', 'minho', 'sujin', 'second-commander'].map((key) => loginAdmin(stage, key))));
  for (const admin of [partner, operator, requester, approver]) cleanup(() => signOutAdmin(admin));
  const fans = await step(`새 팬 ${count}명`, () => createFans(stage, count));
  const event = await step('판매 승인된 새 회차', () => createSellableEvent({ stage, partner, ops: operator, title: `순번 나눠 주기 ${new Date().toISOString().slice(0, 16)}` }));
  console.log(`  회차 ${event.eventId}, 오픈 ${event.openAt}`);
  await step('판매 시작까지 기다리기', () => waitForOpen(fans[0].client, event));

  const spread = await step('순번 나눠 주기 켜기(2인 승인)', () => turnOnSpread(stage, { requester, approver }));
  cleanup(() => spread.turnOff());
  results.same('승인하면 엣지까지 적용된다', spread.command.state, 'ACKED');
  const context = { stage, results, fans, event, spread };
  const waiters = await step('한꺼번에 줄 서기', () => lineUp(context));
  await step('번호 지키기', () => keepNumbers({ ...context, waiters }));
  await step('차례와 입장(길면 4분)', () => admitAll({ ...context, waiters }));
  await step('끄기', () => enterAfterOff({ ...context, waiters }));
  results.skip('먼저 온 사람이 앞 번호를 받는지', '사람이 적으면 도착 순서를 잃는 것이 알려진 한계(ADR-0659 남은 문제). 부하 시험에서 본다');
}

await runFlow(import.meta.url, { options: { fans: 'value' }, usage: `[--server-root <폴더>] [--fans <2~20>]`, flow });
