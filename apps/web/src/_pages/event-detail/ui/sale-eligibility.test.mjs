// 팬별 판매 자격: 문서마다 한 번, 실패·시간 한도(3초)는 자격 모름, 늦은 답(SCR-002, ADR-0272 결정 3 '부르는 때'·'실패', BUILD_ORDER HOT-346).
// 전에는 따로 만든 가게(model/eligibility-store.ts)를 봤다. 서버 값 캐시로 옮겨(ADR-0600) 훅을 화면으로 본다. 단언 값은 정본 값(3초)을 적는다.
import assert from 'node:assert/strict';
import { createElement, useState } from 'react';
import { test } from 'node:test';
import { FAN_API, fanServer, held, ok, open, status } from '../../../shared/lib/test-render.mjs';

process.env.NEXT_PUBLIC_API_ORIGIN = FAN_API;

const EV = '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01';
const ELIGIBILITY = `/v1/events/${EV}/sale-eligibility`;
const body = (eligible) => ({
  eventId: EV,
  phases: [
    { kind: 'PRESALE', startsAt: '2026-11-20T11:00:00Z', endsAt: '2026-11-20T15:30:00Z', eligible, limitPerPerson: 2 },
    { kind: 'GENERAL', startsAt: '2026-11-20T15:30:00Z', endsAt: '2026-12-23T10:00:00Z', eligible: true, limitPerPerson: 3 },
  ],
  lists: [],
});

const openSale = async (t, answer) => {
  const { getGetFanSaleEligibilityQueryKey } = await import('@peaket/api-client/endpoints/catalog');
  assert.equal(getGetFanSaleEligibilityQueryKey(EV)[0], ELIGIBILITY);
  return open(t, {
    pathname: `/events/${EV}`,
    server: fanServer({ [`GET ${ELIGIBILITY}`]: answer }),
    screen: async () => {
      const { useSaleEligibility } = await import('./sale-live.ts');
      function Shown({ needed }) {
        const fan = useSaleEligibility(EV, needed);
        return createElement('output', null, fan.status === 'known' ? `known ${fan.phases.map((p) => p.eligible).join()}` : fan.status);
      }
      function Page() {
        const [needed, setNeeded] = useState(false);
        return createElement('div', null, createElement('button', { type: 'button', onClick: () => setNeeded(!needed) }, '부를 때'), createElement(Shown, { needed }), createElement(Shown, { needed }));
      }
      return createElement(Page);
    },
  });
};
const shown = (s) => s.all((n) => n.tag === 'output').map((n) => n.children.join(''));
const asked = (s) => s.server.count('GET', ELIGIBILITY);

// 되살아난 문서를 듣는 것은 앱 밖 패키지의 모듈이라 이 파일에서 처음 연 창만 듣는다. 그래서 맨 앞에 둔다
test('SCR-002 다시 받기는 시작했을 때만, 늦게 온 앞선 답은 버린다', async (t) => {
  const first = held(ok(body(false)));
  const s = await openSale(t, first);
  s.window.fire('pageshow', { type: 'pageshow', persisted: true });
  await s.settle();
  assert.equal(asked(s), 0, '시작 전 다시 받기는 부르지 않는다');
  await s.click(s.button('부를 때'));
  await s.until(() => asked(s) === 1, '첫 물음');
  s.server.routes[`GET ${ELIGIBILITY}`] = ok(body(true));
  s.window.fire('pageshow', { type: 'pageshow', persisted: true });
  await s.until(() => asked(s) === 2 && shown(s)[0] === 'known true,true', '페이지 보관에서 돌아오면 다시 받는다');
  first.release();
  await s.settle();
  assert.equal(shown(s)[0], 'known true,true', '앞선 답(대상 아님)은 버린다');
});

test('[ASVS v5.0.0-16.5.2] SCR-002 판매 자격 가게: 시작 전 idle, 한 번만 받고, 던짐·모양 틀림은 none', async (t) => {
  const s = await openSale(t, ok(body(false)));
  assert.deepEqual(shown(s), ['idle', 'idle']);
  assert.equal(asked(s), 0);
  await s.click(s.button('부를 때'));
  await s.until(() => shown(s)[0] === 'known false,true' && shown(s)[1] === 'known false,true', '자격');
  await s.click(s.button('부를 때'));
  assert.deepEqual(shown(s), ['idle', 'idle']);
  await s.click(s.button('부를 때'));
  assert.deepEqual(shown(s), ['known false,true', 'known false,true']);
  assert.equal(asked(s), 1, '문서마다 한 번');
});

for (const [why, answer] of [
  ['404', status(404, 'not-found')],
  ['410', status(410, 'event-suspended')],
  ['모양 틀림', ok({ eventId: EV, phases: 'x', lists: [] })],
  ['빈 본문', ok({})],
]) {
  test(`[ASVS v5.0.0-16.5.2] SCR-002 판매 자격을 못 받으면(${why}) none`, async (t) => {
    const s = await openSale(t, answer);
    await s.click(s.button('부를 때'));
    await s.until(() => shown(s)[0] === 'none', '자격 모름');
  });
}

test('[ASVS v5.0.0-16.5.2] SCR-002 3초 안에 답이 없으면 none(2,999ms는 loading), 늦은 답이 오면 바꾼다', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const late = held(ok(body(true)));
  const s = await openSale(t, late);
  await s.click(s.button('부를 때'));
  await s.until(() => asked(s) === 1, '물음');
  t.mock.timers.tick(2_999);
  await s.settle();
  assert.equal(shown(s)[0], 'loading', '2,999ms');
  t.mock.timers.tick(1);
  await s.settle();
  assert.equal(shown(s)[0], 'none', '3,000ms');
  late.release();
  await s.until(() => shown(s)[0] === 'known true,true', '늦은 답');
});
