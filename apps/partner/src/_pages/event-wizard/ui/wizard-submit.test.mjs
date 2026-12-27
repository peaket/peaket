// 새 공연 등록의 단계 옮기기와 등록 실패를 눌러 본다(SCR-021, ADR-0245 결정 5, ADR-0607). 등록이 된 뒤의 일은 wizard-screen.test.mjs가 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { held, offline } from '../../../shared/lib/render.test.harness.mjs';
import { buttonIn, buttonsIn, CREATE, describe, draftOf, flat, ID, IMAGES, isOff, nameOf, ok, openNew, pick, png, press, roundOf, sent, status, textOf, type, uploads, valueOf } from './wizard.test.screen.mjs';

const ROUND = roundOf({ startsAt: '2099-12-24T19:00', endsAt: '2099-12-24T21:00', entryOpensAt: '2099-12-24T18:00', openAt: '2099-12-10T20:00' });
/** 다 채운 초안을 열어 4단계까지 간다 */
async function openLast(t, answer) {
  const s = await openNew(t, { draft: draftOf({ rounds: [ROUND] }), routes: { [CREATE]: answer } });
  for (let i = 0; i < 3; i += 1) await press(s, '다음');
  assert.equal(buttonIn(s.tree(), '공연 등록').tag, 'button');
  return s;
}
/** 등록을 눌러 답을 받고, 이번에 간 요청의 [멱등 키, 본문]을 돌려준다. 멱등 키가 있는 요청은 API 클라이언트도 스스로 다시 보내므로 겹친 것은 하나로 센다 */
async function submit(s) {
  const before = sent(s, CREATE).length;
  await press(s, '공연 등록');
  await s.until(() => sent(s, CREATE).length > before && s.all((x) => x.tag === 'fieldset')[0].props.disabled === false, '등록의 답');
  const calls = sent(s, CREATE).slice(before).map((c) => JSON.stringify([c.headers['idempotency-key'], JSON.parse(c.body)]));
  assert.equal(new Set(calls).size, 1, '누른 한 번이 서로 다른 요청으로 갔다');
  return JSON.parse(calls[0]);
}

test('SCR-021 등록 ① ADR-0245 결정 5 답을 잃고 다시 누르면 같은 멱등 키와 본문으로, 내용을 고치면 새 키로 보낸다', async (t) => {
  const s = await openLast(t, offline);
  const first = await submit(s);
  assert.match(s.alerts(), /등록되었는지 확인하지 못했습니다/);
  assert.deepEqual(await submit(s), first);
  for (let i = 0; i < 3; i += 1) await press(s, '이전');
  await type(s, 'w-title', '고친 제목');
  for (let i = 0; i < 3; i += 1) await press(s, '다음');
  const [key, body] = await submit(s);
  assert.equal(body.title, '고친 제목');
  assert.notEqual(key, first[0]);
});

test('SCR-021 등록 ② 서버가 회차의 오픈 시각을 거절하면 2단계의 그 칸을 보이고, 고치면 그 오류만 지운다', async (t) => {
  const s = await openLast(t, status(409, 'open-too-close', {}, { eventIndex: 0, suggestedOpenAt: '2099-12-10T11:05:00Z' }));
  await submit(s);
  const wrong = () => s.all((n) => n.getAttribute('aria-invalid') === 'true');
  assert.equal(wrong().length, 1);
  assert.match(s.described(wrong()[0]), /5분 이상 떨어져야 합니다\(가능: 20:05\)/);
  await s.change(wrong()[0], '2099-12-10T20:05');
  assert.deepEqual(wrong(), []);
});

test('SCR-021 등록 ③ 보내는 동안 다시 눌러도 한 번만 가고 칸과 앞뒤 이동이 잠긴다', async (t) => {
  const answer = held(status(500));
  const s = await openLast(t, answer);
  await press(s, '공연 등록');
  await press(s, '공연 등록');
  assert.equal(sent(s, CREATE).length, 1);
  assert.equal(isOff(buttonIn(s.tree(), '이전')), true);
  assert.equal(s.all((n) => n.tag === 'fieldset')[0].props.disabled, true);
  answer.release();
  await s.until(() => /등록되었는지 확인하지 못했습니다/.test(s.alerts()), '답을 받음');
  assert.equal(s.all((n) => n.tag === 'fieldset')[0].props.disabled, false);
});

