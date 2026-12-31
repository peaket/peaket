// SCR-041 양도 받기에서 [받기]를 누른 뒤의 화면을 본다. 팬 API만 대역이고 화면과 상태 판단은 진짜다.
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { test } from 'node:test';
import { FAN_API, fanServer, ok, open } from '../../../shared/lib/test-render.mjs';

process.env.NEXT_PUBLIC_API_ORIGIN = FAN_API;
globalThis.HTMLElement ??= class HTMLElement {};

const OFFER = '0190f3a1-7c2e-7a00-8000-0000000000b1';
const offer = (over = {}) => ({ offerId: OFFER, ticketId: 't1', seatLabel: 'R구역 3열 3번', status: 'OFFERED', expiresAt: new Date(Date.now() + 3_600_000).toISOString(), counterpartNickname: '바***', ...over });
const openOffer = (t, first) =>
  open(t, {
    pathname: `/my/transfers/${OFFER}`,
    server: fanServer({ [`GET /v1/transfers/${OFFER}`]: ok(first), [`POST /v1/transfers/${OFFER}/acceptance`]: ok(offer({ status: 'ACCEPTED' })) }),
    screen: async () => {
      const { TransferOfferLive } = await import('./TransferOfferLive.tsx');
      return createElement(TransferOfferLive, { offerId: OFFER });
    },
  });

test('SCR-041 방금 받은 사람에게는 티켓을 받았다고만 알리고, 이미 처리된 요청이라고 하지 않는다', async (t) => {
  const s = await openOffer(t, offer());
  await s.until(() => s.text().includes('수락 대기'), '양도 요청');
  await s.click(s.button('받기'));
  await s.until(() => s.text().includes('티켓을 받았습니다'), '받은 뒤');
  assert.ok(!s.text().includes('이미 처리된 요청입니다'));
  assert.ok(s.text().includes('티켓 보기'));
  // 마이 티켓을 열면 휴대폰이 저절로 등록된다. 따로 등록하라고 하지 않는다
  assert.ok(!s.text().includes('등록해야'));
});

test('SCR-041 받은 요청을 나중에 다시 열면 이미 처리된 요청이라고 알린다', async (t) => {
  const s = await openOffer(t, offer({ status: 'ACCEPTED' }));
  await s.until(() => s.text().includes('이미 처리된 요청입니다'), '처리된 요청');
  assert.ok(s.text().includes('티켓 보기'));
});
