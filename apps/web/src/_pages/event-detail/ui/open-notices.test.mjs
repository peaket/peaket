// 공연 상세의 오픈 안내(SCR-002)가 회차 값에서 화면까지 이어지는지 본다. 팬 API만 대역이다.
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { test } from 'node:test';
import { FAN_API, fanServer, open, status } from '../../../shared/lib/test-render.mjs';

process.env.NEXT_PUBLIC_API_ORIGIN = FAN_API;

const EVENT = '0190f3a1-7c2e-7a00-8000-00000000e001';
const DAY = 24 * 60 * 60_000;
const at = (ms) => new Date(ms).toISOString();

async function openFacts(t, summary) {
  const { toEventDetail } = await import('../model/detail.ts');
  const now = Date.now();
  const detail = toEventDetail({
    eventId: EVENT, productionId: 'p-1', title: '바다의 노래', sellerName: '바다기획', genre: '콘서트', status: 'SCHEDULED',
    openAt: at(now - DAY), saleEndsAt: at(now + 9 * DAY), startsAt: at(now + 10 * DAY), endsAt: at(now + 10 * DAY + 7_200_000),
    queueOrder: 'FIFO', seatAssignment: 'PICK', perPersonLimit: 4, badges: [], artists: [], detailImages: [], rounds: [], priceTiers: [{ tierId: 'R', name: 'R석', price: 66_000 }],
    ...summary(now),
  });
  return open(t, {
    pathname: `/events/${EVENT}`,
    server: fanServer({ [`GET /v1/queues/${EVENT}/segment-states/0.json`]: status(404) }),
    screen: async () => {
      const [{ SelectedRoundProvider }, { BookingFacts }] = [await import('./RoundState.tsx'), await import('./Booking.tsx')];
      return createElement(SelectedRoundProvider, { initial: detail }, createElement(BookingFacts, { prefix: 'a' }));
    },
  });
}

test('XO-T7 추가 오픈을 정하면 공연 상세에 시각과 입장을 멈추는 때가 보인다', async (t) => {
  const s = await openFacts(t, (now) => ({ extraOpenAt: at(now + DAY), extraOpenHoldFrom: at(now + DAY - 45 * 60_000) }));
  await s.until(() => s.text().includes('추가 오픈'), '추가 오픈 안내');
  assert.match(s.text(), /이때 좌석이 더 열립니다\. .+부터 새 입장을 멈추고/);
});

test('SCR-002 오픈이 미뤄졌으면 공연 상세에 처음 알린 시각을 함께 보인다', async (t) => {
  const s = await openFacts(t, (now) => ({ openAt: at(now + DAY), openDelayedFrom: at(now + DAY - 3_600_000) }));
  await s.until(() => s.text().includes('오픈이 미뤄졌습니다. 처음 알린 시각은'), '오픈 연기 안내');
});