test('SCR-021 등록 ④ 되살린 초안의 알림은 칸을 고치거나 단계를 옮기면 사라지고, 빈 칸이 있으면 옮기지 않고 초점이 요약으로 간다', async (t) => {
  const open = () => openNew(t, { draft: draftOf({ genre: '' }) });
  const restored = (s) => /자동 저장한 내용을 불러왔습니다/.test(s.text());
  const typed = await open();
  assert.equal(restored(typed), true);
  await type(typed, 'w-title', '고친 제목');
  assert.equal(restored(typed), false);
  const moved = await open();
  await press(moved, '다음');
  assert.equal(restored(moved), false);
  assert.equal(valueOf(moved, 'w-title'), '겨울 콘서트');
  assert.match(moved.focused().getAttribute('class') ?? '', /error-summary/);
});

const CREATED = ok({ productionId: ID, eventIds: ['e1'], warnings: [] });
/** 상세 두 장을 고르고 등록해, 두 장 모두 answer를 받는다 */
async function registerTwo(t, answer) {
  const s = await openNew(t, { draft: draftOf({ rounds: [ROUND] }), routes: { [CREATE]: CREATED, [IMAGES]: answer } });
  await pick(s, '상세 이미지', png('a.png', 800, 1000), png('b.png', 800, 1000));
  for (const f of ['a.png', 'b.png']) await describe(s, '상세 이미지', f, f);
  for (let i = 0; i < 3; i += 1) await press(s, '다음');
  await press(s, '공연 등록');
  await s.until(() => buttonsIn(s.tree(), '다시 올리기').length === 2, '두 장의 [다시 올리기]');
  return s;
}
const sentOrders = async (s) => (await uploads(s)).slice(2).map((x) => [x.file, x.order]);

test('SCR-021 등록 ⑤ ADR-0257 결정 4 실패한 두 장을 잇달아 다시 올려도 한 장씩 차례로 가고 고른 차례의 자리에 놓인다', async (t) => {
  for (const [name, picked, wanted] of [['앞 장부터', ['a.png', 'b.png'], [['a.png', 0], ['b.png', 1]]], ['뒤 장부터', ['b.png', 'a.png'], [['b.png', 0], ['a.png', 0]]]]) {
    await t.test(name, async (t2) => {
      const s = await registerTwo(t2, status(422, 'image-spec-invalid', {}, { reason: 'DETAIL_SPEC' }));
      const answer = held(ok({}));
      s.server.routes[IMAGES] = answer;
      const buttonOf = (file) => flat(s.all((n) => n.tag === 'li' && textOf(n).includes(file))[0]).find((n) => n.tag === 'button' && nameOf(n) === '다시 올리기');
      for (const file of picked) await s.click(buttonOf(file));
      assert.equal(sent(s, IMAGES).length, 3, '앞 장의 답을 듣기 전에 다음 장을 보냈다');
      answer.release();
      await s.until(() => sent(s, IMAGES).length === 4, '둘째 장');
      assert.deepEqual(await sentOrders(s), wanted);
    });
  }
});

test('SCR-021 등록 ⑥ ADR-0257 결정 4 답을 잃은 장은 이미 올라갔을 수 있다고 알리고 확인할 곳을 주며, 다음 장은 그 뒤에 놓는다', async (t) => {
  const s = await registerTwo(t, offline);
  // 답을 잃은 장은 같은 멱등 키로 저절로 몇 번 더 보낸다(ADR-0616)
  assert.deepEqual([...new Set((await uploads(s)).map((x) => `${x.file} ${x.order}`))], ['a.png 0', 'b.png 1']);
  assert.match(s.alerts(), /이미 올라갔을 수 있습니다/);
  const links = s.all((n) => n.tag === 'a' && nameOf(n) === '올라간 이미지 확인하기(새 탭)').map((n) => n.getAttribute('href'));
  assert.deepEqual(links, [`/events/${ID}/edit`]);
});

test('SCR-021 등록 ⑦ ADR-0607 결정 8 [임시저장]을 보내는 중에 등록을 마쳐도 계정의 초안이 남지 않는다', async (t) => {
  const s = await openLast(t, CREATED);
  const DRAFT = '/v1/partner/drafts/draft-1';
  const at = '2026-12-27T05:20:00.000Z';
  const answer = held(ok({ draftId: 'draft-1', version: 1, updatedAt: at, expiresAt: at, images: [] }));
  Object.assign(s.server.routes, { [`PUT ${DRAFT}`]: answer, [`DELETE ${DRAFT}`]: status(204) });
  await press(s, '임시저장');
  await press(s, '공연 등록');
  await s.until(() => /공연을 초안으로 등록했습니다/.test(s.text()), '등록');
  assert.equal(s.server.count('DELETE', DRAFT), 0);
  answer.release();
  await s.until(() => s.server.count('DELETE', DRAFT) === 1, '계정 초안을 지움');
});
